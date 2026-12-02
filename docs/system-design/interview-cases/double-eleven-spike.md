---
title: 阿里双十一大促系统设计
---

# 阿里双十一大促系统设计

> **面试场景：** 阿里巴巴 / 字节跳动 高级后端工程师 / 系统架构师 系统设计面试  
> **练习说明：** 本文为模拟设计练习；无出处的规模、阈值与方案均为教学假设，不代表产品内部实现或真实面试记录。

## 题目背景

**模拟面试题目：**
> "请设计一套能支撑电商大促（参考双十一级别流量模型）的系统架构，重点解决零点峰值流量、高并发防超卖与高可用问题。你有 30 分钟，先从你认为最关键的问题开始。"

**业务背景与教学假设：**  
参考公开报道的历年双十一峰值量级，本题假设平台在零点迎来全天最高峰，峰值订单创建量达到 **583,000 笔/秒**（58.3 万 TPS），相比平日约 1.2 万 TPS 放大约 **50 倍**。高并发下响应延迟对转化率影响显著，系统需兼顾极低响应延迟与严格库存正确性。

**挑战清单：**
- 零点准时开抢，流量在 1 秒内从 0 上升到峰值（冷启动问题）
- 热门商品库存只有几千件，百万用户同时抢购（防超卖问题）
- 全链路任何一个环节故障都会影响千亿 GMV（高可用问题）
- 商品价格、库存实时变化，缓存与 DB 数据一致性（一致性问题）

---

## 关键指标估算

| 指标 | 估算过程 | 结果 |
|------|----------|------|
| 峰值 TPS | 历史数据：2023年峰值 58.3 万笔/秒 | **583,000 TPS** |
| 平时 TPS | 全年均摊日均约 10 亿笔，峰值 ÷ 50 | **~12,000 TPS** |
| 商品详情页 QPS | 每笔订单前约 50 次浏览，峰值 TPS × 50 | **~2,900 万 QPS** |
| 购物车操作 QPS | 每笔订单约 5 次购物车操作 | **~290 万 QPS** |
| 搜索 QPS | 参考淘宝搜索：峰值 50 万 QPS | **500,000 QPS** |
| 单机 Nginx 处理能力 | 10 万 QPS（典型值） | 需要 **290+ 台** 接入机 |
| 数据库连接数 | 单 MySQL 实例最大 2000 连接 | 需连接池 + 分库分表 |
| Redis 内存 | 1 亿商品 × 1KB 均值 = 100GB | **Redis 集群 200GB+**（留 buffer） |
| 带宽需求 | 2,900 万 QPS × 2KB 精简接口响应 ≈ **58 GB/s（约 464 Gbps）** | 假设静态图/页面由 CDN 承载且命中率 ≥ 90%，实际回源动态带宽约 5.8 GB/s（~46 Gbps），仍需多地域 CDN + 专线分摊 |

---

## 高层架构

```mermaid
graph TB
    subgraph Client["用户终端"]
        APP["APP / H5 / PC"]
    end

    subgraph CDN["CDN层（阿里云 CDN）"]
        CDN_STATIC["静态资源缓存<br/>商品图片/CSS/JS"]
        CDN_DYNAMIC["动态预热<br/>活动页面 / 商品详情"]
    end

    subgraph Access["接入层"]
        SLB["SLB 负载均衡<br/>（四层/七层）"]
        NGINX["Nginx 集群<br/>限速 + 防爬 + SSL 卸载"]
        GEO["GEO DNS<br/>就近路由"]
    end

    subgraph Gateway["网关层"]
        GW["API Gateway<br/>Token Bucket 全局限流<br/>鉴权 / 路由 / 灰度"]
    end

    subgraph Services["核心服务层（单元化部署）"]
        ORDER["订单服务<br/>Sentinel 线程隔离"]
        INVENTORY["库存服务<br/>分桶 Redis DECR"]
        PAYMENT["支付服务<br/>TCC 分布式事务"]
        PRODUCT["商品服务<br/>多级缓存"]
        USER["用户服务<br/>JWT 无状态"]
    end

    subgraph Cache["缓存层"]
        L1["L1 本地缓存<br/>Guava Cache（JVM内）<br/>1s TTL"]
        L2["L2 Redis 集群<br/>分片 × 3主3从<br/>5min TTL"]
    end

    subgraph DB["数据层"]
        MYSQL_MASTER["MySQL 主库<br/>（写）"]
        MYSQL_SLAVE["MySQL 从库 × 3<br/>（读）"]
        CANAL["Canal<br/>binlog 订阅"]
    end

    subgraph MQ["消息队列"]
        ROCKETMQ["RocketMQ<br/>订单异步处理<br/>库存扣减确认"]
    end

    subgraph Monitor["监控告警"]
        PROMETHEUS["Prometheus + Grafana<br/>实时大盘"]
        SENTINEL_CONSOLE["Sentinel 控制台<br/>实时限流配置"]
    end

    APP -->|"HTTPS"| CDN_STATIC
    APP -->|"动态请求"| GEO
    GEO --> SLB
    SLB --> NGINX
    NGINX --> GW
    GW --> ORDER
    GW --> PRODUCT
    GW --> USER
    ORDER --> INVENTORY
    ORDER --> PAYMENT
    ORDER --> ROCKETMQ
    PRODUCT --> L1
    L1 -->|"Miss"| L2
    L2 -->|"Miss"| MYSQL_SLAVE
    ORDER --> L2
    INVENTORY --> L2
    MYSQL_MASTER --> CANAL
    CANAL --> L2
    ROCKETMQ --> INVENTORY
```

**三地五中心部署：**

```mermaid
graph LR
    subgraph HZ["杭州（主）"]
        HZ1["单元 HZ-1<br/>用户 A-M"]
        HZ2["单元 HZ-2<br/>用户 N-Z"]
    end
    subgraph SH["上海（同城灾备）"]
        SH1["单元 SH-1<br/>镜像部署"]
        SH2["单元 SH-2<br/>镜像部署"]
    end
    subgraph SZ["深圳（异地灾备）"]
        SZ1["单元 SZ-1<br/>镜像部署"]
    end

    GEO_DNS["GEO DNS"] -->|"华东用户"| HZ1
    GEO_DNS -->|"华东用户"| HZ2
    GEO_DNS -->|"华南用户"| SZ1
    HZ1 <-->|"单元间同步"| SH1
    HZ2 <-->|"单元间同步"| SH2
    SH1 <-->|"同城同步"| SH2
    SH1 <-->|"跨域同步"| SZ1
    SH2 <-->|"跨域同步"| SZ1
```

---

## 核心设计决策

### 决策一：流量预热（Warm-up）策略

**问题：** 零点准时开抢，JVM 刚启动时 JIT 编译未完成，缓存全部冷数据，第一波请求响应时间是平时的 5-10 倍，极易把服务打垮。

**方案对比：**

| 方案 | 优点 | 缺点 | 适用场景 |
|------|------|------|----------|
| **直接全量上线** | 简单 | 冷启动必崩 | 不适用 |
| **提前扩容** | 可行 | 浪费资源 | 成本可接受时 |
| **Sentinel 预热模式（WarmUp）** | 自动匀速放量，JIT 和缓存自然预热 | 需要精调 warmUpPeriodSec | **大促首选** |
| **流量录制回放** | 精准预热真实业务逻辑 | 实现复杂 | 超高 SLA 场景 |

**典型工程预热步骤（教学模拟方案）：**
1. **T-1 小时（23:00）**：启动 JVM 预热，通过压测/影子流量向服务发送低频真实路径请求（约 10% 流量），触发 JIT 编译热点路径
2. **T-30 分钟（23:30）**：缓存预热，批量将大促商品库存、价格、基本信息写入 Redis
3. **T-5 分钟（23:55）**：Sentinel 配置 `warmUpPeriodSec=300`，限流从 10% 逐步爬升到 100%
4. **T-0（00:00）**：GEO DNS 切流，流量全量进入

```java
// Sentinel 预热限流规则配置示例
FlowRule rule = new FlowRule();
rule.setResource("placeOrder");
rule.setGrade(RuleConstant.FLOW_GRADE_QPS);
rule.setCount(100000);  // 最大 QPS = 10万
rule.setControlBehavior(RuleConstant.CONTROL_BEHAVIOR_WARM_UP);
rule.setWarmUpPeriodSec(300);  // 300秒内从冷状态爬升到峰值
FlowRuleManager.loadRules(Collections.singletonList(rule));
```

---

### 决策二：分层限流架构

**核心原则：** 流量越往后，越昂贵，越要保护。每一层都要做限流，层层收口。

```
用户请求 100%
    │
    ▼
接入层 Nginx（限速：连接数+IP频率）→ 拒绝 5%（爬虫/CC攻击）
    │ 95%
    ▼
网关层 API Gateway（Token Bucket 全局限流）→ 排队/拒绝 20%
    │ 75%
    ▼
服务层 Sentinel（线程隔离+熔断）→ 熔断降级 15%
    │ 60%
    ▼
缓存层 Redis（本地缓存兜底）→ 缓存命中 55%，回源 5%
    │ 5%
    ▼
数据层 MySQL（连接池限制）→ 最终落库 5%
```

**Nginx 层配置：**
```nginx
# 限制单 IP 每秒请求数
limit_req_zone $binary_remote_addr zone=api_limit:100m rate=100r/s;

# 限制并发连接数
limit_conn_zone $binary_remote_addr zone=conn_limit:100m;

server {
    location /api/order {
        limit_req zone=api_limit burst=200 nodelay;
        limit_conn conn_limit 10;
        # 超限返回 503 而非排队（大促期间快速失败）
        limit_req_status 503;
    }
}
```

**Token Bucket 全局限流（网关层）：**
- 全局 Token Bucket 存储在 Redis，用 Lua 脚本保证原子性
- 全局最大 TPS = 58 万，预留 20% buffer，设置 Token Bucket 容量 = 70 万/秒
- 限流被拒绝时返回 `HTTP 429 + Retry-After` 头，客户端排队重试

---

### 决策三：库存预占设计（核心防超卖）

**问题：** MySQL 的 UPDATE + SELECT FOR UPDATE 在 50 万 TPS 下会导致行锁等待队列堆积，响应时间从 5ms 膨胀到 5000ms，最终引发连接池耗尽。

**方案演进：**

| 版本 | 方案 | 特点与边界 |
|------|------|------|
| V1 | MySQL `SELECT ... FOR UPDATE` | 强一致，但单行锁排队，50 万 TPS 直接耗尽连接池 |
| V2 | 单 Key Redis 预扣 | 突破 DB 行锁，但存在单分片热点 Key 问题 |
| V3 | 分桶 Redis Lua 预扣 + Outbox/可靠消息 + DB 条件更新兜底 | **当前推荐架构**：Redis 负责抗峰值拦截，DB 负责最终权威裁决 |

> **关键安全边界（为什么不能只靠“Redis Lua 预扣 + 异步发 MQ”）**：
> 单纯在 Redis 执行 Lua 预扣后直接发 MQ 写库，存在三类资金/库存风险：
> 1. **进程崩溃 / 消息丢失**：Redis 扣减成功后，订单服务在写库或发 MQ 前崩溃，库存被扣却未生成订单（**少卖**）；
> 2. **消息重放 / 超时重试**：MQ 重复投递或客户端超时重试，若消费端没有业务幂等键，会导致重复扣减 DB 库存；
> 3. **Redis 主从异步复制切换**：主节点执行 `DECR` 后未同步到从节点即宕机，新主上库存值回退，放行多余请求进入异步落库——如果 DB 层只做无条件 `available = available - qty`，就会直接**超卖**。
>
> **完整防超卖闭环**：
> - **Redis 层（前置泄洪）**：分桶 + Lua 原子脚本同时完成“幂等标记检查 + 库存检查扣减”，拦截 99% 无效请求；
> - **持久化与可靠投递**：预扣结果通过本地 Outbox 表（或事务消息/预占流水账本）落盘，再由 Relay/CDC 可靠投递至库存服务；
> - **MySQL 权威裁决（最后防线）**：消费端在**同一数据库事务**内先以业务幂等键（`order_no` 唯一索引）写入库存扣减流水，再执行条件更新 `UPDATE inventory SET available = available - ?, frozen = frozen + ? WHERE sku_id = ? AND available >= ?`。若影响行数为 0（说明 Redis 主从切换导致多放行），拒绝履约并触发订单关闭与补偿；
> - **定时核对与回补**：定期比对 Redis 分桶余额、库存预占账本与 MySQL 权威库存，自动释放超时未支付订单的预占并修复少卖偏差。
>
> 更系统的并发写与库存账本设计见 [高并发写架构](../high-concurrency-write)。

**V3 详细设计：**

```mermaid
sequenceDiagram
    participant User as 用户
    participant OrderSvc as 订单服务
    participant Redis as Redis集群
    participant MQ as RocketMQ
    participant Consumer as 库存Consumer
    participant MySQL as MySQL

    User->>OrderSvc: 下单请求（sku_id=1001, qty=1, order_no）
    OrderSvc->>Redis: Lua 脚本：幂等检查 + 分桶库存预扣
    alt 预扣成功
        Redis-->>OrderSvc: 库存预扣成功（剩余N件）
        OrderSvc->>MySQL: 同一事务：INSERT 订单(待确认库存) + INSERT Outbox 事件
        OrderSvc-->>User: 下单已受理（排队确认库存中）
        Note over MySQL,MQ: Outbox Relay / 事务消息可靠投递
        MySQL->>MQ: 发布库存扣减确认事件（含 order_no 幂等键）
        MQ->>Consumer: 异步消费
        Consumer->>MySQL: 同一事务：INSERT 扣减流水(uk_order_no) + UPDATE inventory SET available=available-1 WHERE sku_id=1001 AND available>=1 + 推进订单至待支付
        Note over User,MySQL: 仅在 DB 权威库存确认扣减成功后开放支付入口；若极端异常导致 DB 库存不足，则关闭订单并回补/通知，避免“先付款后无货”
    else 库存不足
        Redis-->>OrderSvc: 返回 -1（未修改库存）
        OrderSvc-->>User: 商品已售罄
    end
```

**Redis 库存预加载（活动开始前 5 分钟执行）：**
```java
// 将 DB 库存分桶写入 Redis
public void preloadInventory(Long skuId, int totalStock, int bucketCount) {
    int stockPerBucket = totalStock / bucketCount;
    int remainder = totalStock % bucketCount;
    
    try (Pipeline pipeline = jedis.pipelined()) {
        for (int i = 0; i < bucketCount; i++) {
            String key = "inventory:sku:" + skuId + ":bucket:" + i;
            int bucketStock = stockPerBucket + (i == 0 ? remainder : 0);
            pipeline.set(key, String.valueOf(bucketStock));
            pipeline.expire(key, 7200); // 2小时过期
        }
        pipeline.sync();
    }
}
```

**库存预加载时间估算：**

| 参数 | 数值 |
|------|------|
| 热门 SKU 数量 | 100 万 |
| 分桶数 N | 100 |
| 总 Redis Key 数 | 100万 × 100 = **1 亿个 key** |
| 单 Redis 节点 Pipeline 写入速度 | ~50 万 SET/s |
| 最少预加载时间 | 1亿 ÷ 50万 = **200 秒** |
| 预加载窗口（T-5min = 300s） | 300s > 200s，**刚好满足** |
| 实际部署 | 多节点并行预加载（10 节点）→ 20s 完成 |

预加载在活动开始前 5 分钟由定时任务触发，逐批 Pipeline 写入，写入完成后设置 `preload_done` flag，流量切换脚本检查此 flag 后才开放零点入口。

---

### 决策四：多级缓存架构

**商品详情页缓存策略（读多写少，大促期间几乎只读）：**

```
请求 → L1 本地缓存（Guava，每 JVM 实例，1s TTL）
         ↓ Miss
       L2 Redis 集群（分片，TTL 5min）
         ↓ Miss（仅 1% 请求会到达这里）
       MySQL 从库（读）
```

**大促期间特殊处理：**
- 大促期间商品价格、库存每分钟可能变化，但用 **stale-while-revalidate** 策略：允许读到 10s 内的旧数据，后台异步更新
- L1 TTL 从平时的 10s 调整为 1s（减少脏读时间）
- 库存"0件"的售罄状态，写入 Redis 并设置本地缓存标记，后续请求直接在 JVM 层拦截

**缓存一致性保障（Canal + MQ）：**
```mermaid
sequenceDiagram
    participant Admin as 运营后台
    participant MySQL as MySQL主库
    participant Canal as Canal
    participant MQ as RocketMQ
    participant Cache as Redis集群

    Admin->>MySQL: UPDATE product SET price=99 WHERE id=1001
    MySQL->>Canal: binlog 变更事件
    Canal->>MQ: 发布商品变更消息
    MQ->>Cache: 删除/更新 Redis 缓存 key
    Note over Cache: 下次请求回源 MySQL 重建缓存
```

---

### 决策五：降级策略（Circuit Breaker 分级）

**降级分 5 个等级，从轻到重依次触发：**

| 等级 | 触发条件 | 降级内容 | 影响 |
|------|----------|----------|------|
| L1 | CPU > 70% | 关闭实时推荐，返回静态热门榜单 | 推荐精准度下降 |
| L2 | 错误率 > 1% | 关闭评论写入，只读不写 | 用户无法发表评论 |
| L3 | 错误率 > 5% | 关闭部分支付方式（花呗/信用卡），只保留余额/银行卡 | 支付选项减少 |
| L4 | 错误率 > 10% | 商品图片降级为缩略图（100KB → 5KB） | 图片质量下降 |
| L5 | 核心链路崩溃 | 展示静态降级页面（"系统繁忙，请稍后重试"） | 完全不可用 |

**Sentinel 降级规则配置示例：**
```java
// 基于响应时间的熔断降级
DegradeRule rule = new DegradeRule("placeOrder")
    .setGrade(CircuitBreakerStrategy.SLOW_REQUEST_RATIO.getType())
    .setCount(500)       // RT > 500ms 触发
    .setSlowRatioThreshold(0.5)  // 50% 慢请求触发熔断
    .setStatIntervalMs(10000)    // 统计 10 秒窗口
    .setMinRequestAmount(100)    // 至少 100 次请求才统计
    .setTimeWindow(30);          // 熔断 30 秒
```

---

## 详细设计

### 订单服务接口设计

```
POST /api/v1/orders
Request:
{
  "sku_id": 1001,
  "quantity": 1,
  "address_id": 8888,
  "coupon_id": "COUPON_001",
  "idempotency_key": "user_123_sku_1001_timestamp_1699372800"
}

Response (成功):
{
  "order_id": "2023111100001234567",
  "status": "PENDING_PAYMENT",
  "amount": 9900,
  "pay_expire_at": "2023-11-11T00:15:00Z"
}

Response (售罄):
{
  "code": "INVENTORY_SOLD_OUT",
  "message": "手慢了，该商品已售罄"
}

Response (限流):
HTTP 429
{
  "code": "RATE_LIMIT_EXCEEDED",
  "retry_after": 2
}
```

### 数据模型

**订单表（分库分表，按 user_id % 1024）：**
```sql
CREATE TABLE orders_0001 (
    id          BIGINT PRIMARY KEY,           -- 雪花算法ID
    order_no    VARCHAR(32) NOT NULL UNIQUE,  -- 业务订单号
    user_id     BIGINT NOT NULL,
    sku_id      BIGINT NOT NULL,
    quantity    INT NOT NULL,
    amount      BIGINT NOT NULL,             -- 单位：分
    status      TINYINT NOT NULL,            -- 0待支付 1已支付 2已取消
    created_at  DATETIME NOT NULL,
    paid_at     DATETIME,
    KEY idx_user_id (user_id),
    KEY idx_created_at (created_at)
) ENGINE=InnoDB;
```

**库存表：**
```sql
CREATE TABLE inventory (
    sku_id      BIGINT PRIMARY KEY,
    total       INT NOT NULL,               -- 总库存
    available   INT NOT NULL,               -- 可用库存
    frozen      INT NOT NULL DEFAULT 0,     -- 预占库存
    version     INT NOT NULL DEFAULT 0,     -- 乐观锁版本号
    updated_at  DATETIME NOT NULL
) ENGINE=InnoDB;
```

### 零点大促时序图

```mermaid
sequenceDiagram
    participant U as 用户（×100万）
    participant CDN as CDN
    participant GW as API Gateway
    participant Sentinel as Sentinel
    participant Order as 订单服务
    participant Inventory as 库存服务
    participant Redis as Redis
    participant MQ as RocketMQ
    participant DB as MySQL

    Note over U,DB: T-5min：系统就绪，库存预加载完成

    U->>CDN: 加载活动页面（静态）
    CDN-->>U: 命中缓存，<50ms 返回

    Note over U,DB: T-0：00:00:00 开抢

    U->>GW: POST /api/v1/orders（×100万并发）
    GW->>GW: Token Bucket 限流（放行70万/秒）
    GW->>Sentinel: 转发请求
    Sentinel->>Sentinel: 线程隔离（拒绝超出线程数的请求）
    Sentinel->>Order: 创建订单

    Order->>Redis: Lua 原子预扣 inventory:sku:{id}:bucket:{n}（含幂等键）
    alt 库存充足
        Redis-->>Order: 剩余库存 N
        Order->>DB: 同一事务：INSERT order（待支付）+ INSERT outbox
        Order-->>U: 下单受理成功，请在15分钟内支付
        DB->>MQ: Outbox Relay 可靠投递库存扣减消息
    else 库存不足
        Redis-->>Order: -1（已售罄，不扣减）
        Order-->>U: 很遗憾，商品已售罄
    end

    MQ->>Inventory: 消费库存扣减消息（按 order_no 幂等）
    Inventory->>DB: 事务：写扣减流水 + UPDATE inventory SET available=available-1 WHERE sku_id=? AND available>=1
```

---

## 常见故障场景与演练假设

以下为大促架构压测与故障演练中的典型教学场景，用于说明关键设计决策背后的根因。

### 场景一：零点峰值导致 MySQL 连接池耗尽

**模拟故障现象：**  
假设订单服务在零点峰值时大量请求返回 500。根因：MySQL 连接池上限仅配了 200 个连接，突发 TPS 远超预期，连接等待队列堆积并触发超时，拖垮上游线程池引发雪崩。

**改进措施：**
1. 连接池监控：将连接池等待队列长度接入 Prometheus，超过阈值触发告警
2. 自动扩容与限流保护：上游提前限流，结合 K8s HPA 按业务指标提前扩容（大促前预先扩到位，不完全依赖零点临时扩容）
3. 连接池配置优化：设置合理的 `connectionTimeout`（避免线程无限挂起），`maxPoolSize` 按 DB 实例核数与连接预算统一分配

### 场景二：活动变更触发 CDN 缓存集中击穿

**模拟故障现象：**  
假设活动页面提前 1 小时上线并由 CDN 缓存，零点前运营修改部分商品价格并一次性 Purge 全量 CDN 缓存，导致大量边缘节点同时回源，瞬间压垮源站与数据库（Cache Stampede）。

**改进措施：**
- 使用 `stale-while-revalidate`：缓存过期时先返回旧值，后台异步回源刷新，限制单 key 回源并发
- 大促核心窗口避免批量主动清缓存，改用分批刷新或版本化 URL 切换
- 采用 Cache-Aside + 随机 TTL（`base_ttl + random(0, 60s)`），错开大量 key 同时过期

### 场景三：Redis 分桶不均匀导致热点桶与“虚假售罄”

**模拟故障现象：**  
假设某爆款 SKU 备货 10 万件并拆分为 100 个桶（每桶 1000 件），但路由哈希分布不均导致部分请求集中在桶 0，该分片 CPU 打满且桶 0 提前归零，而其他桶仍有大量余量，造成“虚假售罄”。

**改进措施：**
- 换用分布更均匀的哈希（如 `CRC32(requestId) % bucketCount` 或随机选桶 + 顺延探测）
- 桶库存动态均衡：监控各桶剩余库存，当某桶剩余 < 10% 时，从库存充裕的桶异步迁移额度
- 增加“全局兜底桶”或空桶顺延策略：当前桶扣减失败时尝试相邻有余量的桶

### 场景四：超时重试导致重复扣库存

**模拟故障现象：**  
用户下单时，订单服务调用库存预扣接口发生网络超时（服务端已执行成功，但响应包丢失），调用方误判失败并发起重试，导致同一订单重复扣减库存。

**解决方案：**
```lua
-- Redis Lua 脚本：幂等扣减（同一 orderId 只扣一次）
local key = KEYS[1]            -- inventory key
local idempotency_key = KEYS[2] -- "deducted:orderId:xxx"
local qty = tonumber(ARGV[1])

-- 检查是否已扣减过
if redis.call("EXISTS", idempotency_key) == 1 then
    return redis.call("GET", key)  -- 返回当前库存，幂等成功
end

local current = tonumber(redis.call("GET", key))
if not current or current < qty then
    return -1  -- 库存未初始化或不足
end

redis.call("DECRBY", key, qty)
redis.call("SET", idempotency_key, "1", "EX", 3600)
return redis.call("GET", key)
```
> 注意：Redis Cluster 中 `KEYS[1]` 与 `KEYS[2]` 需通过相同的 hash tag（如 `{sku:1001:b0}`）确保落在同一 slot；且 Redis 幂等标记过期后仍需依赖数据库层 `order_no` 唯一索引兜底。

---

## 扩展考点

### 追问方向

1. **如果 Redis 集群在零点崩了怎么办？**  
   答：Redis 哨兵/Cluster 自动故障转移（30s 内切换）；降级方案：直接走 MySQL，但限流到 1/10 流量，接受部分用户排队等待。

2. **如何保证零点精准开卖，而不是 00:00:01 才开始？**  
   答：所有服务器 NTP 时间同步精度 < 10ms；开卖时间写入 Redis，服务端判断（不信任客户端时间）；Sentinel Dashboard 在 23:59:58 手动提前解除预热限流限制。

3. **大促结束后如何快速缩容？**  
   答：K8s HPA 根据 CPU/QPS 指标自动缩容，配置 `scaleDown.stabilizationWindowSeconds=300`（5 分钟稳定期，避免抖动）。

4. **如果某个 SKU 超卖了 1 件怎么办？**  
   答：订单进入待审核状态，由客服系统自动处理（发消息通知用户，提供优惠券补偿）；建立超卖监控，触发告警后人工介入。

**优惠券并发扣减（高频追问）**：双十一优惠券与库存面临相同的并发抢占问题。解决方案与分桶库存一致：Redis DECR 预扣（原子操作）+ 异步 MySQL 确认 + 幂等防重。不同点是优惠券有「每人限用一次」约束，需额外用 Redis Set（`coupon:used:{coupon_id}`，SADD 返回 0 表示已用）做幂等校验，同样封装进 Lua 脚本保证原子性。

### 高频追问：Kafka 消费堆积时系统会超卖吗？

这是双十一洪峰系统设计中**最难的 Gotcha 题**，必须准备好答案：

**问题场景：**
1. Kafka 消费堆积，MySQL `available` 列比 Redis 落后 5 分钟
2. 商品详情页从 MySQL **读副本**读取 `available=1`，展示"还剩 1 件"
3. 实际 Redis 库存已为 0（商品已售完）
4. 用户看到有货，点击下单 → Redis DECR 返回 -1 → 拒绝下单
5. 用户体验差：看到有货却买不到

**根本原因：** 商品详情页读 MySQL（有延迟），实际库存状态在 Redis（实时）

**解决方案：商品详情页库存状态读 Redis，不读 MySQL**

```python
def get_product_inventory_status(sku_id: str) -> dict:
    # 优先读 Redis 的售罄标记（O(1)，实时）
    soldout_flag = redis.get(f"soldout:{sku_id}")
    if soldout_flag:
        return {"available": 0, "status": "SOLDOUT"}
    
    # 聚合各桶剩余库存（粗略展示，不保证精确）
    total = sum(
        max(0, int(redis.get(f"inv:{sku_id}:{i}") or 0))
        for i in range(BUCKET_COUNT)
    )
    return {"available": total, "status": "ON_SALE" if total > 0 else "SOLDOUT"}
```

MySQL 的 `available` 列仅用于离线对账和补货决策，**不作为实时库存展示的数据源**。

### 预售系统设计（双峰流量）

现代双十一已演变为「两段式流量」：

```
时间轴：
10月31日 20:00  →  11月1日 00:00  →  11月11日 00:00
    ↓                    ↓                   ↓
[定金支付峰值]      [定金支付结束]         [尾款支付峰值]
  约 30% 峰值            锁定库存             100% 峰值
```

**定金阶段的设计变化：**
1. **库存预锁**：用户支付定金后，该 SKU 库存从「可售库存」转移到「预售锁定库存」，尾款支付时直接从锁定库存扣，不参与零点抢购
2. **两段式账务**：定金支付 → 冻结定金金额；尾款支付 → Confirm 冻结金额 + 扣除尾款；用户不支付尾款 → 定金不退（业务规则，技术上 Cancel 定金冻结）
3. **分流效果**：预售将约 40% 的热门 SKU 需求提前锁定，大幅降低零点峰值强度（2023年估算从纯秒杀模式下降约 35% 的实际零点峰值）

**追问：「定金支付后 SKU 断货怎么办？」**
→ 预售阶段超量发放定金名额（超卖 5%），依赖取消率（约 3-5% 用户不支付尾款）自然消化；若最终断货，平台赔付双倍定金（业务兜底）。

### 边界 Case

- **库存补货场景：** 大促中途追加库存，需同步更新 Redis 所有分桶（批量 INCRBY）
- **取消订单库存回滚：** 支付超时取消订单，需 INCR Redis + UPDATE MySQL，两者需在同一个分布式事务（TCC Cancel）中处理
- **跨境商品时区问题：** 东南亚用户零点 ≠ 北京零点，需按用户所在时区设置开售时间

### 演进路径

```
Phase 1（初期）：单 MySQL + 应用层乐观锁
    ↓ 流量增长
Phase 2：Redis 缓存层 + MySQL 异步写
    ↓ 单 Redis 热点
Phase 3：Redis 分桶 + 分库分表
    ↓ 单机房风险
Phase 4：异地多活 + 单元化部署
    ↓ 运维复杂度
Phase 5：全链路压测平台 + 混沌工程常态化
```

### Redis 不可用时的降级方案

| Redis 角色 | 宕机影响 | 降级策略 |
|-----------|---------|---------|
| 库存 Redis 主节点 | 无法扣减库存，下单失败 | Sentinel 切换（10-30s），期间返回「系统繁忙」；同时开启 MySQL 直扣兜底（QPS 限制在 5000） |
| 商品详情缓存 Redis | 大量回源 MySQL | L1 本地缓存（Guava，TTL 5min）撑住大部分流量；MySQL 读副本承接剩余 |
| 限流 Redis | 限流失效，流量直打后端 | Nginx 层 `limit_req` 兜底；各服务线程池隔离防止雪崩 |

大促前强制演练 Redis 主从切换（混沌工程），确保 Sentinel 选举时间 < 30s。

### 监控与告警指标

| 指标 | 类型 | 告警阈值 | 说明 |
|------|------|---------|------|
| `sentinel_reject_qps` | Counter | > 10万/s 触发告警 | Sentinel 限流拒绝量，说明流量超过预期 |
| `redis_inventory_memory_usage` | Gauge | > 80% 触发扩容 | 库存 Redis 内存，接近上限触发分桶扩容 |
| `kafka_inventory_consumer_lag` | Gauge | > 10万 触发告警 | 库存扣减消费堆积 |
| `order_create_success_rate` | Counter | < 95% 触发告警 | 下单成功率（含库存不足的正常拒绝应排除） |
| `mysql_slow_query_rate` | Counter | > 1% 触发告警 | 慢查询（>100ms）比例，大促期间指标基线升高 |
| `l1_cache_hit_rate` | Counter | < 90% 触发告警 | JVM 本地缓存命中率，低于阈值说明缓存未预热 |

---

## 面试评分维度

| 维度 | 基础分（60分） | 加分项（80+分） | 满分项（100分） |
|------|----------------|-----------------|-----------------|
| **问题识别** | 能说出"防超卖"和"高可用"两个核心问题 | 主动量化规模（50x 峰值、58万TPS） | 按时间维度拆分问题（预热→峰值→退潮） |
| **架构设计** | 画出分层架构（接入/服务/缓存/DB） | 说出多级缓存策略（L1/L2）和降级分级 | 设计单元化异地多活，说明数据同步方案 |
| **库存方案** | 知道 Redis DECR 防超卖 | 说出分桶策略和原因（避免热点 Key） | 设计完整的 Redis + MQ + MySQL 三层方案，包含幂等 Lua 脚本 |
| **限流设计** | 知道 Token Bucket 限流 | 说出分层限流（Nginx→Gateway→Sentinel） | 给出各层具体参数，说明 warm-up 预热策略 |
| **降级策略** | 知道熔断降级概念 | 列举具体降级项（推荐/评论/支付方式） | 定义 5 级降级方案，说明触发条件和恢复条件 |
| **生产经验** | 能回答追问 | 主动提出 CDN 缓存击穿、连接池等坑 | 结合具体数据（2012/2016 事故）讲清楚 Root Cause + 改进 |
