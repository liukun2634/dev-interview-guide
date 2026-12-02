---
title: 支付宝支付系统设计
---

# 支付宝支付系统设计

> **面试场景：** 蚂蚁集团 / 腾讯支付 高级后端工程师 / 金融系统架构师 系统设计面试  
> **练习说明：** 本文为模拟设计练习；无出处的规模、阈值与方案均为教学假设，不代表产品内部实现或真实面试记录。

## 题目背景

**模拟面试题目：**
> "请设计一个支付系统，类似支付宝。需要支持用户之间转账、用户给商户付款。重点考虑高并发下的数据一致性，以及资金安全。"

**业务背景：**  
2023 年双十一，支付宝峰值处理 **583,000 笔/秒**（58.3 万 TPS），日均交易额万亿级人民币。支付系统的核心特征是**零容错**——任何一笔账务错误（多扣/少扣/重复扣）都可能面临法律风险和用户信任危机。

**与普通业务系统的本质区别：**
- **强一致性优先**：宁可响应慢，也不能出现账务不平
- **幂等性是一等公民**：网络抖动导致的重试不能导致重复扣款
- **对账是最后防线**：所有实时系统都可能出 Bug，对账发现并修复差错
- **合规审计**：每一笔资金流动都必须有完整的流水记录，可追溯

---

## 关键指标估算

| 指标 | 估算过程 | 结果 |
|------|----------|------|
| 峰值 TPS | 2023双十一历史峰值 | **583,000 TPS** |
| 日均交易笔数 | 全年约 3000 亿笔 ÷ 365 | **~8.2 亿笔/天** |
| 日均交易额 | 淘宝+支付宝整体 GMV | **~万亿级/天（大促）** |
| 账务流水存储 | 8.2亿笔/天 × 500B/笔 | **~400GB/天**，需要分库分表+冷热分层 |
| P99 延迟要求 | 用户侧感知：支付确认 < 3s | 核心链路 P99 < **1000ms** |
| 对账文件大小 | 8.2亿笔 × 100B（精简字段） | **~82GB/天**，银行清算文件对比 |
| 数据库连接数 | 58.3万TPS ÷ 每连接1000TPS | 需 **580+ 数据库连接**，分库分表后分散 |
| 幂等存储 | 8.2亿笔/天幂等key，TTL 7天 | Redis 存储约 **100GB**（压缩后） |

---

## 高层架构

```mermaid
graph TB
    subgraph Client["客户端"]
        APP["支付宝 APP"]
        MERCHANT["商户收银台<br/>（Web / POS）"]
    end

    subgraph Gateway["支付网关"]
        SIGN["签名验证<br/>RSA2 / SM2"]
        AUTH["权限鉴定<br/>OAuth2.0"]
        IDEMPOTENCY["幂等检查<br/>trade_no 唯一索引"]
        LIMITER["限流熔断<br/>Sentinel + Hystrix"]
    end

    subgraph Core["支付核心服务"]
        TRADE["交易服务<br/>订单创建/查询"]
        ACCOUNT["账务服务<br/>余额变更/冻结"]
        CHANNEL["渠道服务<br/>银行/微信/Apple Pay"]
        NOTIFICATION["通知服务<br/>回调商户/发短信"]
    end

    subgraph TCC["内部账务协调（站内余额场景）"]
        TCC_COORD["TCC 协调者<br/>仅协调站内可控账务"]
        TCC_LOG["事务日志<br/>记录 Try/Confirm/Cancel"]
    end

    subgraph Risk["风控系统"]
        REALTIME_RISK["实时风控<br/>规则引擎（<50ms）"]
        ML_RISK["ML 风控模型<br/>异步（<200ms）"]
    end

    subgraph DB["数据层"]
        ACCOUNT_DB["账务库主集群<br/>（共识/半同步多副本）"]
        ACCOUNT_DB_BACKUP["异地灾备账务库<br/>（Binlog/Outbox 同步）"]
        TRADE_DB["交易库<br/>（分库分表）"]
        IDEMPOTENCY_REDIS["幂等 Redis<br/>TTL 7天"]
    end

    subgraph Bank["外部渠道"]
        BANK_A["建设银行"]
        BANK_B["招商银行"]
        UNIONPAY["银联"]
    end

    subgraph Reconcile["对账系统"]
        RECONCILE_JOB["T+1 对账 Job<br/>凌晨 2:00"]
        DIFF_HANDLER["差错处理工单<br/>证据核验 / 审批调账"]
        LEDGER_FILE["银行清算文件<br/>SFTP 获取"]
    end

    APP --> SIGN
    MERCHANT --> SIGN
    SIGN --> AUTH
    AUTH --> IDEMPOTENCY
    IDEMPOTENCY --> LIMITER
    LIMITER --> TRADE
    TRADE --> REALTIME_RISK
    TRADE --> TCC_COORD
    TRADE --> CHANNEL
    TCC_COORD --> ACCOUNT
    TCC_COORD --> TCC_LOG
    CHANNEL --> BANK_A
    CHANNEL --> BANK_B
    CHANNEL --> UNIONPAY
    ACCOUNT --> ACCOUNT_DB
    ACCOUNT_DB -.->|"同步/CDC复制"| ACCOUNT_DB_BACKUP
    TRADE --> TRADE_DB
    IDEMPOTENCY --> IDEMPOTENCY_REDIS
    TRADE --> NOTIFICATION
    ACCOUNT_DB --> RECONCILE_JOB
    LEDGER_FILE --> RECONCILE_JOB
    RECONCILE_JOB --> DIFF_HANDLER
```

---

## 核心设计决策

### 决策一：支付事务模型——区分站内余额与外部银行渠道

**问题：** 一笔付款既可能是“站内买家余额 → 站内卖家余额”，也可能是“外部银行卡扣款 → 商户入账”。两类路径的外部协议完全不同，**不能把 TCC 机械套用到外部银行渠道**。

**核心区分：**

| 支付路径 | 参与者边界 | 推荐事务/状态模型 | 关键原因 |
|----------|------------|------------------|----------|
| **站内余额支付 / 转账** | 买家账户、卖家账户均受内部账务系统控制，支持冻结/解冻语义 | **TCC（Try-Confirm-Cancel）** 或单账务库本地事务 | 内部账务支持显式冻结资源，避免跨服务长时间持数据库锁 |
| **外部银行 / 卡组织渠道** | 外部银行通常**不提供** Try/Confirm/Cancel 三段接口，只提供扣款/代扣/预授权及查单接口 | **交易状态机 + 渠道幂等键 + 异步回调 + 主动查单 + 对账** | 银行返回 `pending`（受理中）不等于 Try 成功；接口超时更**不等于失败**，严禁当成失败直接取消或让用户无幂等重付 |

**方案对比（站内跨服务账务）：**

| 方案 | 优点 | 缺点 | 适用 |
|------|------|------|------|
| **XA 2PC（强一致）** | DB 原生支持 | 全局锁阻塞，吞吐低；协调者故障易遗留悬挂锁 | 低并发系统 |
| **SAGA（补偿事务）** | 无冻结接口，适合长流程 | 中间状态可见，补偿需处理资金冲正与退回 | 长流程履约编排 |
| **TCC（Try-Confirm-Cancel）** | 无数据库长锁，冻结语义清晰，最终一致 | 业务需实现 3 个接口及幂等/空回滚/防悬挂 | **站内跨库账务核心链路** |
| **本地消息表 / Outbox** | 实现简洁、解耦 | 异步最终一致，有延迟 | 商户通知、积分、营销等非核心链路 |

**1）站内余额支付的 TCC 实现（仅限可控内部账务）：**

```mermaid
sequenceDiagram
    participant Coord as TCC 协调者
    participant Buyer as 买家账务服务
    participant Seller as 卖家账务服务

    Note over Coord,Seller: Phase 1: Try（资源预留）

    Coord->>Buyer: Try：冻结买家余额 100 元（available-=100, frozen+=100）
    Buyer-->>Coord: Try 成功（资金已冻结）

    Coord->>Seller: Try：创建卖家待入账冻结单（in_transit+=100）
    Seller-->>Coord: Try 成功

    Note over Coord,Seller: Phase 2a: Confirm（所有 Try 成功后）

    Coord->>Buyer: Confirm：实扣冻结余额（frozen-=100）并记账务流水
    Buyer-->>Coord: Confirm 成功

    Coord->>Seller: Confirm：待入账转为可用余额（in_transit-=100, available+=100）
    Seller-->>Coord: Confirm 成功

    Note over Coord,Seller: Phase 2b: Cancel（任意 Try 失败时触发）

    Coord->>Buyer: Cancel：解冻买家余额（若 Try 已执行）
    Coord->>Seller: Cancel：冲销待入账记录
```

**2）外部银行渠道支付的状态机流程（非 TCC）：**

```text
交易状态流转：INIT -> CHANNEL_PROCESSING -> SUCCESS / FAILED
```
1. 交易服务落盘支付单（生成全局唯一 `channel_req_no`），状态置为 `CHANNEL_PROCESSING`；
2. 渠道服务携带 `channel_req_no` 请求银行扣款：
   - 银行返回明确成功 → 幂等推进交易单至 `SUCCESS`，再驱动卖家入账与商户通知；
   - 银行返回明确业务失败（如余额不足、密码错）→ 推进至 `FAILED`；
   - 银行返回 `pending`（受理中）或发生**网络超时** → **保持 `CHANNEL_PROCESSING` 未知态**，既不直接给卖家入账，也不立即判定失败；
3. 后台任务按退避间隔使用同一 `channel_req_no` **主动向银行查单**，结合银行异步回调收敛至终态；极端未决单由 T+1 清算对账兜底。

**空回滚、防悬挂与幂等防护（单库同一本地事务内裁决）：**
```java
// TCC Cancel 接口必须在同一本地事务内做状态裁决与解冻，防止并发重入或中途崩溃导致重复解冻
@Transactional(rollbackFor = Exception.class)
@Override
public boolean cancel(BusinessActionContext ctx) {
    String tradeNo = ctx.getActionContext("trade_no").toString();

    // 使用 SELECT ... FOR UPDATE 锁住事务记录（或靠 uk_trade_no 唯一键冲突裁决）
    TccRecord record = tccRecordRepo.findByTradeNoForUpdate(tradeNo);
    if (record == null) {
        // 空回滚：Try 从未执行，插入一条 CANCELED 记录防悬挂（后续 Try 插入 uk_trade_no 冲突时直接拒绝）
        tccRecordRepo.insertIgnore(TccRecord.canceledRecord(tradeNo));
        return true;
    }

    if (TccStatus.CANCELED.equals(record.getStatus())) {
        // 幂等：已经 Cancel 过，直接返回成功
        return true;
    }

    // CAS 将状态从 TRYING 推进到 CANCELED；仅更新成功（影响行数 == 1）时才执行解冻，杜绝并发双解冻
    int transitioned = tccRecordRepo.compareAndUpdateStatus(tradeNo, TccStatus.TRYING, TccStatus.CANCELED);
    if (transitioned == 1) {
        accountService.unfreeze(ctx.getActionContext("user_id"),
                                ctx.getActionContext("amount"));
    }
    return true;
}
```

---

### 决策二：幂等设计

**问题：** 网络超时导致客户端重试，或 MQ 消息重复投递，都可能触发重复扣款。

**三层幂等防护：**

```
Layer 1: API 层 —— trade_no 唯一索引（数据库级别）
    └─ 同一 trade_no 重复请求，直接返回首次结果

Layer 2: Redis 层 —— 分布式锁（防并发重复提交）
    └─ SET NX + EX，同一 trade_no 只允许一个线程处理

Layer 3: 业务层 —— 状态机检查（双重保险）
    └─ 已支付/已取消的订单拒绝重复处理
```

**核心幂等表设计：**
```sql
CREATE TABLE idempotency_record (
    trade_no    VARCHAR(64) PRIMARY KEY,    -- 全局唯一交易号（雪花算法）
    status      TINYINT NOT NULL,           -- 0处理中 1成功 2失败
    result      TEXT,                       -- 序列化的响应结果（成功时缓存）
    created_at  DATETIME NOT NULL,
    expired_at  DATETIME NOT NULL           -- 7天后过期（定时清理）
) ENGINE=InnoDB;
```

**trade_no 生成规则（雪花算法扩展版）：**
```
trade_no = 时间戳(41bit) + 机房ID(5bit) + 机器ID(10bit) + 序列号(8bit)
         = 64bit 整数，转 10进制约 20位数字
示例：2311110000012345678（23=年，1111=日期，后面是唯一序列）
```

---

### 决策三：对账系统设计

**对账是所有实时系统的最后防线。** 不管幂等做得多好，总有极端 Case（机器宕机恰好在写 DB 之前）导致数据不一致，对账负责发现并修复。

**T+1 对账流程：**

> **先统一差异口径（避免“长款/短款”歧义）**：不同金融机构的“长款/短款”常因站在“银行清算资金视角”还是“业务账面视角”而相反，因此在工程系统中建议统一以**集合差枚举 + 交易方向（收款/退款/代付）**命名，下文以**收单/代扣入账方向**为例，统一以**渠道实际清算资金**为基准描述：
> - **渠道长款（`CHANNEL_ONLY`：银行有、我方无或记失败）**：银行实际已扣款清算，但我方漏记账或记为失败（多收了用户/渠道的钱）；
> - **渠道短款（`INTERNAL_ONLY`：我方有、银行无）**：我方记为支付成功并可能已入账，但银行清算文件无此成功记录（应收未收）。

```mermaid
flowchart TD
    A["凌晨 2:00<br/>对账 Job 启动"] --> B["获取银行清算文件<br/>via SFTP"]
    B --> C["解析银行文件<br/>→ 渠道流水集合 B"]
    C --> D["查询内部账务流水<br/>→ 内部流水集合 A"]
    D --> E{"按 trade_no + 交易方向比对"}

    E -->|"B中有，A中无/失败"| F["CHANNEL_ONLY（渠道长款）<br/>银行已清算，我方未记成功"]
    E -->|"A中有，B中无"| G["INTERNAL_ONLY（渠道短款）<br/>我方记成功，银行未清算"]
    E -->|"A与B均有但金额不符"| H["AMOUNT_MISMATCH（金额差错）<br/>高危异常，严禁自动平账"]
    E -->|"A与B均有且金额/方向一致"| I["核对通过"]

    F --> J["写入差错工单表<br/>关联原始报文与查单证据"]
    G --> J
    H --> J
    J --> K{"是否跨日未达账<br/>或明确可核验的单边状态差？"}
    K -->|"是（经查单/T+2清算确认）"| L["按交易方向执行幂等补单/退款<br/>并保留审计流水"]
    K -->|"否（含所有金额差错）"| M["冻结相关结算 + 人工复核审批<br/>调取原请求/渠道回执核验后调账"]
```

**对账差异分类与处理决策表（以收款方向为例）：**

| 差异类型 | 明确定义 | 常见原因 | 证据核验与处理流程 |
|---------|---------|---------|-------------------|
| **`CHANNEL_ONLY`（渠道长款）** | 渠道清算成功，我方无记录或状态为失败/处理中 | 回调丢失、超时查单未完成 | 1. 核查内部所有状态交易单及原始请求报文，向渠道再次查单确认终态与交易方向；<br>2. 若对应订单有效且未超时关闭 → 幂等补记成功并推进履约；<br>3. 若订单已取消/重复扣款/无匹配订单 → 发起**原路退款**并记录退款凭证，不占压用户资金 |
| **`INTERNAL_ONLY`（渠道短款）** | 我方记录成功，渠道当日清算文件无记录 | 跨日切账（未达账）、错记成功、渠道撤单 | 1. 立即调用渠道查单接口确认交易终态；<br>2. 若为跨日交易（如 23:59 提交、次日清算）→ 标记**未达账**挂起，待 T+2 清算文件核销；<br>3. 确认渠道确实未扣款成功 → 生成异常工单，拦截/冻结对应商户待结算资金并人工核查冲正 |
| **`AMOUNT_MISMATCH`（金额差错）** | 双方均有成功记录，但金额或币种不一致 | 手续费净额/全额口径差异、汇率换算、单位（分/元）Bug 或报文异常 | **严禁简单按银行金额自动平账！**<br>1. 立即告警并冻结该笔关联结算；<br>2. 核对原始签名请求金额、渠道回执、手续费拆账规则及交易方向（收款 vs 退款）；<br>3. 确认真实错误归属后，走双人审批的财务调账/差额退补或向银行发起争议申诉（Chargeback/调单） |
| **`STATUS_MISMATCH`（状态未收敛）** | 内部仍为 `CHANNEL_PROCESSING`，渠道已达终态 | 回调丢失且定时查单尚未完成 | 核验渠道终态与金额一致后，按终态推进内部状态机并触发后续记账或关闭流程 |

> **核心原则**：任何差错处理都必须基于**交易方向、渠道终态与原始交易凭证**双重核验，严禁设置“小额自动平账”或“金额差一律以单方为准自动退补”，防止程序 Bug 或恶意篡改被静默掩盖。

---

### 决策四：数据库分库分表

**问题：** 8.2亿笔/天流水，单表很快超过千万行，查询性能下降。

**分表策略：**

```
交易库（trade_db）：按 user_id % 1024 分表
    ├─ trade_0000（user_id % 1024 == 0 的用户）
    ├─ trade_0001
    ├─ ...
    └─ trade_1023

路由索引库（route_db）：trade_no → user_id 的映射
    ├─ trade_route_0（trade_no % 256 == 0）
    └─ ...

账务库（account_db）：按 user_id % 256 分表（账户数 << 交易数）
```

**两种查询模式：**

```java
// 查询 1：根据 user_id 查自己的交易记录（直接路由）
public List<Trade> findByUserId(Long userId, PageParam page) {
    int tableIndex = userId.intValue() % 1024;
    String tableName = "trade_" + String.format("%04d", tableIndex);
    return jdbcTemplate.query(
        "SELECT * FROM " + tableName + " WHERE user_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?",
        userId, page.getSize(), page.getOffset()
    );
}

// 查询 2：根据 trade_no 查交易（需要先查路由表）
public Trade findByTradeNo(String tradeNo) {
    // 第一步：查路由表，获取 user_id
    int routeIndex = tradeNo.hashCode() & 255;
    Long userId = routeDb.queryForObject(
        "SELECT user_id FROM trade_route_" + routeIndex + " WHERE trade_no=?",
        Long.class, tradeNo
    );
    // 第二步：根据 user_id 路由到正确分表
    return findByUserIdAndTradeNo(userId, tradeNo);
}
```

---

### 决策五：资金安全——账务高持久与跨库容灾

**问题：** 账务数据是最核心的资产，不能因为单机磁盘损坏或单机房故障造成已提交账务丢失。

> **常见反模式警告**：不要在应用层用普通 `@Transactional` 去同时写两个独立数据源（`masterDataSource` 和 `backupDataSource`）！Spring 默认 `@Transactional` 只绑定**单一数据源的本地事务管理器**，无法保证两个独立数据库之间的原子提交——一旦主库提交成功、备库超时或应用崩溃，就会出现双库永久不一致。

**正确的工程实现分层：**

1. **数据库层同步 / 共识复制（首选，无需应用层双写）**：
   - 使用支持多副本共识协议的金融级数据库（如 OceanBase Paxos 三副本、TiDB Raft），或 MySQL Group Replication / 增强半同步复制（`rpl_semi_sync_master_wait_point = AFTER_SYNC`）；注意传统半同步复制在超时（`rpl_semi_sync_master_timeout`）后会退化为异步复制，对严格 RPO=0 的核心账务应优先采用 Raft/Paxos 多副本共识，确保多数派落盘后再向应用返回提交成功；
   - 应用侧只需对单一逻辑账务库使用标准本地事务（余额更新 + 账务流水写入同一事务）。
2. **必须跨独立库 / 异地容灾同步时**：
   - 主账务库在**同一本地事务**内完成：乐观锁扣减/入账 + 写入账务流水 + 写入 Outbox 同步事件；
   - 由独立 Relay / Binlog CDC 异步（或准同步）投递至异地灾备库，消费端按 `trade_no` 唯一索引幂等回放，并辅以持续账务核对与补偿恢复任务。

**单账务库标准事务实现（余额 + 流水原子落库，由底层共识/半同步复制保障容灾）：**
```java
@Transactional(rollbackFor = Exception.class)
public void updateBalance(Long userId, BigDecimal delta, String tradeNo, Long currentVersion) {
    // 1. 先插入唯一账务流水（uk_trade_no 防重复入账）
    int inserted = accountMapper.insertJournal(tradeNo, userId, delta);
    if (inserted == 0) {
        return; // 幂等返回
    }

    // 2. 条件更新账户余额（保证余额不为负 + 乐观锁防并发覆盖）
    int updated = accountMapper.updateBalanceWithCheck(userId, delta, currentVersion);
    if (updated == 0) {
        throw new ConcurrentOrInsufficientBalanceException(tradeNo); // 触发事务整体回滚
    }
    // 事务提交时，由数据库共识/半同步复制机制确保日志同步到备副本后返回成功
}
```

---

### 决策六：银行渠道限流熔断

**问题：** 银行接口是外部系统，SLA 仅 99.9%，且在大促期间响应变慢（500ms → 5000ms）。

**Hystrix 熔断配置：**
```java
@HystrixCommand(
    commandProperties = {
        @HystrixProperty(name="execution.isolation.thread.timeoutInMilliseconds", value="500"),
        @HystrixProperty(name="circuitBreaker.requestVolumeThreshold", value="20"),
        @HystrixProperty(name="circuitBreaker.errorThresholdPercentage", value="50"),
        @HystrixProperty(name="circuitBreaker.sleepWindowInMilliseconds", value="30000")
    },
    fallbackMethod = "bankPaymentFallback"
)
public BankResponse callBankApi(BankRequest request) {
    return bankHttpClient.deduct(request);
}

// 熔断后的降级处理：不是直接失败，而是转入"处理中"状态
public BankResponse bankPaymentFallback(BankRequest request) {
    // 将交易标记为"银行处理中"，异步轮询银行结果
    tradeService.markAsBankPending(request.getTradeNo());
    // 返回给用户："支付请求已提交，请稍等"
    return BankResponse.pending("支付请求已提交，预计1-5分钟内完成");
}
```

---

### 决策七：ML 风控模型设计

支付系统中 ML 风控模型是拦截欺诈交易的核心防线，必须在不影响正常支付体验的前提下完成判定。

**特征工程（三类核心特征）：**

| 特征类别 | 示例 | 更新频率 |
|---------|------|---------|
| 速度特征（Velocity） | 同设备1分钟内支付次数、同账户1小时内收款次数 | 实时（Flink 滑动窗口） |
| 设备指纹 | 设备 ID、IP、GPS 位置、UA、操作系统版本 | 每次请求 |
| 图特征（Graph） | 收款账户的资金网络（洗钱路径检测） | T+1 离线图计算 |

**双模型架构（同步 + 异步）：**

```mermaid
flowchart LR
    A[支付请求] --> B{同步风控\nLightGBM <50ms}
    B -->|低风险| C[直接放行]
    B -->|中风险| D[短信验证码]
    B -->|高风险| E[人脸识别]
    A --> F[异步深度模型\nDNN <200ms]
    F -->|判定欺诈| G[事后冻结账户]
    F -->|正常| H[记录日志]
```

- **同步模型（LightGBM）**：特征 150 个（速度特征 + 设备指纹），P99 < 50ms，在支付链路上同步调用；阈值调整：宁可误杀 1% 正常用户，不放过 0.01% 欺诈
- **异步模型（DNN/图神经网络）**：特征更丰富（含图特征），200ms 内完成，支付完成后异步调用；判定欺诈则事后冻结 + 短信通知
- **模型更新**：欺诈模式变化快（攻防对抗），LightGBM 每周重训，DNN 每月重训；新样本来自「已确认欺诈」的交易（T+2 对账确认）

> **LightGBM 与 DNN 并行执行架构：**  
> 两个模型**并行**运行（不是串行），各自有独立的 GPU 推理服务器：同步 LightGBM（CPU推理，P99 < 30ms）和异步 DNN（GPU推理，P99 < 200ms）同时接收支付事件。最终风控决策取两者**加权融合分数**（w₁×LGB_score + w₂×DNN_score），阈值由业务策略配置。LightGBM 超时（30ms）时降级为**规则引擎兜底**（速度特征简单阈值判断）。

**生产挑战：**
- 模型误杀率 0.1% 对于日均 1000 万笔交易 = 每天 10,000 笔正常交易被拦截，运营成本高，需要快速申诉通道
- 欺诈模式漂移（Concept Drift）：新型欺诈手法出现后 48 小时内需要更新模型，需要快速训练和上线流程

---

## 详细设计

### 完整支付流程（以银行卡渠道支付为例）

```mermaid
sequenceDiagram
    participant User as 用户 APP
    participant GW as 支付网关
    participant Trade as 交易服务
    participant Risk as 风控系统
    participant Channel as 渠道服务
    participant Bank as 银行渠道
    participant Account as 账务服务
    participant Notify as 通知服务
    participant Merchant as 商户系统

    User->>GW: 发起支付（trade_no, amount, merchant_id）
    GW->>GW: 验签（RSA2）+ 幂等检查（trade_no 是否已处理）
    
    alt 幂等命中（已处理过）
        GW-->>User: 直接返回历史结果
    end
    
    GW->>Trade: 创建交易单（状态=INIT）
    Trade->>Risk: 风控检查（同步，<50ms）
    Risk-->>Trade: 通过 / 拒绝
    
    alt 风控拒绝
        Trade-->>User: 支付失败（风险交易，请联系客服）
    end
    
    Trade->>Trade: 推进状态=CHANNEL_PROCESSING，生成唯一 channel_req_no
    Trade->>Channel: 提交银行扣款请求（携带 channel_req_no）
    Channel->>Bank: 调用银行代扣接口
    alt 银行同步返回明确成功
        Bank-->>Channel: 扣款成功
    else 银行返回 pending 或网络超时
        Bank-->>Channel: 受理中 / 超时（未知态）
        Note over Channel,Bank: 保持 CHANNEL_PROCESSING，等待回调并定时主动查单
        Channel->>Bank: 按 channel_req_no 主动查单
        Bank-->>Channel: 确认终态=扣款成功
    end

    Channel-->>Trade: 银行确认扣款成功
    Trade->>Account: 幂等驱动卖家账户入账（余额+流水同事务）
    Account-->>Trade: 入账完成
    Trade->>Trade: 更新交易状态=SUCCESS
    Trade-->>GW: 支付成功
    GW-->>User: 支付成功
    
    Trade->>Notify: 通过 Outbox/MQ 异步通知商户
    Notify->>Merchant: POST /callback（带签名）
    Merchant-->>Notify: HTTP 200（ACK）
```

### 数据模型

**账户表：**
```sql
CREATE TABLE account (
    user_id     BIGINT PRIMARY KEY,
    balance     DECIMAL(20,2) NOT NULL DEFAULT 0.00,    -- 可用余额
    frozen      DECIMAL(20,2) NOT NULL DEFAULT 0.00,    -- 冻结余额
    version     BIGINT NOT NULL DEFAULT 0,              -- 乐观锁版本
    created_at  DATETIME NOT NULL,
    updated_at  DATETIME NOT NULL,
    CHECK (balance >= 0),
    CHECK (frozen >= 0)
) ENGINE=InnoDB;
```

**流水表（账务明细）：**
```sql
CREATE TABLE account_journal_0001 (  -- 按 user_id 分表
    id          BIGINT PRIMARY KEY,
    trade_no    VARCHAR(64) NOT NULL,
    user_id     BIGINT NOT NULL,
    direction   TINYINT NOT NULL,      -- 1收入 -1支出
    amount      DECIMAL(20,2) NOT NULL,
    balance_before DECIMAL(20,2) NOT NULL,
    balance_after  DECIMAL(20,2) NOT NULL,
    biz_type    TINYINT NOT NULL,      -- 1支付 2退款 3转账 4充值
    memo        VARCHAR(256),
    created_at  DATETIME NOT NULL,
    UNIQUE KEY uk_trade_no (trade_no),   -- 幂等防重
    KEY idx_user_created (user_id, created_at)
) ENGINE=InnoDB;
```

**幂等记录表：**
```sql
CREATE TABLE idempotency_record (
    trade_no    VARCHAR(64) PRIMARY KEY,
    biz_status  TINYINT NOT NULL,      -- 0处理中 1成功 2失败
    response    TEXT,                   -- JSON序列化的响应（复用返回）
    created_at  DATETIME NOT NULL,
    expired_at  DATETIME NOT NULL,
    KEY idx_expired (expired_at)        -- 定时清理用
) ENGINE=InnoDB;
```

**对账差错工单表：**
```sql
CREATE TABLE reconcile_diff (
    id              BIGINT PRIMARY KEY,
    reconcile_date  DATE NOT NULL,
    trade_no        VARCHAR(64),
    diff_type       TINYINT NOT NULL,  -- 1长款 2短款 3金额差错 4未达账
    alipay_amount   DECIMAL(20,2),
    bank_amount     DECIMAL(20,2),
    bank_code       VARCHAR(20),       -- 银行编码
    status          TINYINT NOT NULL,  -- 0待处理 1处理中 2已处理
    handler         VARCHAR(64),       -- 处理人
    resolved_at     DATETIME,
    KEY idx_date_status (reconcile_date, status)
) ENGINE=InnoDB;
```

---

## 踩过的坑 / 生产经验

### 坑一：TCC Cancel 超时——资金被"永久冻结"

**事故经过：**  
TCC Try 阶段冻结了买家余额，在执行 Confirm 时，由于 GC Stop-the-World 暂停（超过 TCC 超时阈值），协调者认为事务超时，触发 Cancel。但 Cancel 请求又恰好遇到账务服务滚动重启（1分钟内），Cancel 执行失败。结果：买家余额被冻结，但订单未完成。用户的钱"消失了"。

**解决方案：**
1. TCC 协调者实现重试机制：Cancel 失败后，间隔 [1s, 5s, 30s, 5min, 30min, 2h] 指数退避重试，最多重试 24 小时
2. 超过 24 小时仍失败，转入人工处理工单，运营手动解冻
3. 监控面板实时展示"冻结超过 1 小时"的资金，自动告警

### 坑二：对账发现渠道长款（`CHANNEL_ONLY`）——银行已扣款但内部未更新

**事故经过：**  
某日对账发现约 1200 笔银行已扣款但内部账务未更新。根因：银行回调使用 HTTP 短连接，回调接收服务在 23:58 做了一次滚动重启，窗口期内约 1200 个回调请求连接被 RST，回调未被处理。

**解决方案：**
1. 支付结果不只依赖银行回调，增加**主动查询机制**：下单后 30s 未收到回调，主动调用银行查询接口轮询（最多查 10 次，间隔逐步拉长）
2. 回调服务重启时，网关先摘除节点并优雅下线（`worker_shutdown_timeout 30s`），等存量连接处理完再停机
3. 对账触发补偿：核验银行终态与内部交易单后，对仍有效的订单执行幂等补记入账，对已失效/关闭订单发起原路退款

### 坑三：分库分表后跨分片查询性能灾难

**事故经过：**  
运营需求：查询某商户昨天所有订单（按 merchant_id 查询）。但分表是按 user_id 分的，按 merchant_id 查需要扫描全部 1024 张表，单次查询耗时 30s+，把 DB 打垮。

**解决方案：**
- 建立"商户维度索引表"：`merchant_trade_index`，存储 `(merchant_id, trade_no, user_id, created_at)` 的映射
- 商户维度查询先查索引表（单表），得到 trade_no 列表后按 user_id 分组路由查各分表
- ES 作为查询加速层：将交易记录同步写入 Elasticsearch，支持按 merchant_id、时间范围、金额等多维度查询（最终一致，延迟 < 1s）

### 坑四：重试导致重复扣款——幂等设计漏洞

**事故经过：**  
极端场景：第一次请求在数据库写入成功但返回 TCP ACK 之前，网络断了。客户端未收到成功响应，重试第二次。此时 Redis 幂等 key 已过期（TTL 用了较短的 1 小时），数据库 trade_no 唯一索引触发重复插入报错，系统将其当作"新请求失败"而非"重复请求"，导致用户付款两次。

**解决方案：**
- Redis TTL 从 1 小时调整为 **7天**（覆盖用户正常退款周期）
- 数据库唯一索引约束失败时，捕获 `DuplicateKeyException`，查询已有记录并返回，而不是向上抛异常
- 增加客户端 trade_no 与 IP/设备指纹绑定，异常来源的相同 trade_no 触发安全审计

---

## 扩展考点

### 追问方向

1. **如何处理汇率转换（跨境支付）？**  
   答：汇率快照写入交易记录（避免事后补偿时汇率变化）；汇率来源多个第三方取中位数；汇率更新频率 5 分钟，大波动时降到 1 分钟。

2. **如何防范资金被盗刷（安全问题）？**  
   答：实时风控规则引擎（同一设备 1 分钟内 > 5 笔，触发人脸识别）；ML 模型异步判断（异常则发短信确认）；大额转账 T+1 到账（给用户反应时间）。

3. **如何做灰度发布（账务系统最怕升级）？**  
   答：按 user_id 末位数灰度（先放 1% 用户到新版本）；双写模式（新旧版本同时写，对比结果）；Feature Flag 控制，发现问题 10 秒内回滚。

### 边界 Case

- **余额为 0.01 元，扣款 0.01 元：** 浮点数精度问题，金额字段必须用 `DECIMAL(20,2)` 或整数（单位：分）
- **同一用户两笔同时支付（并发）：** 账户表乐观锁（version 字段），CAS 更新，失败重试
- **支付成功但商户系统宕机收不到回调：** 回调重试 25 次（间隔从 15s 逐步增到 1 天），商户可主动查询结果

### 演进路径

```
Phase 1：单机 MySQL + 本地事务
    ↓ 万笔/天
Phase 2：引入 Redis 幂等 + 流水记录
    ↓ 百万笔/天
Phase 3：分库分表（按 user_id）+ 路由索引
    ↓ 千万笔/天
Phase 4：TCC 分布式事务 + 双写账务保障
    ↓ 亿笔/天
Phase 5：T+1 自动对账 + 差错处理工单系统
    ↓ 百亿笔/天（支付宝现状）
Phase 6：异地多活 + 单元化 + 实时对账（秒级）
```

### 监控与告警指标

| 指标 | 类型 | 告警阈值 | 说明 |
|------|------|---------|------|
| `payment_success_rate` | Counter | < 99.9% 触发告警 | 支付成功率，低于阈值立即排查 TCC 状态 |
| `tcc_confirm_latency_ms` | Histogram | P99 > 1000ms 触发告警 | TCC Confirm 阶段耗时，超时影响资金到账 |
| `bank_api_circuit_breaker_open` | Gauge | 开路触发告警 | 熔断器状态，开路说明银行接口不可用 |
| `reconciliation_diff_count` | Gauge | > 0 立即告警 | 对账差异笔数，任何差异都需人工介入 |
| `idempotency_duplicate_rate` | Counter | > 0.1% 触发告警 | 重复请求比例，高于阈值说明上游重试过于激进 |
| `frozen_amount_unreleased_count` | Gauge | > 1000笔 触发告警 | TCC Try 后 Confirm/Cancel 超时未执行的冻结金额笔数 |

### Redis 不可用时的降级方案

支付系统的幂等 Redis 挂掉时，**不能简单降级为「允许通过」**（会导致资金重复扣款）：

- **主从切换期间（10-30s）**：新请求排队等待，超过 30s 返回「支付处理中」，让用户查询订单状态
- **Redis 完全不可用**：降级为数据库幂等（在 DB 层用 `trade_no` 唯一索引防重复插入），性能下降约 10x，但资金安全
- **双写保障**：幂等 key 同时写 Redis 和 DB，Redis 仅作加速层；Redis miss 时降级查 DB

核心原则：**宁可拒绝服务，不可重复扣款**。

---

## 面试评分维度

| 维度 | 基础分（60分） | 加分项（80+分） | 满分项（100分） |
|------|----------------|-----------------|-----------------|
| **一致性设计** | 知道分布式事务问题存在 | 说出 TCC 三阶段，对比 2PC/SAGA | 完整讲清 TCC 空回滚、幂等、防悬挂三个坑 |
| **幂等设计** | 知道要做幂等，用唯一 ID | 说出 Redis + DB 双重幂等 | 讲出重试场景下 DuplicateKeyException 的正确处理 |
| **对账系统** | 知道对账是必要的 | 说出 T+1 对账流程，三种差错类型 | 给出长款/短款的具体处理 SLA 和补偿流程 |
| **分库分表** | 知道按 user_id 分表 | 说出路由索引表解决 trade_no 查询 | 设计跨维度查询方案（ES + 商户索引表） |
| **资金安全** | 知道要备份 | 说出双写保障（主备同步写） | 讲清双写 vs 主从复制的本质区别，失败处理策略 |
| **生产经验** | 能回答追问 | 提到 TCC Cancel 超时导致资金冻结 | 详细讲银行回调丢失的根因分析 + 主动查询补偿方案 |
