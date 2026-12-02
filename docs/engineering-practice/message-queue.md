---
title: 消息队列
---

# 消息队列

<span class="dig-tag dig-tag--category">工程实践</span> <span class="dig-tag dig-tag--medium">⭐⭐ 中级</span> <span class="dig-tag dig-tag--hot">🔥 高频</span>

::: tip 💡 核心要点
本页聚焦**工程落地与线上排障**：生产端/消费端可靠配置、正确的手动提交 Offset 姿势、DB 事务幂等消费、积压应急处置、死信队列（DLQ）以及 Kafka 事务与 Rebalance 排障。消息模型、底层架构原理（ISR/HW/零拷贝）与主流中间件选型长表（Kafka / RabbitMQ / RocketMQ / Pulsar）见 [系统设计 · 消息队列](../system-design/message-queue)。
:::

---

## 核心概念

- **架构选型与原理前置**：点对点 vs 发布/订阅、Kafka/RabbitMQ/RocketMQ/Pulsar 对比、Partition/ISR/HW 与零拷贝原理见 [系统设计 · 消息队列](../system-design/message-queue)。
- **工程落地核心闭环**：生产中几乎所有 MQ 线上事故都集中在四个点——**Offset 错误提交导致丢消息、非原子去重导致误跳或重放、毒消息卡死分区、消费慢引发 Rebalance 与积压**。下文按这四条主线展开实战配置。

---

## 典型场景与最佳实践

### 1. 可靠生产与手动提交 Offset（避开逐条无参 commitSync 大坑）

消息从生产到消费经历三个环节，每个环节都可能丢失：

| 环节 | 风险 | 解决方案 |
|------|------|----------|
| **生产者 → Broker** | 网络抖动，消息未到达 | `acks=all` + `enable.idempotence=true` + 合理重试 |
| **Broker 存储** | 宕机导致未同步消息丢失 | `replication.factor >= 3`、`min.insync.replicas >= 2`、`unclean.leader.election.enable=false` |
| **Broker → 消费者** | 消费失败但 Offset 已提交 | 关闭自动提交（`enable.auto.commit=false`），**处理成功后再手动提交 Offset** |

> **严重 Bug 警示（切勿在 `poll().forEach` 内调用无参 `commitSync()`）**：
> 无参 `consumer.commitSync()` 提交的是**整批 `poll()` 返回的最高 offset**，而不是当前循环处理到的那一条！如果在处理第 1 条记录后就调用无参 `commitSync()`，后续第 2~100 条尚未处理时进程崩溃，重启后会直接从第 101 条开始，**导致第 2~100 条消息永久丢失**。

```java
// 生产者：acks=all + 幂等生产者
props.put("acks", "all");
props.put("enable.idempotence", "true");
props.put("retries", Integer.MAX_VALUE);

// 消费者：关闭自动提交
props.put("enable.auto.commit", "false");

// ✅ 正确方式 1：整批全部处理成功后，再统一提交一次
ConsumerRecords<String, String> records = consumer.poll(Duration.ofMillis(100));
for (ConsumerRecord<String, String> record : records) {
    process(record);
}
consumer.commitSync();

// ✅ 正确方式 2：需要更细粒度提交时，显式按分区提交「当前已处理 offset + 1」
for (TopicPartition tp : records.partitions()) {
    List<ConsumerRecord<String, String>> partRecords = records.records(tp);
    for (ConsumerRecord<String, String> record : partRecords) {
        process(record);
        long nextOffset = record.offset() + 1;
        consumer.commitSync(Collections.singletonMap(tp, new OffsetAndMetadata(nextOffset)));
    }
}
```

**生产常用折中**：循环内用 `consumer.commitAsync()`（吞吐更高），并在业务代码里维护 `Map<TopicPartition, OffsetAndMetadata> processedOffsets` 记录**实际已处理完成的最新位置**；在正常关闭或 `ConsumerRebalanceListener.onPartitionsRevoked` 回调中调用 `consumer.commitSync(processedOffsets)` 精准提交，**切忌在异常 `finally` 中调用无参 `commitSync()`**（无参提交会提交当前 `poll()` 整批拉取到的最新位置，从而跳过本批尚未处理的消息）。

---

### 2. 幂等消费（DB 事务原子去重 vs Redis `SET NX` 陷阱）

由于重试与 Rebalance，消息必然存在重复投递（At-Least-Once），消费端必须做幂等处理：

| 方案 | 实现方式 | 适用场景 |
|------|----------|----------|
| **DB 唯一约束 + 业务同事务（首选）** | 消费去重表 `(consumer_group, event_id)` 唯一键插入与业务 SQL 放同一事务 | 订单、支付、库存等核心写操作 |
| **业务状态机 CAS** | `UPDATE orders SET status='PAID' WHERE id=? AND status='UNPAID'` | 有明确单向状态流转的业务 |
| **Redis `SET NX`（仅限弱幂等）** | 仅用于非关键通知/缓存防抖，**不能单独保护 DB 写业务** | 允许偶发漏执行的非核心场景 |

> **为什么不能用“先 Redis `SET NX` 再执行业务”保护关键写操作？**
> `SET key 1 NX EX 86400` 与后续数据库业务操作不在同一事务里：如果 `SET NX` 成功而 `do_business_logic()` 抛异常或进程崩溃，消息重投时看到 Redis 键已存在就会**直接跳过**，造成业务永久丢失；若改成先做业务再写 Redis，崩溃后重投又会**重复执行**。

```java
// ✅ 关键业务正确做法：去重记录与业务修改在同一 DB 事务内原子提交
@Transactional(rollbackFor = Exception.class)
public void consume(OrderEvent event) {
    // INSERT INTO consumed_event(consumer_group, event_id) VALUES (?, ?) ON CONFLICT DO NOTHING
    int inserted = consumedEventRepo.insertIgnore("order-group", event.getEventId());
    if (inserted == 0) {
        return; // 已提交处理过，幂等跳过
    }
    orderService.applyOrderChange(event); // 异常时整个事务（含去重记录）一起回滚，允许重试
}
```

---

### 3. 死信队列（DLQ）与毒消息治理

**消费失败必须设重试上限并转入死信队列**，否则一条格式错误或触发持久异常的“毒消息”会在分区头部无限重试，拖垮整条分区消费进度。

```text
正常 Topic (orders)
  ──可重试异常(≤3次，指数退避)──► 重试 Topic (orders-retry)
  ──超过上限 / 不可重试业务异常──► 死信 Topic (orders-dlq) ──► 告警 + 人工排查重放
```

```java
@KafkaListener(topics = "orders")
public void consume(ConsumerRecord<String, String> record) {
    int retryCount = parseRetryCount(record);
    try {
        processOrder(record.value());
    } catch (RetryableException e) {
        if (retryCount < 3) {
            sendToRetryTopic(record, retryCount + 1); // 指数退避，如 5s / 30s / 2min
        } else {
            sendToDeadLetterQueue(record, e);
            alertOps(record, e);
        }
    } catch (NonRetryableException e) {
        // 反序列化失败、参数非法等永久错误，直接进 DLQ，不浪费重试
        sendToDeadLetterQueue(record, e);
        alertOps(record, e);
    }
}
```

---

### 4. 消息积压处理与线上排障

消息积压通常表现为 `consumer_lag` 持续攀升（消费速率 < 生产速率），应急处置步骤：

1. **先定位根因**：看消费线程是否被慢 SQL / 外部 RPC 超时卡住、是否频繁触发 Rebalance（检查 `max.poll.interval.ms` 与 `max.poll.records`），或出现毒消息无限重试。
2. **紧急扩容**：增加消费者实例（上限不超过 Topic 的 Partition 数，多余实例会空闲）。
3. **临时 Topic 扩容分流**：若当前 Partition 数太少且业务不要求严格全局顺序，可将积压消息快速转发到高分区数的临时 Topic，启动多倍消费者并发消费消化，消化完毕后再切回。
4. **消费端批量化与降级**：将逐条 DB 写入改为批量写入（batch insert/update）；非核心链路（如统计、非关键通知）按预案临时降级或抽样，优先保核心交易链路。

---

### 5. Exactly-Once 语义 — Kafka 事务配置要点（必背追问）

**面试 Top 追问**："Kafka 怎么实现 Exactly-Once？"——这是高级岗位**必考**，能讲清楚 PID + Epoch + Transaction Coordinator 三件套，立刻区分初中高级。

#### 三种语义对比

| 语义 | 含义 | 实现方式 |
|------|------|---------|
| **At-Most-Once** | 最多一次（可能丢）| 自动提交 + acks=0 |
| **At-Least-Once** | 至少一次（可能重复）| acks=all + 手动提交（默认推荐+幂等消费）|
| **Exactly-Once** | 恰好一次 | **幂等生产者 + 事务**（Kafka 0.11+）|

#### 1. 幂等生产者（Idempotent Producer）— 解决生产端重发重复

```properties
enable.idempotence=true     # 开启幂等（必须 acks=all）
acks=all
retries=Integer.MAX_VALUE
max.in.flight.requests.per.connection<=5
```

**底层原理**：
- 每个 Producer 分配唯一 **PID（Producer ID）**
- 每条消息带 **序号 SequenceNumber**（单调递增）
- Broker 端按 `<PID, Partition>` 维度维护 `lastSeqNumber`
- 如果新消息序号 = lastSeq + 1 → 接受
- 如果新消息序号 ≤ lastSeq → **丢弃**（重复）
- 如果新消息序号 > lastSeq + 1 → 报 `OutOfOrderSequenceException`

::: tip 💡 幂等生产者的局限

> 幂等只保证**单 Producer + 单 Partition + 单 Session** 内不重复。跨 Partition 或 Producer 重启后 PID 变化 → 失效。要跨 Partition 不重复必须用**事务**。

:::

#### 2. 事务消息（Transactional Producer）— 跨 Partition 原子性

```java
Properties props = new Properties();
props.put("transactional.id", "order-tx-1");   // ★ 必须设置
props.put("enable.idempotence", "true");

KafkaProducer<String,String> producer = new KafkaProducer<>(props);
producer.initTransactions();

try {
    producer.beginTransaction();
    producer.send(new ProducerRecord<>("orders", "order-1"));
    producer.send(new ProducerRecord<>("inventory", "deduct-1"));   // 跨 Partition / Topic
    producer.commitTransaction();    // ✅ 全部成功
} catch (Exception e) {
    producer.abortTransaction();     // ❌ 全部回滚
}
```

**底层组件**：

| 组件 | 作用 |
|------|------|
| **Transaction Coordinator** | 每个 Broker 一个，管理事务状态 |
| **`__transaction_state` Topic** | 持久化事务状态（类似事务日志）|
| **PID + Producer Epoch** | Epoch 防止"僵尸 Producer"（被网络隔离后苏醒继续提交）|
| **Control Message** | COMMIT / ABORT 标记消息，写入每个涉及的 Partition |

**Epoch 防僵尸机制（类似 Fencing Token）**：

```
T1: Producer-A 拿到 PID=100, Epoch=0，开始事务
T2: Producer-A GC 假死 30 秒
T3: 同 transactional.id 重启 → Coordinator 给 Epoch=1，A 的 Epoch=0 失效
T4: A 苏醒提交 → Broker 报 InvalidProducerEpochException 拒绝
```

#### 3. 消费端配置（Read Committed）

```properties
# 消费者必须设置：只读已提交的事务消息
isolation.level=read_committed
```

不设置默认是 `read_uncommitted`，会读到**未提交甚至已回滚**的事务消息。

#### 4. 端到端 Exactly-Once（Consume-Process-Produce）

**最经典场景**：从 Topic A 消费 → 处理 → 写入 Topic B + 提交 Offset，三件事必须原子：

```java
producer.beginTransaction();
producer.send(transformedRecord);     // 写 Topic B
// ★ 在事务中提交消费 Offset
producer.sendOffsetsToTransaction(
    Map.of(new TopicPartition("A", 0), new OffsetAndMetadata(offset)),
    "consumer-group-1"
);
producer.commitTransaction();
```

**关键 API**：`sendOffsetsToTransaction` 把消费 Offset 写入事务，确保"消费 + 处理 + 生产"三位一体。

::: warning ⚠️ Exactly-Once 性能代价

> 事务消息**吞吐下降 20-30%**（多了 Coordinator 通信和 Control Message）。生产实践：**普通业务用幂等生产者 + 消费端幂等**（At-Least-Once + 业务去重）就够；只有金融/计费这种**绝对不能重复**的场景才上事务。

:::

#### 5. RocketMQ 事务消息 vs Kafka 事务

| 维度 | Kafka 事务 | RocketMQ 事务消息 |
|------|----------|----------------|
| **解决问题** | 多 Partition / Topic 原子写 + 消费 Offset 原子提交 | **本地事务 + 发送消息**原子（分布式事务）|
| **实现方式** | Transaction Coordinator + Control Message | **二阶段消息**：先发半消息 → 执行本地事务 → 提交 / 回滚 |
| **典型场景** | 流处理 ETL（Kafka Streams）| 业务系统：扣款 + 发消息通知 |
| **回查机制** | 无 | ✅ 有事务状态回查（防 Producer crash）|

**RocketMQ 事务消息时序**：

```
1. Producer 发送 half message → Broker（消费者不可见）
2. Producer 执行本地事务（扣款）
3. Producer 根据本地事务结果 commit/rollback 给 Broker
4. 若 3 超时未收到 → Broker 主动回查 Producer 本地事务状态
5. commit → 消息对消费者可见；rollback → 删除半消息
```

### 黄金答题模板（必背）

> **面试官：Kafka 怎么实现 Exactly-Once？**
>
> **答**：分两层：① **幂等生产者**（`enable.idempotence=true`）—— PID + SequenceNumber 防单 Producer 单 Partition 重发；② **事务消息**（`transactional.id`）—— Transaction Coordinator + Control Message + Producer Epoch（防僵尸），实现跨 Partition / Topic 原子写，配合 `sendOffsetsToTransaction` 把消费 Offset 原子提交。消费端必须设 `isolation.level=read_committed`。代价是吞吐降 20-30%，所以**普通业务用 At-Least-Once + 消费端幂等就够**，金融场景再上事务。RocketMQ 走的是另一条路——**二阶段消息 + 状态回查**，解决"本地事务 + 发消息"的分布式事务问题。

---

## 面试常问 & 怎么答

**如何保证消息不丢失？**

> 从三个环节分别保证：①生产者使用 `acks=all` + 重试；②Broker 开启持久化 + 多副本 ISR 同步；③消费者关闭自动提交，业务处理成功后手动提交 Offset。

---

**如何保证消息顺序？**

> Kafka 仅保证单个 Partition 内有序。实现全局/局部有序的方式：将需要顺序消费的消息（如同一订单的所有事件）路由到同一 Partition——通过相同的 Key（`producer.send(topic, key, value)`），Kafka 会将相同 Key 的消息分配到同一 Partition。

---

**Kafka 为什么吞吐量高？**

> 四个关键设计：
> 1. **顺序写磁盘**：消息追加写入，磁盘顺序 I/O 速度接近内存。
> 2. **零拷贝（sendfile）**：数据从磁盘直接通过 DMA 传输到网卡，跳过用户态拷贝。
> 3. **分区并行**：多 Partition 支持多消费者并行消费，横向扩展。
> 4. **批量发送 + 压缩**：消息批量打包，并使用 Snappy/LZ4/GZIP 压缩，减少网络 I/O。

---

**消费者重平衡（Rebalance）是什么？**

> 当 Consumer Group 内成员发生变化（新增/下线消费者）或 Topic 的 Partition 数变化时，Kafka 会触发重平衡，重新将 Partition 分配给各消费者。重平衡期间所有消费者暂停消费，可能造成短暂延迟。减少重平衡影响的方法：合理设置 `session.timeout.ms` 和 `max.poll.interval.ms`，避免消费者因处理时间过长被误判为下线。

---

## 常见陷阱

| 陷阱 | 后果 | 解决方案 |
|------|------|----------|
| 使用自动提交 Offset 或循环内逐条无参 `commitSync()` | 消费失败或中途崩溃时整批 Offset 已提前提交，消息永久丢失 | 关闭自动提交；整批处理完再 `commitSync()`，或显式按分区提交已处理 `offset + 1` |
| 消费者单条处理耗时过长 | 超过 `max.poll.interval.ms` 触发重平衡，反复消费同一批消息 | 调大 `max.poll.interval.ms` 或缩小 `max.poll.records`，将耗时操作异步化 |
| 未做幂等或用非原子 Redis `SET NX` 保护核心写 | 重复写入数据，或标记写入后业务崩溃导致重投被误跳过 | 核心业务在 DB 事务内用唯一键或状态机 CAS 做幂等 |
| 毒消息无限抛异常重试 | 单条无法解析/持续失败的消息卡死整条分区，触发持续积压 | 区分可重试/不可重试异常，限次重试后转入 DLQ 并告警 |

---

## 看到什么就先想到这类

- **"异步/解耦/削峰"** → 消息队列
- **"事件驱动/广播通知"** → 发布订阅
- **"消息不丢失"** → 三环节保证（生产者确认 + Broker 持久化 + 手动提交 Offset）
- **"消息顺序"** → 同 Key 同 Partition
- **"重复消费"** → 幂等性设计（唯一键/SETNX/状态机）
- **"高吞吐日志/流处理"** → Kafka
