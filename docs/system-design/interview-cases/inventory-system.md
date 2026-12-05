---
title: 阿里库存系统设计（防超卖）
---

# 阿里库存系统设计（防超卖）

> **面试场景：** 阿里巴巴 / 京东 / 拼多多 高级后端工程师 系统设计面试  
> **练习说明：** 本文为模拟设计练习；无出处的规模、阈值与方案均为教学假设，不代表产品内部实现或真实面试记录。

## 题目背景

**面试官原话：**
> "双十一零点，某款限量 iPhone 只有 1000 台，100 万用户同时抢购。请设计库存系统，保证不超卖、不少卖，同时系统不崩溃。"

**业务背景：**  
双十一零点前 30 秒，是全年流量最高峰。单一热门商品（如限量版 iPhone、联名款球鞋）的瞬时抢购 QPS 可以达到 **50 万/次**。库存系统是整个下单链路的关键瓶颈：它必须在高并发下精确地扣减库存，既不能超卖（卖出比实际库存更多），也不能少卖（明明有货却显示售罄）。

**库存系统的核心矛盾：**
- **强一致性 vs 高性能**：MySQL 行锁能保证绝对一致，但 50 万 QPS 下行锁排队会导致系统崩溃
- **原子性 vs 分布式**：Redis DECR 是原子操作，但 Redis 和 MySQL 之间的一致性如何保证？
- **实时性 vs 缓存**：库存数字需要实时准确，但缓存层如何及时感知"售罄"状态？
- **预占 vs 超时**：用户"占座"但未付款（幽灵库存问题）

---

## 关键指标估算

| 指标 | 估算过程 | 结果 |
|------|----------|------|
| 单商品峰值 QPS | 100万用户 × 零点前30秒内集中抢购 | **500,000 QPS/SKU** |
| 全平台库存 QPS | 双十一同时活动商品 × 平均 QPS | **~1,000万 QPS**（分散到不同商品） |
| MySQL 单行写入能力 | 带行锁 UPDATE，单实例上限 | **~5,000 TPS**（受行锁排队影响） |
| Redis 单节点 DECR 能力 | 纯内存原子操作 | **~100,000 QPS** |
| 分桶后单桶 QPS | 50万 QPS ÷ 100桶 | **5,000 QPS/桶**（Redis 可轻松处理） |
| 库存预占超时时间 | 用户行为分析：平均支付决策时间 | **15分钟**（超时自动释放） |
| 幂等 Key TTL | 超时补偿后即可失效 | **30分钟** |
| Redis 内存占用 | 100万 SKU × (100桶 × 8B + 幂等key) | **~1GB**（可接受） |
| 补偿任务延迟 | 超时订单扫描间隔 | **1分钟**（秒级告警，分钟级处理） |

---

## 高层架构

```mermaid
graph TB
    subgraph User["用户下单"]
        APP["APP / H5 / PC"]
    end

    subgraph OrderSvc["订单服务"]
        ORDER_HANDLER["下单处理器<br/>（防重检查 + 幂等）"]
        TIMEOUT_JOB["超时补偿 Job<br/>（每分钟扫描未支付订单）"]
    end

    subgraph InventorySvc["库存服务"]
        DEDUCT_API["库存扣减接口<br/>（同步）"]
        ROLLBACK_API["库存回滚接口<br/>（同步/异步）"]
        QUERY_API["库存查询接口<br/>（读多写少）"]
        PRELOAD_JOB["库存预加载 Job<br/>（活动前 T-5min）"]
    end

    subgraph Cache["缓存层"]
        LOCAL["JVM 本地缓存<br/>Caffeine<br/>售罄标记 TTL 30s"]
        REDIS_BUCKET["Redis 分桶（同 slot hash tag）<br/>inventory:{sku:id:bucket:0~99}<br/>单桶原子扣减 + 桶内重试去重"]
        BUCKET_BITMAP["非空桶位图 / 活跃桶索引<br/>跳过已耗尽分桶"]
        SOLD_OUT_FLAG["Redis 售罄标记<br/>soldout:sku:{id}<br/>TTL 30s"]
    end

    subgraph MQ["消息队列 RocketMQ"]
        DEDUCT_TOPIC["库存扣减 Topic<br/>（异步落库）"]
        ROLLBACK_TOPIC["库存回滚 Topic<br/>（Outbox 投递归还）"]
    end

    subgraph DB["数据层 MySQL"]
        INVENTORY_TABLE["inventory 表<br/>total / available / frozen"]
        JOURNAL_TABLE["inventory_journal 流水表<br/>uk_order_no 权威幂等兜底"]
    end

    subgraph Monitor["监控告警"]
        DASHBOARD["实时大盘<br/>各桶剩余库存<br/>QPS/成功率/延迟"]
        ALERT["告警<br/>售罄 / 负库存 / 桶不均匀"]
    end

    APP -->|"下单请求"| ORDER_HANDLER
    ORDER_HANDLER --> DEDUCT_API
    DEDUCT_API --> LOCAL
    LOCAL -->|"未售罄"| BUCKET_BITMAP
    BUCKET_BITMAP -->|"路由非空分桶"| REDIS_BUCKET
    REDIS_BUCKET -->|"扣减成功"| DEDUCT_TOPIC
    DEDUCT_TOPIC -->|"事务落库+幂等校验"| INVENTORY_TABLE
    REDIS_BUCKET -->|"全部分桶耗尽"| SOLD_OUT_FLAG

    TIMEOUT_JOB --> ROLLBACK_API
    ROLLBACK_API --> REDIS_BUCKET
    ROLLBACK_API --> ROLLBACK_TOPIC
    ROLLBACK_TOPIC --> INVENTORY_TABLE

    PRELOAD_JOB --> INVENTORY_TABLE
    PRELOAD_JOB --> REDIS_BUCKET

    REDIS_BUCKET --> DASHBOARD
    INVENTORY_TABLE --> JOURNAL_TABLE
```

---

## 核心设计决策

### 决策一：分桶库存——打散热点 Key

**问题：** 单一 Redis Key（`inventory:sku:1001`）在 50 万 QPS 下是一个超级热点，即使 Redis 本身能支撑，单个 Key 也会被路由到集群中一个特定节点，该节点成为瓶颈（Redis 集群按 Key 的 slot 路由，热点 Key 只在一个节点上）。

**Redis Cluster 的 `CROSSSLOT` 陷阱与正确分桶设计：**
- 如果在同一个 Lua 脚本里同时操作分桶 Key（`inventory:sku:1001:bucket:37`）和全局幂等 Key（`deducted:order:9876543210`），两个 Key 在 Redis Cluster 中会落到不同 hash slot，执行会直接报 `CROSSSLOT Keys in request don't hash to the same slot`。
- 如果强行给两者都加上同 SKU 的 hash tag（如 `{sku:1001}`），则该 SKU 的 100 个分桶又会被路由回同一个 slot 与同一个分片节点，彻底抵消分桶的水平扩展效果。
- **正确做法**：以 `{sku}:{bucket}` 作为 hash tag（如 `inventory:{sku:1001:bucket:37}` 与桶内短时重试去重 Key `deducted:{sku:1001:bucket:37}:order:9876543210`），保证**单桶内原子扣减落在同一 slot，同时不同分桶仍均匀打散到集群各节点**；而跨桶探测、故障切换场景下的全局强幂等，则交由 **权威 DB 唯一幂等表（`uk_order_no`）+ Outbox** 兜底（重试时先按订单号核验权威状态，避免把 Redis 缓存当作唯一幂等边界）。
- **防误判全局售罄**：切忌“某个分桶空了 → 查一个兜底桶空了 → 直接标全局售罄”，因为其他未探测的分桶可能仍有库存，会造成大面积**少卖**。应结合**非空桶位图**（或本地活跃桶索引）跳过已耗尽分桶，按环形顺序轮询探测其余非空分桶，只有**所有分桶均不足**时才触发售罄核验。

**分桶策略：**

```java
public class BucketInventoryService {
    private static final int BUCKET_COUNT = 100;  // 教学示例：大促热点 SKU 拆为 100 桶

    /**
     * 库存扣减（分桶路由 + 非空桶探测）
     * @return true=扣减成功, false=库存不足
     */
    public boolean deductInventory(Long skuId, Long orderId, int qty) {
        // Step 1: 检查本地缓存售罄标记（最快路径，JVM 级别拦截）
        if (localSoldOutCache.getIfPresent("soldout:" + skuId) != null) {
            return false; // 已售罄，直接拒绝
        }

        // Step 2: 结合非空桶位图，从订单路由到的起始桶开始环形探测
        int startBucket = Math.floorMod(CRC32.checksum(orderId), BUCKET_COUNT);
        BitSet emptyMask = getEmptyBucketBitmap(skuId); // 仅作跳过提示，回滚/补货时清除对应位

        for (int step = 0; step < BUCKET_COUNT; step++) {
            int bucketIndex = (startBucket + step) % BUCKET_COUNT;
            if (emptyMask.get(bucketIndex)) {
                continue; // 快速跳过已知为空的桶，降低无效探测
            }

            // 同一分桶内使用 {sku}:{bucket} hash tag，保证 Lua 内所有 Key 位于同一 slot
            String hashTag = "{sku:" + skuId + ":bucket:" + bucketIndex + "}";
            String bucketKey = "inventory:" + hashTag;
            String bucketIdemKey = "deducted:" + hashTag + ":order:" + orderId;

            // Step 3: 单桶内 Lua 原子扣减（含同桶短时重试去重；全局跨桶强幂等由 DB 唯一约束/Outbox 兜底）
            Long remaining = executeDeductLua(bucketKey, bucketIdemKey, qty, 1800);
            if (remaining != null && remaining >= 0) {
                if (remaining == 0) {
                    markBucketEmpty(skuId, bucketIndex);
                }
                // 写入待确认扣减事件（权威落库由 Outbox/MQ + DB 唯一幂等表保障）
                publishDeductEvent(skuId, orderId, bucketIndex, qty);
                return true;
            }

            // 当前桶不足（可能已被其他请求抢空），标记位图并继续尝试其他非空桶
            markBucketEmpty(skuId, bucketIndex);
        }

        // Step 4: 仅当所有分桶均探测不足后，再做全桶核验并设置售罄标记（避免误拒其他有货桶）
        checkAndMarkSoldOut(skuId);
        return false;
    }
}
```

**分桶数量动态调整：**

| 场景 | 桶数 N | 每桶库存 | 理由 |
|------|--------|----------|------|
| 日常商品 | 10 | 库存/10 | 低并发，减少汇总开销 |
| 活动预热期 | 50 | 库存/50 | 适中流量 |
| 活动峰值期 | 100 | 库存/100 | 最大并发，每桶 QPS ≤ 5000 |
| 超热爆款（iPhone等） | 200 | 库存/200 | 极端热点，进一步打散 |

**桶数选择公式：**
```
N = ceil(预期峰值 QPS / 单 Redis 节点 QPS 上限)
  = ceil(500,000 / 100,000)
  = 5（最小值）

实际取 100（留 20x buffer，防止 hash 不均匀）
```

---

### 决策二：Redis 预扣 + MySQL 最终确认

**核心 Lua 脚本（单桶同 slot 原子扣减）：**

```lua
-- KEYS[1]: bucket key，如 inventory:{sku:1001:bucket:37}
-- KEYS[2]: 同桶短时幂等 key，如 deducted:{sku:1001:bucket:37}:order:9876543210
--          两者共用 {sku:1001:bucket:37} hash tag，在 Redis Cluster 中必落同一 slot，避免 CROSSSLOT
-- ARGV[1]: 扣减数量（正整数，通常为 1）
-- ARGV[2]: 幂等 key TTL（秒）

local bucket_key = KEYS[1]
local idempotent_key = KEYS[2]
local qty = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])

if not qty or qty <= 0 then
    return {-2, 0}
end

-- 同桶短时重试去重（跨桶与容灾级强幂等由权威 DB uk_order_no 兜底）
if redis.call("EXISTS", idempotent_key) == 1 then
    return {1, tonumber(redis.call("GET", bucket_key) or "0")}
end

-- Redis 单线程执行 Lua，判断 current >= qty 后再扣减，不会出现负库存
local current = tonumber(redis.call("GET", bucket_key) or "0")
if current < qty then
    return {-1, current}
end

local remaining = redis.call("DECRBY", bucket_key, qty)
redis.call("SETEX", idempotent_key, ttl, "1")

return {0, remaining}
```

**三层数据状态流转：**

```mermaid
stateDiagram-v2
    [*] --> 预加载: 活动前 T-5min<br/>DB → Redis

    state "Redis 状态" as R {
        预加载 --> Redis可用库存充足
        Redis可用库存充足 --> Redis桶库存=0: DECR后为0
        Redis桶库存=0 --> Redis可用库存充足: 回滚（未付款）
    }

    state "MySQL 状态" as M {
        [*] --> MySQL库存初始值
        MySQL库存初始值 --> MySQL已扣减: 消费MQ消息
        MySQL已扣减 --> MySQL库存恢复: 超时回滚
    }

    state "订单状态" as O {
        [*] --> 待支付: 下单成功
        待支付 --> 已支付: 15分钟内完成支付
        待支付 --> 已取消: 超时未支付
        已支付 --> [*]
        已取消 --> [*]: 触发库存回滚
    }

    Redis可用库存充足 --> 待支付: 扣减成功，创建订单
    已取消 --> Redis可用库存充足: INCR 归还库存
```

**异步写 MySQL 的消费者设计（扣库存与写流水同事务 + `uk_order_no` 唯一约束幂等）：**
```java
@RocketMQMessageListener(topic = "inventory-deduct-topic", consumerGroup = "inventory-consumer")
public class InventoryDeductConsumer implements RocketMQListener<InventoryDeductMessage> {

    private final InventoryDeductTxService txService;

    @Override
    public void onMessage(InventoryDeductMessage msg) {
        txService.deductAndRecordInTx(msg);
    }
}

@Service
public class InventoryDeductTxService {

    /**
     * 必须在同一数据库事务中完成“写幂等流水 + 扣减库存”：
     * 1. 不能先查 exists 再分别执行扣减和插流水（崩溃或并发重投会导致双扣）
     * 2. 借助 inventory_journal.uk_order_no 唯一约束原子拦截重复消费
     */
    @Transactional(rollbackFor = Exception.class)
    public void deductAndRecordInTx(InventoryDeductMessage msg) {
        try {
            // 先插入流水占位（依赖 uk_order_no 唯一索引做原子幂等防重）
            journalRepo.insert(InventoryJournal.builder()
                .skuId(msg.getSkuId())
                .orderId(msg.getOrderId())
                .delta(-msg.getQty())
                .type(JournalType.DEDUCT)
                .createdAt(LocalDateTime.now())
                .build());
        } catch (DuplicateKeyException e) {
            // 唯一索引冲突说明该订单已成功落库，幂等返回即可
            log.info("库存扣减消息重复，已幂等跳过，orderId={}", msg.getOrderId());
            return;
        }

        // 同事务执行 MySQL 条件扣减（UPDATE inventory SET available = available - ?, frozen = frozen + ?
        // WHERE sku_id = ? AND available >= ?）
        int affected = inventoryRepo.deductAvailable(msg.getSkuId(), msg.getQty());
        if (affected == 0) {
            // 事务将自动回滚上面的流水插入，避免脏流水；随后触发告警并投递死信队列人工核查
            alertService.critical("MySQL库存不足！skuId=" + msg.getSkuId()
                + ", orderId=" + msg.getOrderId() + "，需核查 Redis 与 DB 差异");
            throw new InventoryShortageException("DB 库存不足，回滚事务并转死信处理");
        }
    }
}
```

---

### 决策三：本地缓存售罄标记

**问题：** 即使每次都查 Redis，50 万 QPS 下 Redis 仍有压力。对于已售罄商品，后续所有请求都会徒劳地访问 Redis。

**售罄标记方案：**

```java
// 售罄检测：仅在全部分桶汇总库存 = 0 时才设置售罄标记
private void checkAndMarkSoldOut(Long skuId) {
    long totalRemaining = 0;
    for (int i = 0; i < BUCKET_COUNT; i++) {
        String key = "inventory:{sku:" + skuId + ":bucket:" + i + "}";
        String val = redis.get(key);
        totalRemaining += (val != null ? Long.parseLong(val) : 0);
    }

    if (totalRemaining <= 0) {
        // 设置 Redis 售罄标记（TTL 30s，防止补货后还显示售罄）
        redis.setex("soldout:sku:" + skuId, 30, "1");
        // 广播到所有服务实例的本地缓存
        localCache.put("soldout:" + skuId, Boolean.TRUE);
        log.info("SKU {} 已售罄", skuId);
    }
}
```

**TTL 30s 的考量：**
- **为什么不永久标记？** 可能发生库存补货（大促中途追加货品），TTL 过期后自动恢复可购买
- **为什么选 30s？** 补货操作完成后，最多 30s 内用户就能看到有货；过短（< 10s）会频繁重查 Redis，失去意义

**多级拦截路径（按命中率从高到低）：**
```
1. JVM 本地缓存售罄标记（命中率：已售罄商品 ~90%，延迟 < 0.1ms）
   ↓ 未命中
2. Redis 售罄标记（命中率：补充 ~5%，延迟 < 1ms）
   ↓ 未命中
3. Redis 幂等检查（命中率：重复请求 ~3%，延迟 < 1ms）
   ↓ 未命中
4. Redis 分桶 DECR（实际扣减，延迟 < 2ms）
```

---

### 决策四：预扣超时补偿

**问题：** 用户成功扣减库存（占了一个"名额"）但 15 分钟内未支付，这 1 件库存被白白占用，可能导致其他用户无法购买（少卖）。

**超时补偿设计：**

```mermaid
flowchart TD
    A["下单成功<br/>Redis 扣减，订单状态=待支付"] --> B["定时任务（每分钟执行）<br/>扫描超时未支付订单"]
    B --> C{"订单创建时间 > 15分钟<br/>且状态=待支付？"}
    C -->|"否"| D["跳过"]
    C -->|"是"| E["将订单状态改为已取消"]
    E --> F["发送库存回滚 MQ 消息"]
    F --> G["MQ Consumer 处理回滚"]
    G --> H["Redis INCR 归还分桶库存"]
    G --> I["MySQL UPDATE inventory<br/>available+1, frozen-1"]
    G --> J["清除幂等 Key（Redis DEL）"]
    H --> K["检查是否还有其他售罄标记需要清除"]
    K -->|"重新有库存"| L["清除 Redis 售罄标记<br/>（soldout:sku:{id} DEL）"]
    K -->|"仍售罄"| M["保持售罄标记"]
```

**定时任务实现（分布式锁 + 独立事务 Bean + Outbox）：**
```java
@Component
public class TimeoutOrderCompensationJob {
    private final OrderCancellationTxService cancellationTxService;

    @Scheduled(fixedDelay = 60000)  // 每分钟执行
    public void processTimeoutOrders() {
        // 分布式锁（携带唯一 token，释放时用 Lua 校验归属，防锁过期后误删他人锁）
        String lockKey = "lock:timeout-order-job";
        String lockToken = UUID.randomUUID().toString();
        boolean locked = redis.setIfAbsent(lockKey, lockToken, Duration.ofSeconds(90));
        if (!locked) return;

        try {
            LocalDateTime timeout = LocalDateTime.now().minusMinutes(15);
            // 分批处理，避免大事务
            List<Order> timeoutOrders = orderRepo.findTimeoutOrders(timeout, 1000);

            for (Order order : timeoutOrders) {
                try {
                    // 通过独立 Spring Bean 调用 public @Transactional 方法，避免同类 private 自调用绕过 AOP 代理
                    cancellationTxService.cancelAndWriteOutbox(order);
                } catch (Exception e) {
                    log.error("超时订单处理失败，orderId={}", order.getId(), e);
                }
            }
            log.info("超时订单处理完成，共处理 {} 条", timeoutOrders.size());
        } finally {
            releaseLockIfOwner(lockKey, lockToken);
        }
    }
}

@Service
public class OrderCancellationTxService {

    /**
     * 取消订单与写 Outbox 放在同一数据库事务：
     * - 避免“DB 取消成功但发 MQ 失败”或“MQ 已发但 DB 事务回滚”的双写不一致
     * - 由独立 Outbox Relay / CDC 异步投递至 RocketMQ，下游按 orderId 幂等回滚库存
     */
    @Transactional(rollbackFor = Exception.class)
    public void cancelAndWriteOutbox(Order order) {
        // 1. CAS 更新订单状态（防与用户刚付款并发冲突）
        int updated = orderRepo.cancelIfPending(order.getId());
        if (updated == 0) return;

        // 2. 同事务写入 Outbox 事件表
        outboxRepo.insert(OutboxEvent.builder()
            .eventKey("rollback:" + order.getId())
            .topic("inventory-rollback-topic")
            .payload(toJson(InventoryRollbackMessage.builder()
                .skuId(order.getSkuId())
                .orderId(order.getId())
                .qty(order.getQuantity())
                .reason("TIMEOUT")
                .build()))
            .status("PENDING")
            .build());
    }
}
```

---

### 决策五：容量规划与压测

**大促前容量规划流程：**

```
Step 1：预估峰值流量
    - 参考历史大促数据 + 当次活动力度（营销预算增幅）
    - 爆款商品单独评估：某款商品预计备货 10 万件，用户预约数 200 万人
    - 预计峰值 QPS = min(备货量 ÷ 30秒, 500,000)

Step 2：计算分桶数
    N = ceil(峰值 QPS / (Redis 单节点 QPS × 0.7))  // 0.7 为安全系数
    教学示例爆款 SKU：500,000 ÷ 70,000 = ceil(7.14) = 8 → 取 100（留充足 buffer）

Step 3：Redis 内存规划
    每桶：key（50B）+ value（8B）= ~58B
    100桶 × 10万活动 SKU × 58B = ~580MB（可忽略）
    幂等 Key：预计下单量 1000万 × 50B = ~500MB
    售罄标记：10万 × 30B = ~3MB
    合计：~1GB（Redis 集群 ÷ 节点数）

Step 4：全链路压测
    - 使用 JMeter / 压测平台模拟 100万用户同时下单
    - 压测目标：峰值 QPS ×1.5 的流量下，P99 < 100ms，成功率 > 99%，零超卖
    - 压测必须在隔离环境（压测标）下进行，避免污染生产数据
```

**压测验收基线（教学示例）：**

| 指标 | 验收目标值 | 示例压测基线（教学假设） | 关注重点 |
|------|----------|--------------------------|----------|
| 库存扣减成功率 | > 99% | 99.7% | 排除售罄拒绝后的系统异常率 |
| P99 延迟 | < 100ms | 67ms | 关注分桶探测与重试尾延迟 |
| 超卖件数 | = 0 | 0 | 以 MySQL 最终账务流水对账为准 |
| Redis CPU | < 70% | 58% | 排查是否存在单分片热点倾斜 |
| MySQL CPU | < 60% | 43% | 排查异步落库堆积与行锁竞争 |
| 幂等重复请求正确处理 | 100% | 100% | 覆盖同桶重试、跨桶重试与 MQ 重复投递 |

---

## 详细设计

### 数据模型

**库存表（inventory）：**
```sql
CREATE TABLE inventory (
    sku_id          BIGINT PRIMARY KEY,
    total           INT NOT NULL,                   -- 总库存（活动开始时的初始值）
    available       INT NOT NULL,                   -- 当前可用库存（DB 层最终值）
    frozen          INT NOT NULL DEFAULT 0,         -- 预占库存（已下单未支付）
    locked_for_sale INT NOT NULL DEFAULT 0,         -- 活动锁定库存（不参与普通销售）
    version         INT NOT NULL DEFAULT 0,         -- 乐观锁版本号
    updated_at      DATETIME NOT NULL,
    CONSTRAINT chk_non_negative CHECK (available >= 0),
    CONSTRAINT chk_frozen_non_negative CHECK (frozen >= 0),
    CONSTRAINT chk_total CHECK (available + frozen <= total)
) ENGINE=InnoDB;
```

**库存流水表（inventory_journal，按 sku_id 分表）：**
```sql
CREATE TABLE inventory_journal_0001 (
    id          BIGINT PRIMARY KEY AUTO_INCREMENT,
    sku_id      BIGINT NOT NULL,
    order_id    BIGINT NOT NULL,
    delta       INT NOT NULL,               -- 变化量，负数=扣减，正数=归还
    type        TINYINT NOT NULL,           -- 1预占 2确认扣减 3回滚 4补货
    biz_reason  VARCHAR(128),               -- 业务原因（超时/取消/退款/补货）
    before_val  INT NOT NULL,               -- 变更前 available 值（审计用）
    after_val   INT NOT NULL,               -- 变更后 available 值
    created_at  DATETIME NOT NULL,
    UNIQUE KEY uk_order_no (order_id, type),     -- 权威幂等唯一约束，防重复扣减/重复回滚流水
    KEY idx_sku_created (sku_id, created_at)
) ENGINE=InnoDB;
```

**库存操作接口设计：**
```
// 扣减库存（同步）
POST /api/v1/inventory/deduct
Request: {
  "sku_id": 1001,
  "order_id": 9876543210,
  "quantity": 1,
  "idempotency_key": "order:9876543210:sku:1001"
}
Response:
  成功: {"success": true, "remaining": 342, "bucket_index": 37}
  售罄: {"success": false, "code": "SOLD_OUT", "message": "商品已售罄"}
  失败: {"success": false, "code": "DEDUCT_FAILED", "message": "库存扣减失败，请重试"}

// 归还库存（回滚）
POST /api/v1/inventory/rollback
Request: {
  "sku_id": 1001,
  "order_id": 9876543210,
  "quantity": 1,
  "reason": "TIMEOUT"  // TIMEOUT/USER_CANCEL/PAYMENT_FAIL
}

// 查询库存（汇总所有桶）
GET /api/v1/inventory/{sku_id}
Response: {
  "sku_id": 1001,
  "available": 9658,     // Redis 分桶汇总
  "db_available": 9650,  // MySQL 值（可能有微小差异，最终一致）
  "frozen": 342,
  "is_sold_out": false,
  "bucket_count": 100
}
```

### 库存补货流程

```mermaid
sequenceDiagram
    participant Admin as 运营后台
    participant InventorySvc as 库存服务
    participant Redis as Redis 分桶
    participant MQ as RocketMQ
    participant MySQL as MySQL

    Admin->>InventorySvc: 补货请求（sku_id=1001, add_qty=5000）
    InventorySvc->>MySQL: UPDATE inventory SET total=total+5000, available=available+5000
    InventorySvc->>MQ: 发布补货事件
    MQ->>InventorySvc: Consumer 消费

    loop 均匀分配到各桶
        InventorySvc->>Redis: INCRBY inventory:sku:1001:bucket:{i} 50
    end

    InventorySvc->>Redis: DEL soldout:sku:1001  （清除售罄标记）
    InventorySvc->>InventorySvc: 广播清除本地缓存售罄标记

    Note over Admin,MySQL: 补货后 30s 内（本地缓存 TTL），用户可重新购买
```

---

## 踩过的坑 / 生产经验

### 坑一：超卖推演——DECR 后网络超时导致重复扣减

**故障推演：**
```
时序：
T1: 用户下单，订单服务调用库存服务 DECR Redis
T2: Redis 执行 DECR 成功（库存从 1 变为 0）
T3: Redis 返回结果，但网络抖动，ACK 丢失（超时）
T4: 订单服务认为失败，触发重试
T5: 重试再次 DECR，库存从 0 变为 -1（超卖！）
```

**根因：** 裸 `DECR` 没有条件检查与幂等校验——同一个 `orderId` 重试可以触发多次扣减，且未校验 `current >= qty` 会把库存扣成负数。

**解决方案（同 slot 原子 Lua + DB 唯一约束兜底）：**

- 在单个分桶内，使用 `{sku}:{bucket}` hash tag 将分桶库存 Key 与桶内去重 Key 绑定到同一 slot，用 Lua 原子执行“检查去重 → 校验 `current >= qty` → `DECRBY` → 写入去重 Key”，避免 `CROSSSLOT` 与负库存；
- 在权威数据库层，扣库存与写 `inventory_journal` 置于同一事务，由 `uk_order_no (order_id, type)` 唯一索引兜底跨桶重试与 MQ 重复投递。

### 坑二：分桶数过多导致汇总查询成本飙升

**典型故障场景：**  
若将分桶数盲目设为 1000（过度拆分），查询"当前可用库存"时需要聚合 1000 个 Redis Key。1000 次分散读取耗时约 20ms，在高并发下反而成为瓶颈（每次下单前的库存展示都需要查询）。

**解决方案：**
1. 库存查询与库存扣减分离：
   - **扣减路径**：不需要查总库存，通过非空桶位图路由并原子扣减目标桶
   - **展示路径**：每 30 秒批量汇总一次总库存，写入单独的 `inventory:sku:{id}:total_cache` key，展示用这个值（允许 30s 延迟）
2. 桶数动态调整：活动前扩桶（100），活动结束后缩桶（10）：
```java
// 活动结束后缩桶（将 100 桶合并到 10 桶；实际操作需在低峰/停写窗口或通过版本切换避免并发丢更新）
public void shrinkBuckets(Long skuId, int fromBuckets, int toBuckets) {
    long total = 0;
    for (int i = 0; i < fromBuckets; i++) {
        String val = redis.get("inventory:{sku:" + skuId + ":bucket:" + i + "}");
        total += (val != null ? Long.parseLong(val) : 0);
    }

    long perBucket = total / toBuckets;
    long remainder = total % toBuckets;
    for (int i = 0; i < toBuckets; i++) {
        redis.set("inventory:{sku:" + skuId + ":bucket:" + i + "}",
                  String.valueOf(perBucket + (i == 0 ? remainder : 0)));
    }
    for (int i = toBuckets; i < fromBuckets; i++) {
        redis.del("inventory:{sku:" + skuId + ":bucket:" + i + "}");
    }
}
```

### 坑三：Redis 主从切换导致库存短暂"复活"

**典型故障场景：**  
Redis 主节点故障后，Sentinel / Cluster 将原从节点提升为新主节点。由于 Redis 主从复制默认是**异步**的，新主节点可能落后原主节点数秒的写入，导致近期已执行的 `DECRBY` 丢失，库存凭空恢复，新流量继续进入引发超卖风险。

**常见误区：** 仅仅把主库配置为 `AOF + appendfsync always` **无法消除**主从异步复制切换丢数——`fsync=always` 只保证原主库本地磁盘落盘（而且会严重拉低写入吞吐），只要增量命令尚未复制到从库，主节点宕机切换后这部分扣减依然会丢失。

**解决方案：**
1. **DB 权威兜底**：MySQL 消费扣减必须在事务内带条件 `WHERE sku_id = ? AND available >= ?` 并配合 `uk_order_no` 唯一流水校验；若 `affected = 0` 说明预扣与权威库存冲突，立即触发告警、取消异常未支付订单或走人工核查，确保不突破真实库存底线。
2. **切换后权威对账与状态核查**：监听主从切换事件，对高热 SKU 触发一次 DB → Redis 对账——以 MySQL `available` 扣除在途未落库扣减事件（Outbox/MQ 状态核查）后的净可用库存为准，重算并覆盖 Redis 分桶值，必要时在短暂对账窗口内降级限流或回源 DB。
3. **降低复制窗口（仅作缓解，非零丢失承诺）**：优化主从网络、监控复制偏移量（`repl_offset`），对极少核心资产场景直接走数据库强一致扣减，而不依赖 Redis 主从。

### 坑四：售罄标记未及时清除导致少卖

**典型故障场景：**  
某商品在活动开始后瞬间售罄，若售罄标记 TTL 设为 5 分钟，而几分钟内大量超时未支付订单被取消并归还库存，商品实际已有货却因为缓存标记尚未过期，导致后续用户在剩余窗口内仍看到"售罄"，造成明显少卖。

**解决方案：**
- 库存回滚时主动清除售罄标记与对应分桶的空桶位图：回滚 Consumer 在 `INCRBY` 归还库存之后，立即清除空桶位图对应 bit 与 `soldout:sku:{id}`，同时通过消息/广播通知各节点失效 JVM 本地缓存
- TTL 从 5 分钟缩短为 30 秒（权衡：频繁重查 Redis 的成本 vs 少卖的损失）

---

## 扩展考点

### 追问方向

1. **库存扣减和订单创建如何保证原子性（两个操作都成功或都失败）？**  
   答：使用 TCC 模式。Try：DECR Redis；Confirm：创建订单 + 写 MySQL；Cancel：INCR Redis。协调者在 Try 成功后才推进到 Confirm，任何步骤失败执行 Cancel 回滚。

2. **如果 Redis 挂了，订单服务怎么处理？**  
   答：降级流程：Redis 不可用 → 切换到 MySQL 悲观锁模式（`SELECT FOR UPDATE`）+ 严格限流（降低到 MySQL 可支撑的 5000 TPS）→ 排队模式（对用户展示"系统繁忙，正在为您处理"）。接受降级期间性能大幅下降，但不接受超卖。

3. **大促结束后，如何核对 Redis 库存和 MySQL 库存是否一致？**  
   答：活动结束后 T+1 执行库存对账：对比 MySQL `available` 与 Redis 所有桶汇总值，差值 ≠ 0 触发告警；差值较小（< 10件）视为 Redis 主从切换误差，以 MySQL 为准修正 Redis；差值较大，需要查询流水表逐笔核对。

### 边界 Case

- **库存 = 0 但有回滚进行中：** 售罄标记不应立即广播，需等回滚 Consumer 确认 MySQL 更新成功后再做决策
- **同一用户重复下单同一商品：** 订单服务层做用户级幂等（同 user_id + sku_id 在 15 分钟内只允许一个待支付订单）
- **大量机器人并发下单（刷单）：** 接入层按 user_id 限速（每秒最多 5 次下单请求），风控系统实时检测异常行为

### 演进路径

```
Phase 1：MySQL 乐观锁（CAS UPDATE）
    优点：简单，强一致
    瓶颈：~5,000 TPS
    ↓ 流量增长
Phase 2：MySQL 悲观锁 + 连接池优化
    优点：可控
    瓶颈：~10,000 TPS（行锁排队）
    ↓ 流量增长
Phase 3：Redis DECR 单 Key
    优点：100,000 QPS
    瓶颈：单点 + 热点 Key
    ↓ 爆款商品出现
Phase 4：Redis 分桶（当前架构）
    优点：水平扩展，500,000+ QPS
    瓶颈：桶数调优 + 一致性保障复杂度
    ↓ 更严苛的一致性要求
Phase 5：Redis + Outbox/MQ + MySQL 三层 + 全链路对账
    优点：完整的一致性保障体系
    定位：大型高并发电商推荐演进方案（教学参考）
```

### 监控与告警指标

| 指标 | 类型 | 告警阈值 | 说明 |
|------|------|---------|------|
| `inventory_redis_decr_success_rate` | Counter | < 99.9% 触发告警 | Redis 扣减成功率，失败说明 Redis 异常 |
| `oversell_detected_count` | Counter | > 0 立即告警 | MySQL 最终校验发现超卖，需立即人工介入 |
| `local_cache_soldout_hit_rate` | Counter | > 60% 正常 | 本地缓存售罄标记命中率，说明拦截有效 |
| `compensation_job_pending_count` | Gauge | > 1000 触发告警 | 超时补偿任务积压量，说明补偿服务处理能力不足 |
| `bucket_skew_ratio` | Gauge | > 3x 触发告警 | 各分桶剩余库存偏斜比，偏斜过大说明路由不均匀 |
| `kafka_inventory_consumer_lag` | Gauge | > 5万 触发告警 | MySQL 异步写入消费堆积，延迟确认影响最终一致性 |

### Redis 不可用时的降级方案

| 场景 | 策略 |
|------|------|
| Redis 主节点故障（Sentinel 切换中） | 本地 JVM 缓存售罄标记继续拦截已知售罄商品；新请求暂存内存队列（最多 10s），切换完成后批量处理 |
| Redis 完全不可用 | 降级为数据库直扣（`UPDATE inventory SET available = available - 1 WHERE sku_id = ? AND available > 0`），限流到 5000 QPS，关闭分桶优化 |
| Redis DECR 结果丢失（主从切换期间写丢失） | MySQL 层 `available >= 0` 约束作为最终防超卖保障；对账任务每小时比对 Redis 与 MySQL 库存数 |

核心原则：Redis 是加速层，MySQL 是防超卖的最终保障线。任何 Redis 异常都不应导致超卖。

---

## 面试评分维度

| 维度 | 基础分（60分） | 加分项（80+分） | 满分项（100分） |
|------|----------------|-----------------|-----------------|
| **防超卖核心方案** | 知道 Redis DECR 防超卖 | 说出分桶策略，解释热点 Key 问题 | 设计完整三层（Redis→MQ→MySQL），说明幂等 Lua 脚本的必要性 |
| **幂等设计** | 知道需要幂等 | 说出 Redis 幂等 Key + 唯一索引 | 复现超时重试超卖场景，讲 Lua 原子脚本如何解决 |
| **超时补偿** | 知道需要释放未支付库存 | 说出定时任务扫描超时订单 | 讲分布式锁防重复执行，讲少卖坑（售罄标记未清除）及解决方案 |
| **容量规划** | 知道要压测 | 说出分桶数公式（峰值QPS ÷ Redis单节点上限） | 给出完整压测方案，说明桶数动态调整（活动前扩桶，结束后缩桶） |
| **Redis 故障处理** | 知道 Redis 可能挂 | 说出主从切换可能丢 2s 数据 | 给出降级到 MySQL 悲观锁的完整方案，以及事后对账修正 Redis 的流程 |
| **生产经验** | 能回答追问 | 提到售罄标记未清除导致少卖的坑 | 详细讲三个坑（超卖复现、汇总成本、主从切换丢数据）及各自的解决方案 |
