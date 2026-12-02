---
title: MySQL 日志机制
---

# MySQL 日志机制

## 概念

MySQL 的日志系统是保证数据库**持久性、一致性和高可用**的核心机制。理解三种关键日志——redo log、undo log、binlog——以及它们之间的协作关系，是 MySQL 面试的必考点。

| 日志 | 所属层 | 类型 | 核心作用 |
|------|--------|------|----------|
| redo log | InnoDB 引擎层 | 物理日志 | 崩溃恢复，保证持久性（Durability） |
| undo log | InnoDB 引擎层 | 逻辑日志 | 事务回滚，支持 MVCC |
| binlog | Server 层 | 逻辑日志 | 主从复制，数据归档与恢复 |

---

## 核心原理

### 1. redo log（重做日志）

#### WAL（Write-Ahead Logging）机制

InnoDB 使用 WAL 策略：**在数据页真正写入磁盘之前，先将修改记录写入日志**。这样即使系统崩溃，也可以通过重放 redo log 恢复数据，避免了每次修改都直接刷盘带来的随机 I/O 开销。

> 类比：收银员先在草稿纸上记账，再整理到账本。即使整理到一半停电，草稿纸还在，数据不会丢。

#### 物理日志，记录页的修改

redo log 是**物理日志**，记录的是"对某个数据页的某个偏移量做了什么修改"，例如：

```
对表空间 5，页号 3，偏移量 100，写入值 'abc'
```

与 binlog 的逻辑日志不同，redo log 记录的是底层物理变化，重放速度更快。

#### 循环写结构

redo log 以固定总容量循环写入。在 **MySQL 8.0.30+ / 8.4** 中，redo log 改为存放在数据目录的 `#innodb_redo` 子目录中，由一组动态管理的重做日志文件（如 `#ib_redo*`）组成，并通过 `innodb_redo_log_capacity` 统一控制总容量；在 **MySQL 8.0.30 之前**，默认采用固定文件组（如 `ib_logfile0`、`ib_logfile1`）。

```
           已写入待刷脏（已占用区）
        ┌────────────────────────┐
+-------v------------------------v------+
|       |////////////////////////|      |
+-------+------------------------+------+
        ^                        ^
     checkpoint               write pos
  ◄──── 可写区（剩余空闲空间，循环绕回）────►
```

- **write pos**：当前 redo log 写入推进的位置。
- **checkpoint**：已推进的检查点位置，代表此位置之前的修改对应的数据页已刷回磁盘，日志空间可以被覆盖复用。
- **checkpoint 到 write pos 之间**是已写入但对应脏页尚未完全刷盘的**已占用区域**；**write pos 顺时针绕回至 checkpoint 之间**的剩余空间才是**可写区域**。
- 若 write pos 追上 checkpoint，说明可写空间耗尽，必须先推进 checkpoint（触发脏页刷盘）才能继续写入。

#### 崩溃恢复原理

MySQL 异常重启后，InnoDB 的崩溃恢复并非“只重放已提交事务”，而是分阶段协同恢复：
1. **前滚（Redo）**：从最近一次 checkpoint 开始扫描并重放 redo log，将未落盘的数据页（包括 undo 页本身）恢复到崩溃前的物理状态。
2. **回滚与 2PC 裁决（Undo + Binlog）**：对未进入提交阶段的活跃事务，利用恢复后的 undo log 执行回滚；对处于 `prepare` 状态的内部两阶段提交事务，则核对 binlog 中是否存在对应的完整 XID——存在则补做提交，不存在则通过 undo log 回滚。

> 只有在 `innodb_flush_log_at_trx_commit=1`、`sync_binlog=1`（俗称“双 1”）且底层存储/文件系统真实执行刷盘的前提下，已提交事务才能保证崩溃不丢失且 redo log 与 binlog 保持一致。

#### innodb_flush_log_at_trx_commit

控制 redo log 的刷盘时机，是性能与可靠性的权衡：

| 值 | 行为 | 风险 |
|----|------|------|
| 0 | 每秒写一次 log buffer → OS cache → 磁盘 | 崩溃最多丢 1 秒数据 |
| 1（默认） | 每次事务提交都刷到磁盘 | 最安全，性能略低 |
| 2 | 每次事务提交写到 OS cache，每秒刷盘 | OS 崩溃可能丢数据 |

**生产环境推荐设置为 1**，以保证事务的持久性。

#### 组提交（Group Commit）：高并发写性能的关键

**组提交是 MySQL 5.6+ 突破写性能瓶颈的关键技术**。如果每个事务都独立 fsync，**高并发下磁盘 IO 是绝对瓶颈**——10k TPS 就需要 10k 次 fsync。

##### BLGC（Binary Log Group Commit）三阶段

```
传统 (每事务都 fsync):
  T1: prepare → write redo → fsync redo → write binlog → fsync binlog → commit redo
  T2: prepare → write redo → fsync redo → write binlog → fsync binlog → commit redo
  → 高并发下 fsync 排队，TPS 上不去

组提交 (Group Commit):
  ┌─── Flush 阶段 ───┐   把多个事务的 binlog 一起写到内核缓存
  ┌─── Sync 阶段 ────┐   一次 fsync 把多个事务的 binlog 一起刷盘
  ┌── Commit 阶段 ──┐   一次性 commit 所有事务
  → 将多笔并发事务合并为一次 fsync，显著缓解高并发写场景下的磁盘刷盘瓶颈（实际增益取决于并发度与存储 fsync 延迟）
```

#### 双写缓冲（Double Write Buffer）

**MySQL 解决"部分写失效"（partial page write）问题的核心机制**。

**问题**：MySQL 页 16KB，OS 页 4KB。一次刷脏页 = 4 次 OS 写。如果中间崩溃 → **页损坏**（部分新、部分旧）→ redo log 也救不回来（redo 假设页是完整的）。

```
解法 — Double Write Buffer:
  1. 脏页先复制到内存的 Double Write Buffer (2MB)
  2. Double Write Buffer 顺序写入磁盘的 Double Write 区域（共享表空间）
  3. 再把脏页写入数据文件的实际位置
  4. 崩溃恢复时:
     ├─ 数据文件页损坏 → 从 Double Write 区域恢复
     └─ 再用 redo log 前滚到最新状态
```

::: warning ⚠️ Double Write 是必开的，不要关闭！

> 网上有"关闭 doublewrite 提升 5% 性能"的说法，**生产环境严禁关闭**——丢一次数据的代价 >> 5% 性能。配置：`innodb_doublewrite=ON`（默认）。

:::

#### binlog 三种格式深度

| 格式 | 记录内容 | 大小 | 主从一致性 | 适用 |
|------|---------|------|---------|------|
| **STATEMENT** | 原始 SQL 语句 | 小 | **可能不一致**（`UUID()`、`SYSDATE()`、无 `ORDER BY` 的 `UPDATE ... LIMIT` 等非确定性操作）| 已不推荐 |
| **ROW**（默认 5.7+）| **每行**修改前后的镜像 | 大（UPDATE 1000 行写 1000 条）| **行级回放确定性强** | **生产首选** |
| **MIXED** | 自动选择：默认 STATEMENT，遇到不确定函数切换 ROW | 中 | 比 STATEMENT 好 | 兼容旧版 |

#### 为什么 ROW 比 STATEMENT 强

::: tip 💡 经典坑：STATEMENT 主从不一致

注意：`NOW()` 在 STATEMENT 格式下通常**不会**直接导致不一致，因为 MySQL 会在 binlog 事件前写入 `SET TIMESTAMP=...` 来固定语句执行时间。真正容易导致主从数据漂移的是**非确定性函数或依赖物理扫描顺序的语句**，例如 `UUID()`、`SYSDATE()`，或没有 `ORDER BY` 的 `UPDATE ... LIMIT`：

```sql
-- 主库（STATEMENT 格式）
INSERT INTO orders (id, token) VALUES (NULL, UUID());
-- 或者：
UPDATE orders SET status = 1 WHERE status = 0 LIMIT 10;

-- STATEMENT binlog 记录原始 SQL：
-- 从库回放 UUID() 会生成完全不同的字符串；
-- 没有 ORDER BY 的 LIMIT 在主从物理存储或索引扫描顺序不同时，可能更新到不同的 10 行！
-- ROW binlog 记录具体受影响行的主键与列镜像：
-- 从库按行精确重放，主从结果一致
```

:::

#### ROW 格式的体积爆炸问题

ROW 格式下，**`UPDATE orders SET status=1 WHERE shop_id=999`** 如果影响 100 万行，binlog 会写入 100 万条行变更记录 → **binlog 文件爆炸 / 主从延迟**。

**缓解**：
- 大批量操作**手动分批**（每批 1000 行）
- 配置 `binlog_row_image=MINIMAL`（只记录定位行所需的列 + 实际变更列，宽表场景可显著降低日志体积）
- 大表更新走专门的归档/数据库任务，不走主从

---

### 2. undo log（回滚日志）

#### 逻辑日志，记录反操作

undo log 是**逻辑日志**，记录的是与实际操作相反的 SQL，例如：

- INSERT 对应 DELETE
- DELETE 对应 INSERT
- UPDATE 对应反向 UPDATE（记录旧值）

#### 事务回滚支持

当事务需要回滚时，InnoDB 读取 undo log，按逆序执行"反操作"，将数据恢复到事务开始前的状态。

#### MVCC 版本链支持

undo log 是实现 **MVCC（多版本并发控制）** 的基础。每行数据有两个隐藏字段：

- `trx_id`：最近一次修改该行的事务 ID
- `roll_pointer`：指向 undo log 中上一个版本的指针

多个版本通过 roll_pointer 连成**版本链**：

```
当前行 (trx_id=100)
    |
    v (roll_pointer)
历史版本 (trx_id=80)
    |
    v
历史版本 (trx_id=60)
    |
    v
  ...
```

读操作通过 **ReadView** 判断哪个版本对当前事务可见，从而实现非阻塞的一致性读。

#### purge 线程清理

当一个 undo log 版本不再被任何活跃事务引用时，后台 **purge 线程**会异步将其清理，释放存储空间。长事务会阻止 purge 推进，导致 undo log 膨胀，这是要避免长事务的重要原因之一。

---

### 3. binlog（归档日志）

#### Server 层日志 vs InnoDB 层日志

binlog 属于 **MySQL Server 层**，与存储引擎无关，所有引擎（InnoDB、MyISAM 等）的写操作都会产生 binlog。而 redo log 和 undo log 是 InnoDB 专有的。

#### 三种格式

| 格式 | 记录内容 | 优点 | 缺点 |
|------|----------|------|------|
| Statement | 原始 SQL 语句 | 日志量小 | 含非确定性操作（如 `UUID()`、`SYSDATE()`、无 `ORDER BY` 的 `LIMIT`）可能导致主从不一致 |
| Row | 每行数据的前后变化 | 精确，行级回放确定性强 | 日志量大 |
| Mixed | 自动选择 Statement/Row | 折中 | 复杂度较高 |

**MySQL 5.7.7+ 默认使用 Row 格式**，主从复制更可靠。

#### 主从复制原理

```
主库 (Master)                     从库 (Slave)
+----------------+                +------------------+
|  写操作        |                |                  |
|  → binlog      | -- binlog --> | relay log        |
|                |   dump 线程   |  → SQL 线程回放  |
+----------------+                +------------------+
```

1. 主库将写操作记录到 binlog。
2. 从库的 **I/O 线程**连接主库，请求 binlog（通过 binlog dump 命令）。
3. 主库将 binlog 发送给从库，从库写入 **relay log（中继日志）**。
4. 从库的 **SQL 线程**读取 relay log，逐条回放，完成数据同步。

#### 三种主从复制模式

| 模式 | 主库何时返回成功 | 数据安全性与边界 | 性能 | 适用 |
|------|---------------|---------|------|------|
| **异步复制**（默认）| 主库 commit 立刻返回，不等从库 | 主库宕机可能丢失未同步事务 | 最快 | 通用 |
| **半同步复制**（5.5+ `rpl_semi_sync`）| 主库等**至少 1 个从库**收到并写入 relay log（并刷盘，取决于从库配置）后返回 | **降低丢数概率，但并非强一致或绝对不丢**：超时后会退化为异步复制，且依赖 `AFTER_SYNC` / `AFTER_COMMIT` 配置 | 中 | 多数要求低 RPO 的生产场景 |
| **组复制 / MGR**（5.7+ Group Replication）| 多数派节点基于 Paxos（XCom）达成共识 | 强一致（满足多数派容错前提下） | 较慢 | 金融、高一致场景 |

::: warning ⚠️ 半同步复制的两个关键边界

> 1. **超时退化**：半同步配置了 `rpl_semi_sync_master_timeout`（例如 1000ms），若从库网络抖动或全部不可达导致等待超时，主库会**退化为异步复制**，此时主库宕机仍会丢失数据，因此“ROW + 半同步”并不等价于分布式强一致或“几乎不丢”。
> 2. **`AFTER_SYNC` vs `AFTER_COMMIT`**：
>    - `AFTER_COMMIT`（早期模式）：主库先在存储引擎提交，再等从库 ACK；若等待期间主库崩溃，**本机其他会话可能已读到这条未同步到从库的提交**（出现“幻读/幽灵读”）。
>    - `AFTER_SYNC`（MySQL 5.7+ 默认，又称增强半同步 / lossless semi-sync）：主库写 binlog 后先等从库 ACK，收到后再在存储引擎提交，避免了崩溃前其他会话读到未复制事务的问题

> 主库 commit 后立刻挂掉 → 还未发到从库 → 从库被切为新主库 → **旧主库恢复后会有"超前数据"** 必须丢弃，否则脑裂。
>
> **生产标配**：`rpl_semi_sync_master_enabled=ON` + `rpl_semi_sync_master_timeout=1000`（1 秒等不到从库就退化为异步）。

:::

#### 并行复制演进（高频追问）

**主从延迟最常见的根因 = SQL 线程单线程回放**。MySQL 多版本演进了多种并行回放方案：

| 版本 | 策略 | 并行度 |
|------|------|------|
| **5.6** | **按库（Schema）并行** | 多库才有效，单库无用 |
| **5.7** | **基于组提交的 LOGICAL_CLOCK** | 同一组提交的事务可并行（默认）|
| **8.0** | **WRITESET 并行**（最先进）| 基于写集合冲突检测，并行度最大 |

```sql
-- MySQL 8.0+ 生产推荐配置
SET GLOBAL binlog_transaction_dependency_tracking = WRITESET;
SET GLOBAL slave_parallel_type = LOGICAL_CLOCK;
SET GLOBAL slave_parallel_workers = 8;   -- 通常等于 CPU 核数
```

#### 主从延迟实战排查（生产 Top 1 问题）

```bash
# 1. 看延迟程度
mysql> SHOW SLAVE STATUS\G
  Seconds_Behind_Master: 1234     ← 单位:秒
  Slave_SQL_Running_State: ...

# 2. seconds_behind_master 不准！
# 当 IO 线程跟不上时，这个值反映的是已收到 binlog 的延迟，
# 真实的"从库落后主库多少"可能远超此值
# 真实指标:
mysql> SELECT * FROM performance_schema.replication_applier_status_by_worker;

# 3. 看慢事务
mysql> SHOW PROCESSLIST;     # 看 SQL 线程在执行什么
mysql> SHOW ENGINE INNODB STATUS\G    # 看锁等待
```

#### 主从延迟根因 + 解决速查

| 根因 | 表现 | 解决 |
|------|------|------|
| **大事务**（一次更新 100 万行）| SQL 线程长时间执行一条 | 业务侧拆批量更新 |
| **缺索引** | 从库执行 UPDATE/DELETE 全表扫描 | 从库也要建相同索引 |
| **从库硬件弱** | CPU/IO 满 | 升级从库 / 用相同规格 |
| **SQL 线程单线程**（5.6 之前）| 即使并发主库，从库串行 | 升级 + 并行复制 WRITESET |
| **大表无主键的 ROW 格式更新** | binlog 中每行变更要全表扫描定位 | **所有表必须有主键** |
| **网络抖动 / 跨机房** | I/O 线程读 binlog 慢 | 改异步、就近从库 |

::: tip 💡 条件变化与排查追问

- **怎么区分延迟卡在 IO 线程还是 SQL 线程？** 先比对主库当前 binlog 位点与从库 `Master_Log_File/Read_Master_Log_Pos`（反映 IO 接收进度）以及 `Exec_Master_Log_Pos`（反映 SQL 回放进度），同时用 `performance_schema.replication_applier_status_by_worker` 查看各 worker 真实应用延迟，避免只看容易失真的 `Seconds_Behind_Master`。
- **开启 `WRITESET` 并行复制后为什么还是慢？** 如果主库存在单条大事务（例如一次更新百万行）或大量热点行冲突，事务间仍需串行等待；此外，ROW 格式下缺少主键或唯一索引会导致从库回放退化为全表扫描。

:::

#### 数据恢复

使用 `mysqlbinlog` 工具可以将 binlog 解析为可执行的 SQL，用于**基于时间点的数据恢复（PITR）**：

```bash
# 恢复指定时间段的操作
mysqlbinlog --start-datetime="2024-01-01 10:00:00" \
            --stop-datetime="2024-01-01 11:00:00" \
            /var/lib/mysql/binlog.000001 | mysql -u root -p
```

---

### 4. 两阶段提交（2PC）

#### 为什么需要两阶段提交

redo log 和 binlog 是两个独立的日志系统，若提交不原子，会出现不一致：

- 若先写 redo log 再写 binlog，redo log 写成功后崩溃 → redo log 有记录，binlog 没有 → 主从数据不一致。
- 若先写 binlog 再写 redo log，binlog 写成功后崩溃 → binlog 有记录，redo log 没有 → 从库多执行了一次，主库数据丢失。

**两阶段提交通过 XID（事务ID）将 redo log 和 binlog 绑定**，保证两者同时生效或同时回滚。

#### 提交流程

```
事务执行 UPDATE
       |
       v
+------+-------+
|  redo log    |  <-- prepare 阶段：写入 redo log，标记为 prepare 状态
|  (prepare)   |
+------+-------+
       |
       v
+------+-------+
|   binlog     |  <-- 写入 binlog（含 XID）
+------+-------+
       |
       v
+------+-------+
|  redo log    |  <-- commit 阶段：将 redo log 标记为 commit 状态
|  (commit)    |
+------+-------+
       |
       v
    事务完成
```

#### 崩溃恢复时的判断逻辑

MySQL 重启时，会扫描 redo log 中处于 **prepare** 状态的记录，并检查对应的 XID 是否存在于 binlog 中：

| redo log 状态 | binlog 中有对应 XID？ | 恢复决策 |
|---------------|----------------------|----------|
| prepare | 有 | 提交事务（commit） |
| prepare | 没有 | 回滚事务（rollback） |
| commit | - | 直接提交 |

> **关键前提**：上述崩溃一致性结论依赖“双 1”持久化配置——`innodb_flush_log_at_trx_commit=1` 与 `sync_binlog=1`——以及底层磁盘/存储设备正确履行 `fsync` 落盘语义。如果将 `sync_binlog` 设为 0 或大于 1，崩溃时仍可能出现主库已提交（或备库未收到）而 binlog 丢失的情况。

---

### 5. 三种日志对比

| 对比维度 | redo log | undo log | binlog |
|----------|----------|----------|--------|
| 所属层 | InnoDB 引擎层 | InnoDB 引擎层 | Server 层 |
| 日志类型 | 物理日志 | 逻辑日志 | 逻辑日志 |
| 核心作用 | 崩溃恢复（持久性） | 回滚 + MVCC | 复制 + 归档恢复 |
| 写入方式 | 循环覆盖写 | 事务期间追加写，purge 清理 | 追加写，不覆盖 |
| 大小限制 | 固定大小（循环写） | 随事务量增长 | 可配置，按文件切割 |
| 事务相关性 | 事务提交时刷盘 | 事务结束后异步清理 | 事务提交时写入 |

---

## 面试常问 & 怎么答

**Q1：redo log 和 binlog 有什么区别？**

从四个维度回答：

1. **所属层不同**：redo log 是 InnoDB 引擎层的日志；binlog 是 MySQL Server 层的日志，与引擎无关。
2. **类型不同**：redo log 是物理日志，记录数据页的具体修改；binlog 是逻辑日志，记录 SQL 语句或行变化。
3. **作用不同**：redo log 用于崩溃恢复，保证 InnoDB 的持久性；binlog 用于主从复制和基于时间点的数据恢复。
4. **写入方式不同**：redo log 循环写，空间固定；binlog 追加写，不会覆盖历史日志。

---

**Q2：为什么需要两阶段提交？**

因为 redo log 和 binlog 是两个独立的系统，若不做协调，在它们之间的任意时刻崩溃都会导致两者不一致——redo log 有记录但 binlog 没有，或反之。不一致会导致：主从数据不同，或用 binlog 做数据恢复时结果有误。

两阶段提交通过 prepare → 写 binlog → commit 的流程，并在崩溃恢复时以 binlog 中是否存在对应 XID 为准，确保 redo log 和 binlog 要么都生效、要么都不生效，从而保证一致性。

---

**Q3：一条 UPDATE 语句的日志写入流程是什么？**

以 `UPDATE t SET name='B' WHERE id=1` 为例，完整流程如下：

1. InnoDB 将 id=1 的数据页读入内存（Buffer Pool），若已在内存则直接使用。
2. 在内存中修改数据页，将 name 改为 'B'。
3. 写入 **undo log**，记录旧值（name='A'），支持回滚和 MVCC。
4. 写入 **redo log**，状态为 **prepare**，记录本次页修改。
5. 写入 **binlog**，记录本次 UPDATE 操作（含 XID）。
6. 将 redo log 状态改为 **commit**，事务完成。
7. 数据页为脏页，后台线程异步将其刷入磁盘（不阻塞事务）。

---

## 看到什么就先想到这类

| 触发词 | 联想方向 |
|--------|----------|
| "崩溃恢复" / "数据不丢" | redo log + WAL + innodb_flush_log_at_trx_commit=1 |
| "主从不一致" | binlog 格式（Row vs Statement）、两阶段提交 |
| "事务回滚" | undo log 逻辑反操作 |
| "MVCC" / "快照读" | undo log 版本链 + ReadView |
| "长事务" | undo log 膨胀、purge 线程受阻 |
| "数据恢复到某个时间点" | mysqlbinlog + 全量备份 |
| "为什么 InnoDB 比 MyISAM 可靠" | redo log + undo log（MyISAM 没有） |
| "写性能优化" | innodb_flush_log_at_trx_commit=2、组提交（group commit） |

---

## 深度图解与高频面试题

### binlog 三种格式对比

```mermaid
graph TD
    A["binlog 格式选择"]
    A --> B["STATEMENT\n记录SQL语句本身\n文件小，但非确定性操作不安全\n（UUID/SYSDATE/无ORDER BY的LIMIT）"]
    A --> C["ROW\n记录行数据变更（before/after镜像）\n文件大，但行级回放确定性强"]
    A --> D["MIXED\n自动判断：\n普通SQL用STATEMENT\n不确定函数/特殊情况自动切换ROW"]

    style C fill:#dcfce7,stroke:#16a34a
```

| 格式 | 文件大小 | 主从一致性 | 可读性 | 推荐 |
|------|---------|-----------|--------|------|
| STATEMENT | 小 | ❌（`UUID()`/`SYSDATE()`/无 `ORDER BY` 的 `LIMIT` 等不安全） | 好 | 调试用 |
| ROW | 大 | ✅ 行级精确回放 | 差（需工具解析） | **生产推荐** |
| MIXED | 中 | 基本可靠 | 中 | 兼容旧系统 |

> MySQL 5.7.7+ 默认 ROW 格式。ROW 格式下每行变更都记录前后镜像，数据恢复和主从复制最可靠。

---

### redo log vs binlog 核心区别

| 维度 | redo log | binlog |
|------|---------|--------|
| 所属层次 | InnoDB 引擎层 | MySQL Server 层（所有引擎共享） |
| 内容 | 物理日志（数据页的变化） | 逻辑日志（SQL语句或行变化） |
| 写入方式 | 循环写（固定大小，会覆盖旧日志） | 追加写（不断生成新文件，不覆盖） |
| 主要用途 | **崩溃恢复**（crash recovery） | **主从同步**、数据恢复、审计 |
| 幂等性 | 幂等（重放同一条安全） | STATEMENT格式不一定幂等 |

---

### 主从复制延迟分析

```mermaid
sequenceDiagram
    participant M as 主库 Master
    participant IO as 从库 IO线程
    participant RL as relay log
    participant SQL as 从库 SQL线程
    participant S as 从库数据

    M->>IO: 传输 binlog event
    IO->>RL: 写入 relay log（中继日志）
    RL->>SQL: SQL线程读取 relay log
    SQL->>S: 重放SQL（默认单线程）

    Note over SQL,S: 延迟瓶颈：SQL线程默认单线程重放
```

**主从延迟原因与解决方案：**

| 原因 | 解决方案 |
|------|---------|
| SQL线程单线程重放 | 开启**并行复制**（`slave_parallel_workers > 0`，MySQL 5.7+） |
| 主库大事务（批量DELETE） | 拆分大事务为多个小事务 |
| 从库机器性能差 | 升级从库硬件，使用SSD |
| 网络延迟 | 就近部署，专线连接 |
| 从库承担大量读流量 | 增加从库数量，专库专用 |

---

### 高频面试Q&A

**Q: 什么是GTID？有什么优势？**

A: GTID（Global Transaction Identifier）是每个已提交事务的全局唯一标识，格式为 `source_id:transaction_id`。优势：① **简化主从切换**——新主库无需指定binlog文件名和位置（`CHANGE MASTER TO MASTER_AUTO_POSITION=1`），自动找到复制断点；② **自动跳过重复事务**——GTID已执行过的事务不会再次执行，避免数据重复；③ **便于追踪**——可精确追踪每个事务在哪个库上执行。

**Q: undo log 有什么作用？**

A: undo log（回滚日志）有两个核心作用：① **事务回滚**——记录数据修改前的值，事务失败时按 undo log 逆向还原数据；② **MVCC快照读**——为 ReadView 提供历史版本数据，实现非锁定一致性读（每行通过 `roll_pointer` 串联成版本链，读取时按 ReadView 规则找到对应历史版本）。undo log 存储在 ibdata 文件或独立的 undo tablespace（MySQL 5.6+）。

**Q: MySQL如何保证崩溃恢复后数据不丢失？**

A: 在满足 `innodb_flush_log_at_trx_commit=1`、`sync_binlog=1` 以及底层存储真实落盘的前提下，通过 redo log 的 WAL（Write-Ahead Logging）与两阶段提交共同保证：事务提交前先将 redo log 和 binlog 按两阶段顺序刷盘，即使数据页还在 Buffer Pool 中也不会丢失已提交结果。崩溃恢复时：① 从最近 checkpoint 重放 redo log，恢复页状态（包含 undo 页）；② 对未提交事务用 undo log 回滚；③ 对处于 `prepare` 状态的事务按 binlog 中是否存在完整 XID 决定补提交还是回滚。
