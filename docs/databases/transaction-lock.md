---
title: 事务与锁
---

# 事务与锁

## 概念

**事务（Transaction）** 是数据库操作的最小逻辑单元，要么全部执行成功，要么全部回滚，保证数据的一致性和完整性。

**锁（Lock）** 是数据库并发控制的核心机制，用于协调多个事务对同一数据的并发访问，防止数据不一致。

MySQL 的 InnoDB 存储引擎同时支持事务和行级锁，是生产环境中最常用的引擎。

---

## 核心原理

### 1. ACID 特性

ACID 是事务的四大特性，是数据库事务可靠性的基础保障。

| 特性 | 含义 | MySQL InnoDB 实现方式 |
|------|------|----------------------|
| **A — 原子性（Atomicity）** | 事务中的所有操作要么全部成功，要么全部回滚 | `undo log`：记录操作的逆操作，回滚时按版本链还原 |
| **C — 一致性（Consistency）** | 事务执行前后，数据库从一个合法状态变为另一个合法状态 | 约束（主键、外键、唯一索引）+ 应用层业务逻辑共同保障 |
| **I — 隔离性（Isolation）** | 多个并发事务互不干扰，中间状态对其他事务不可见 | `MVCC`（多版本并发控制）+ 锁机制 |
| **D — 持久性（Durability）** | 事务提交后，数据永久保存，即使系统崩溃也不丢失 | `redo log`（WAL 预写日志）：提交前先写日志，崩溃恢复时重放 |

> AID 是手段，C 是目的。原子性、隔离性、持久性共同保障一致性。

---

### 2. 四种隔离级别

SQL 标准定义了四种隔离级别，但同名级别在不同数据库上的实现和额外保证可能不同。隔离越强通常需要更多协调，不代表任意工作负载下都能按名称排列吞吐量。

| 隔离级别 | 脏读 | 不可重复读 | 幻读 | 说明 |
|---------|------|-----------|------|------|
| **读未提交（Read Uncommitted）** | 可能 | 可能 | 可能 | 可以读到其他事务未提交的数据 |
| **读已提交（Read Committed，RC）** | 不可能 | 可能 | 可能 | 只能读到已提交的数据，Oracle 默认级别 |
| **可重复读（Repeatable Read，RR）** | 不可能 | 不可能 | 标准允许，具体实现可能更强 | **InnoDB 默认级别**；区分快照读与锁定读 |
| **串行化（Serializable）** | 不可能 | 不可能 | 不可能 | 提交结果等价于某种串行顺序，不要求物理上一次只执行一个事务 |

**三种并发问题定义：**

- **脏读**：读到其他事务尚未提交的数据，若该事务回滚则读到了"垃圾数据"
- **不可重复读**：同一事务内，两次读取同一行数据结果不同（其他事务 UPDATE/DELETE 并提交）
- **幻读**：同一事务内，两次查询返回的行数不同（其他事务 INSERT 并提交）

> InnoDB 在 RR 级别下通过 **MVCC + 间隙锁** 基本解决幻读问题，但快照读和当前读的幻读处理方式不同。

#### 默认隔离级别不是选型结论

MySQL InnoDB 通常默认 RR，PostgreSQL 和 Oracle 通常默认 RC，但部署可以修改默认值，必须核对实际会话。binlog 格式与隔离级别存在兼容性约束，例如 InnoDB 在 RC 下使用行格式日志；这不意味着可以把默认值的全部历史原因归结成一个未经证明的故事，更不能根据“大厂都这样”决定自己的隔离级别。

| 需求 | 需要分析的机制 | 不足以作为答案的说法 |
|------|----------------|----------------------|
| 多次读相同报表快照 | 快照建立时机、事务寿命和历史版本保留 | “RC 性能总是更好，所以全部改 RC” |
| 库存扣减 | 条件 UPDATE、受影响行数、订单同事务 | “RR 自动保证全部业务约束” |
| 范围内只能存在一条有效记录 | 唯一约束、锁定范围或共同协调记录 | “查不到就可以插入” |
| 跨多行的总量约束 | 共同资源锁、显式配额或 Serializable 重试 | “没有幻读就不会错” |

#### 写偏斜：每一行都没丢更新，业务仍然错了

题设：值班表中 A、B 都在岗，要求**至少一人在岗**。两个事务各自看到两人在岗，就允许自己离岗。在快照隔离下，它们写不同的行，未必发生写写冲突：

```text
T1：读取 A=true、B=true                 T2：读取 A=true、B=true
T1：判断人数为 2，更新 A=false          T2：判断人数为 2，更新 B=false
T1：提交                               T2：提交
最终：A=false、B=false，违反“至少一人在岗”
```

这叫 **write skew（写偏斜）**，不是同一行的丢失更新。以下是在 PostgreSQL 两个会话中交错运行的演示，先初始化：

```sql
CREATE TABLE on_call (
  doctor_id INTEGER PRIMARY KEY,
  on_duty BOOLEAN NOT NULL
);
INSERT INTO on_call VALUES (1, TRUE), (2, TRUE);
```

两个会话都先执行 `BEGIN ISOLATION LEVEL REPEATABLE READ` 和 `SELECT count(*) FROM on_call WHERE on_duty`，确认都读到 2 后，再分别更新：

```sql
UPDATE on_call SET on_duty = FALSE WHERE doctor_id = 1;
COMMIT;
```

另一个会话更新 `doctor_id = 2` 并提交，可能得到 0 人在岗。**步骤交错是例子的关键，不能把两个事务依次执行后声称复现。** PostgreSQL RR 提供快照隔离，而 Serializable 使用 SSI 检测危险依赖结构，可能以 `40001` 中止事务；应用应从事务开始重新读取并有限重试。

可选修复包括：所有修改者先锁同一班次的协调行，再读取和更新值班状态；或把约束改成可原子更新的配额；或使用 Serializable 并正确重试。仅分别锁住 A、B 自己的行没有保护共同不变量。具体锁和快照行为须按数据库实现验证，不把 PostgreSQL 的结论直接套成 InnoDB 所有读法的结论。

#### 隔离级别的跨数据库比较

| 机制 | InnoDB | PostgreSQL |
|------|--------|------------|
| RC 普通读 | 通常每次一致性读建立新视图 | 每个命令读取开始时的已提交快照 |
| RR 普通读 | 复用一致性读视图，也能看到本事务修改 | 事务级快照，防止普通快照读幻读，但可能写偏斜 |
| 锁定读/写入 | 与普通快照读语义不同，受索引与锁范围影响 | 遇到快照后被修改的目标行可能报序列化失败 |
| Serializable | 利用更严格的锁等机制获得串行化效果 | SSI 检测读写依赖，允许并发执行但可能要求重试 |

**面试追问**：为什么唯一约束比“先查再插”可靠？因为约束检查参与数据库并发控制；普通 SELECT 的查询结果不会自动为未来插入预留名额。出现冲突后应明确返回业务冲突还是重放同一请求，而不是无限重试生成重复副作用。

---

### 3. MVCC 原理

MVCC（Multi-Version Concurrency Control，多版本并发控制）让读写操作尽量不互相阻塞，提升并发性能。

#### 3.1 隐藏列

InnoDB 为每行数据额外维护三个隐藏列：

```
+------------------+------------------+------------------+-----+
| DB_ROW_ID        | DB_TRX_ID        | DB_ROLL_PTR      | ... |
| 隐式主键(无主键时) | 最近修改该行的事务ID | 指向 undo log 的指针 | 数据列 |
+------------------+------------------+------------------+-----+
```

| 隐藏列 | 说明 |
|--------|------|
| `DB_ROW_ID` | 无显式主键且无可用的全非空唯一索引时，用隐藏行 ID 建立聚簇索引 |
| `DB_TRX_ID` | 最后一次修改该行数据的事务 ID |
| `DB_ROLL_PTR` | 回滚指针，指向该行在 undo log 中的上一个版本 |

#### 3.2 undo log 版本链

每次对某行数据进行修改，旧版本数据会被写入 undo log，并通过 `DB_ROLL_PTR` 串联成版本链：

```
当前行（trx_id=100）
       |
       | DB_ROLL_PTR
       v
  undo log v2（trx_id=80）
       |
       | DB_ROLL_PTR
       v
  undo log v1（trx_id=50）
       |
       v
      NULL（最早版本）
```

#### 3.3 ReadView（读视图）

ReadView 是事务进行快照读时生成的"一致性视图"，决定该事务能看到哪个版本的数据。

**ReadView 的四个关键字段：**

| 字段 | 含义 |
|------|------|
| `creator_trx_id` | 创建该 ReadView 的事务 ID |
| `m_ids` | 创建 ReadView 时，所有**活跃（未提交）**事务的 ID 列表 |
| `min_trx_id` | `m_ids` 中最小的事务 ID |
| `max_trx_id` | 创建 ReadView 时，下一个将分配的事务 ID（即当前最大事务 ID + 1） |

**版本可见性判断规则（沿版本链依次比较 `DB_TRX_ID`）：**

```
对某行版本的 trx_id 判断：

1. trx_id == creator_trx_id          → 自己修改的，可见
2. trx_id < min_trx_id               → 已提交的旧事务，可见
3. trx_id >= max_trx_id              → ReadView 创建后才开启的事务，不可见
4. min_trx_id <= trx_id < max_trx_id → 检查是否在 m_ids 中
   - 在 m_ids 中   → 创建 ReadView 时还未提交，不可见
   - 不在 m_ids 中 → 已提交，可见
```

#### 3.4 RC 与 RR 的核心区别

| 隔离级别 | ReadView 生成时机 | 效果 |
|---------|-----------------|------|
| **RC（读已提交）** | 每次执行快照读时都生成新的 ReadView | 能读到其他事务最新提交的数据，可能不可重复读 |
| **RR（可重复读）** | 事务内**第一次**执行快照读时生成，后续复用 | 整个事务看到的数据版本一致，实现可重复读 |

---

### 4. 当前读 vs 快照读

| 读类型 | 触发语句 | 机制 | 特点 |
|--------|---------|------|------|
| **快照读（Snapshot Read）** | 普通 `SELECT` | MVCC，读历史版本 | 不加锁，高并发，可能读到旧数据 |
| **当前读（Current Read）** | `SELECT ... FOR UPDATE`、`SELECT ... LOCK IN SHARE MODE`、`INSERT`、`UPDATE`、`DELETE` | 加锁，读最新提交版本 | 加锁保证读到最新数据 |

> 快照读是 MVCC 的体现；当前读是锁机制的体现。RR 级别下，快照读不产生幻读（靠 MVCC），但当前读需要间隙锁来防止幻读。

---

### 5. InnoDB 锁类型

#### 5.1 行锁（Record Lock）

锁定索引记录本身，精度最细，并发性能最好。

```
索引：... | 10 | 20 | 30 | 40 | ...
行锁：          [20]          ← 只锁定值为 20 的这一行
```

> InnoDB 的记录锁加在索引记录上。缺少合适索引时，执行计划可能扫描并锁住大量记录及相关间隙，效果接近“阻塞全表”，但这不是自动把记录锁升级成表锁。分析要结合隔离级别、实际扫描路径与 `data_locks`。

#### 5.2 间隙锁（Gap Lock）

锁定索引记录之间的"间隙"，不锁定记录本身，用于防止幻读（阻止其他事务在间隙中插入新数据）。

```
索引：... | 10 | 20 | 30 | 40 | ...
间隙锁：       (10, 20)       ← 锁定 10 到 20 之间的间隙，不含端点
```

- RR 的锁定范围读常使用间隙/临键锁；RC 通常不对普通搜索扫描使用间隙锁，但外键检查、重复键检查等仍有例外
- 间隙锁之间**不互斥**，多个事务可以同时持有同一间隙的间隙锁（但都会阻塞插入）

#### 5.3 临键锁（Next-Key Lock）

临键锁 = 行锁 + 间隙锁，是 InnoDB 默认的行锁算法，锁定一个**左开右闭**的区间。

```
索引：... | 10 | 20 | 30 | 40 | ...
临键锁：       (10, 20]      ← 锁定间隙 (10,20) 且包含记录 20
```

**InnoDB 加锁规则（RR 级别，简化版）：**

1. 默认加临键锁（Next-Key Lock）
2. 唯一索引等值查询，且记录存在 → 退化为行锁
3. 唯一索引等值查询，且记录不存在 → 退化为间隙锁
4. 普通索引等值查询 → 对匹配的索引记录加临键锁，并锁住右侧第一个不匹配记录之前的间隙（同时回表对对应聚簇索引记录加行锁）
5. 索引范围查询 → 涉及范围内的临键锁（具体边界随范围条件和记录是否存在而变化）

> 在 RC（Read Committed）级别下，普通搜索扫描通常不加间隙锁，但**外键检查**与**唯一键冲突检查**等内部操作仍可能涉及间隙锁。

#### 5.4 意向锁（Intention Lock）

意向锁是**表级锁**，由 InnoDB 自动加，用于快速判断表中是否有行级锁，避免表锁与行锁冲突时逐行检查。

| 锁类型 | 说明 | 加锁时机 |
|--------|------|---------|
| **IS（意向共享锁）** | 表示事务意图在某些行上加共享锁 | 事务加行共享锁前，自动加 IS |
| **IX（意向排他锁）** | 表示事务意图在某些行上加排他锁 | 事务加行排他锁前，自动加 IX |

**锁兼容矩阵（表级）：**

|  | IS | IX | S（表共享锁） | X（表排他锁） |
|--|----|----|------------|------------|
| **IS** | 兼容 | 兼容 | 兼容 | 不兼容 |
| **IX** | 兼容 | 兼容 | 不兼容 | 不兼容 |
| **S** | 兼容 | 不兼容 | 兼容 | 不兼容 |
| **X** | 不兼容 | 不兼容 | 不兼容 | 不兼容 |

#### 5.5 表锁

锁定整张表，并发性最差，但开销最小。

- `LOCK TABLES t READ` — 加表共享锁
- `LOCK TABLES t WRITE` — 加表排他锁
- 缺少合适索引的 UPDATE/DELETE 可能锁住大量被扫描记录；这与显式表锁是不同机制，不应称为自动锁升级

---

### 6. 死锁

#### 6.1 死锁产生的四个必要条件

| 条件 | 说明 |
|------|------|
| **互斥** | 资源同一时刻只能被一个事务持有 |
| **占有并等待** | 事务持有资源的同时，等待其他资源 |
| **不可剥夺** | 已获得的资源不能被强制释放 |
| **循环等待** | 多个事务形成环形等待链 |

**经典死锁场景：**

```
事务 A：锁住行 1，等待行 2
事务 B：锁住行 2，等待行 1

A → 等待 B 释放行2
B → 等待 A 释放行1
          ↑
        死锁！
```

#### 6.2 InnoDB 死锁检测机制

InnoDB 使用 **wait-for graph（等待图）** 进行死锁检测：

```
节点 = 事务
有向边 = "事务A 等待 事务B 持有的锁"

检测到有向图中存在环 → 判定死锁
→ 选择代价最小的事务作为"牺牲品"，回滚该事务以打破死锁
```

- 检测是**实时**进行的（每次加锁等待时触发）
- 回滚代价：以 undo log 数量衡量，选择回滚量小的事务

#### 6.3 死锁预防与排查策略

**预防：**

1. **固定加锁顺序**：所有事务按相同顺序访问资源，消除循环等待
2. **缩短事务**：减少事务持有锁的时间，降低冲突概率
3. **一次性加锁**：尽量在事务开始时一次申请所有需要的锁
4. **核对隔离需求**：业务允许时评估 RC 减少部分范围锁，但它不消除所有锁、死锁或约束检查
5. **避免大事务**：拆分为小事务，减少锁竞争范围

**排查：**

```sql
-- 查看最近一次死锁信息
SHOW ENGINE INNODB STATUS\G

-- 查看当前锁等待情况（MySQL 8.0+）
SELECT * FROM performance_schema.data_lock_waits;

-- 查看当前持有的锁
SELECT * FROM performance_schema.data_locks;

-- 开启死锁日志记录（innodb_print_all_deadlocks）
SET GLOBAL innodb_print_all_deadlocks = ON;
```

#### 6.4 完整可复现的 MySQL 死锁日志实战拆解

只看“A 锁行 1 等行 2、B 锁行 2 等行 1”往往不足以应对线上排查——MySQL 默认 **RR（Repeatable Read）** 级别下，更隐蔽、更高频的是**二级唯一索引上的 Gap Lock 与 Insert Intention Lock 死锁**。下面给出一个在 MySQL 8.0（默认 RR）中完整可复现的案例，从建表、交错时间线到真实格式的 `LATEST DETECTED DEADLOCK` 日志逐行拆解。

##### ① 建表与初始数据（含主键、唯一二级索引与普通二级索引）

```sql
CREATE TABLE `inventory_reservation` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `biz_no` VARCHAR(32) NOT NULL COMMENT '幂等业务单号',
  `sku_id` BIGINT NOT NULL COMMENT '商品 SKU',
  `qty` INT NOT NULL,
  `status` TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_biz_no` (`biz_no`),
  KEY `idx_sku_id` (`sku_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `inventory_reservation` (`id`, `biz_no`, `sku_id`, `qty`, `status`) VALUES
  (1, 'ORD-1001', 100, 2, 1),
  (5, 'ORD-1005', 200, 1, 1),
  (10, 'ORD-1010', 300, 3, 1);
```

此时唯一索引 `uk_biz_no` 中按字典序存在 3 条记录：`'ORD-1001'`（id=1）、`'ORD-1005'`（id=5）、`'ORD-1010'`（id=10）。两个互不相同的新单号 `'ORD-1002'` 与 `'ORD-1003'`，**恰好都落在同一个间隙 `('ORD-1001', 'ORD-1005')` 内**。

##### ② 精确交错时间线（RR 隔离级别，“先锁定查不存在，再插入”幂等写法）

| 时刻 | 事务 T1（trx id `421081`） | 事务 T2（trx id `421082`） | 索引 `uk_biz_no` 锁状态变化 |
|------|---------------------------|---------------------------|----------------------------|
| t1 | `BEGIN;` | | — |
| t2 | `SELECT id FROM inventory_reservation WHERE biz_no = 'ORD-1002' FOR UPDATE;`（返回空集） | | 记录不存在，InnoDB 扫到下一条记录 `'ORD-1005'`，T1 在 `uk_biz_no` 上获得**间隙锁** `X, GAP`（锁住 `('ORD-1001', 'ORD-1005')`） |
| t3 | | `BEGIN;` | — |
| t4 | | `SELECT id FROM inventory_reservation WHERE biz_no = 'ORD-1003' FOR UPDATE;`（返回空集） | **间隙锁之间相互兼容！** T2 同样成功获得 `uk_biz_no` 记录 `'ORD-1005'` 之前的**间隙锁** `X, GAP` |
| t5 | `INSERT INTO inventory_reservation (biz_no, sku_id, qty, status) VALUES ('ORD-1002', 150, 1, 0);` | | T1 先写入聚簇索引 `PRIMARY`（产生 1 条 undo），随后写入 `uk_biz_no` 时申请**插入意向锁**，因 T2 持有同一间隙的 Gap Lock 而**阻塞等待** |
| t6 | | `INSERT INTO inventory_reservation (biz_no, sku_id, qty, status) VALUES ('ORD-1003', 150, 1, 0);` | T2 写入 `PRIMARY` 后，写入 `uk_biz_no` 时申请插入意向锁，被 T1 的 Gap Lock 阻塞 → **死锁环路成立！InnoDB 立刻报错回滚 T2（ERROR 1213）**，T1 解除阻塞并成功插入 |

##### ③ `SHOW ENGINE INNODB STATUS\G` 真实格式日志节选

```text
------------------------
LATEST DETECTED DEADLOCK
------------------------
2026-10-18 14:32:19 0x7f8c2a1fe700
*** (1) TRANSACTION:
TRANSACTION 421081, ACTIVE 6 sec inserting
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1128, 2 row lock(s), undo log entries 1
MySQL thread id 512, OS thread handle 140239981655808, query id 94012 10.0.1.21 app_user update
INSERT INTO inventory_reservation (biz_no, sku_id, qty, status) VALUES ('ORD-1002', 150, 1, 0)

*** (1) HOLDS THE LOCK(S):
RECORD LOCKS space id 42 page no 5 n bits 72 index uk_biz_no of table `shop`.`inventory_reservation` trx id 421081 lock_mode X locks gap before rec
Record lock, heap no 3 PHYSICAL RECORD: n_fields 2; compact format; info bits 0
 0: len 8; hex 4f52442d31303035; asc ORD-1005;;
 1: len 8; hex 8000000000000005; asc         ;;

*** (1) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 42 page no 5 n bits 72 index uk_biz_no of table `shop`.`inventory_reservation` trx id 421081 lock_mode X locks gap before rec insert intention waiting
Record lock, heap no 3 PHYSICAL RECORD: n_fields 2; compact format; info bits 0
 0: len 8; hex 4f52442d31303035; asc ORD-1005;;
 1: len 8; hex 8000000000000005; asc         ;;

*** (2) TRANSACTION:
TRANSACTION 421082, ACTIVE 4 sec inserting
mysql tables in use 1, locked 1
LOCK WAIT 3 lock struct(s), heap size 1128, 2 row lock(s), undo log entries 1
MySQL thread id 513, OS thread handle 140239982708480, query id 94018 10.0.1.21 app_user update
INSERT INTO inventory_reservation (biz_no, sku_id, qty, status) VALUES ('ORD-1003', 150, 1, 0)

*** (2) HOLDS THE LOCK(S):
RECORD LOCKS space id 42 page no 5 n bits 72 index uk_biz_no of table `shop`.`inventory_reservation` trx id 421082 lock_mode X locks gap before rec
Record lock, heap no 3 PHYSICAL RECORD: n_fields 2; compact format; info bits 0
 0: len 8; hex 4f52442d31303035; asc ORD-1005;;
 1: len 8; hex 8000000000000005; asc         ;;

*** (2) WAITING FOR THIS LOCK TO BE GRANTED:
RECORD LOCKS space id 42 page no 5 n bits 72 index uk_biz_no of table `shop`.`inventory_reservation` trx id 421082 lock_mode X locks gap before rec insert intention waiting
Record lock, heap no 3 PHYSICAL RECORD: n_fields 2; compact format; info bits 0
 0: len 8; hex 4f52442d31303035; asc ORD-1005;;
 1: len 8; hex 8000000000000005; asc         ;;

*** WE ROLL BACK TRANSACTION (2)
```

##### ④ 等待图（Wait-For Graph）与日志 4 步拆解

```mermaid
flowchart LR
    Gap["uk_biz_no 间隙 ('ORD-1001', 'ORD-1005')<br/>锚点记录: heap no 3 ('ORD-1005', id=5)"]
    T1["事务 T1 (trx 421081)<br/>INSERT 'ORD-1002'"]
    T2["事务 T2 (trx 421082)<br/>INSERT 'ORD-1003'"]

    Gap -.->|"已持有: X locks gap before rec (兼容)"| T1
    Gap -.->|"已持有: X locks gap before rec (兼容)"| T2
    T1 -->|"申请 insert intention<br/>被 T2 的 Gap Lock 阻塞"| T2
    T2 -->|"申请 insert intention<br/>被 T1 的 Gap Lock 阻塞"| T1
```

面试现场拿到这样一段日志，按 **4 步拆解** 即可精准归因：

1. **先看两个 `TRANSACTION` 头部与 SQL**：日志只展示**触发死锁时正在执行的那条语句**（这里是两条 `INSERT`），**不展示事务里更早执行的语句**！看到 `undo log entries 1` 说明 `INSERT` 已写完聚簇索引 `PRIMARY`，卡在写二级索引阶段；而双方却已经提前持有了 `uk_biz_no` 的间隙锁，由此即可反推出事务前面一定执行过查空（如 `SELECT ... FOR UPDATE` 或 `UPDATE/DELETE` 未命中行）。
2. **定位表、索引与物理记录**：`index uk_biz_no of table shop.inventory_reservation` 明确冲突点不在主键，而在唯一索引 `uk_biz_no`；`PHYSICAL RECORD` 的两个字段分别是索引列值 `0: asc ORD-1005`（十六进制 `4f52442d31303035`）与隐藏附带的主键值 `1: hex 8000000000000005`（InnoDB 对有符号 `BIGINT` 翻转符号位以便字节序比较，即 `id = 5`）。`heap no 3` 表示该页第 2 条用户记录（0=Infimum，1=Supremum，2=`ORD-1001`，3=`ORD-1005`）。
3. **解码锁模式，解释为何成环**：
   - `lock_mode X locks gap before rec`（无 `insert intention`）：纯**间隙锁**，只锁 `'ORD-1005'` 之前的开区间 `('ORD-1001', 'ORD-1005')`，**不包含记录 `'ORD-1005'` 本身**，且**间隙锁之间不互斥**，所以 T1、T2 同时持有；
   - `lock_mode X locks gap before rec insert intention waiting`：**插入意向锁**，与**他人的间隙锁互斥**（但两个插入意向锁之间不互斥）。因此 T1 等 T2 放开间隙锁，T2 等 T1 放开间隙锁，等待图成环。
4. **看回滚牺牲品**：`WE ROLL BACK TRANSACTION (2)`。InnoDB 按 `TRX_WEIGHT`（undo log 条数 + 持锁数量）优先回滚代价更小的事务；本例两者权重相同（各 1 条 undo、3 个 lock struct），于是回滚触发死锁检测的后来者 T2。

##### ⑤ 修复前后对比（按根因选策略）

| 死锁根因 | 修复前（问题写法） | 修复后（落地改造） |
|---------|------------------|------------------|
| **“先 `FOR UPDATE` 探空再 `INSERT`”产生间隙锁**（本例主因） | `BEGIN;` → `SELECT ... WHERE biz_no = ? FOR UPDATE;` → 无记录则 `INSERT ...;` → `COMMIT;` | **去掉探空加锁，直接依赖 `uk_biz_no` 唯一约束做原子写入**：使用 `INSERT IGNORE INTO inventory_reservation (...) VALUES (...);`（判断 `ROW_COUNT()`）或 `INSERT INTO ... ON DUPLICATE KEY UPDATE qty = qty;`；或先普通 `SELECT` 快照查，再直接 `INSERT` 捕获 `1062` 唯一键冲突走幂等分支 |
| **大事务持锁时间长 / 间隙锁范围过大** | 事务内夹杂远程 RPC、参数校验与多次查询；或对无索引列执行 `UPDATE/DELETE` 导致全聚簇索引扫出大面积临键锁 | **减小事务粒度**：把非 DB 逻辑移出事务，确保 `WHERE` 命中高选择性索引；若业务不依赖 RR 事务级快照且 binlog 为 `ROW` 模式，可评估切为 **RC 隔离级别**（消除普通搜索扫描的间隙锁，但仍须留意唯一键冲突检查与外键检查） |
| **多行/多单据加锁顺序不一致**（如批量扣减多个 SKU） | 事务 A 先锁 `sku_id = 100` 再锁 `200`；事务 B 先锁 `sku_id = 200` 再锁 `100` | **统一访问顺序**：业务层先按主键 `id`（或 `sku_id`）升序排序后再逐行更新；若走二级索引更新且存在并发回表交叉，可先查出目标主键 `id` 列表，排序后用 `WHERE id IN (...)` 按主键定点加锁 |

#### 常见死锁场景速判

| 场景 | 原因 | 修复 |
|------|------|------|
| **更新顺序不一致** | A 先改 id=1 再 id=2，B 先改 id=2 再 id=1 | **业务统一按主键升序更新** |
| **范围更新 + 等值更新** | A 锁范围 [1, 10]，B 等值锁 id=5 | 减少范围更新、用主键定点更新 |
| **唯一索引冲突回滚** | 两个事务都 INSERT 相同唯一键 → 一个 INSERT 时持 next-key lock | 改为 `INSERT ... ON DUPLICATE KEY UPDATE` |
| **gap lock 不互斥** | RR 级别下两个事务都拿同一段 gap lock，再都想插入 → 死锁 | 改 RC 级别 / 业务前置去重 |

#### Gap 锁（间隙锁）实战陷阱

::: warning ⚠️ Gap 锁在 RR 下很容易"莫名其妙"出现

> **常见场景**：`UPDATE orders WHERE status='PENDING'` 在 status 列**没有索引**时：
> 
> RR 级别下 InnoDB 会扫描聚簇索引并对扫描到的记录及间隙加锁（效果接近锁表，但并非自动锁升级为表锁）。两个事务同时这么 UPDATE → 互相锁等待 → 极易触发死锁。
> 
> **修复**：① 给 status 加索引；② 用主键 IN 列表更新；③ 在业务允许时评估改用 RC 级别（普通搜索扫描不加间隙锁，但外键检查、唯一键冲突检查仍可能涉及 gap lock）。

:::

---

## 面试常问 & 怎么答

### Q1：MySQL 默认隔离级别是什么？如何解决幻读？

**答：**

MySQL InnoDB 默认隔离级别是**可重复读（Repeatable Read，RR）**。

InnoDB 在 RR 级别下通过两种机制解决幻读：

1. **快照读（普通 SELECT）**：通过 MVCC 的 ReadView 机制，事务内第一次快照读生成 ReadView 后复用，后续查询始终读取同一版本的数据，其他事务插入的新行对当前事务不可见，避免幻读。

2. **当前读（SELECT FOR UPDATE 等）**：通过**间隙锁（Gap Lock）或临键锁（Next-Key Lock）**，锁定查询范围内的间隙，阻止其他事务插入新行，从而防止幻读。

> 注意：快照读 + 当前读混用时，仍可能出现幻读现象（先快照读无数据，再当前读有数据）。严格消除需用串行化级别。

---

### Q2：MVCC 的实现原理？RC 和 RR 下有什么区别？

**答：**

MVCC 通过以下三个核心组件实现：

1. **隐藏列**：每行数据有 `DB_TRX_ID`（最后修改的事务 ID）和 `DB_ROLL_PTR`（指向 undo log 的指针）。

2. **undo log 版本链**：每次修改都将旧版本写入 undo log，通过 `DB_ROLL_PTR` 串联成版本链，保存数据的历史快照。

3. **ReadView**：快照读时创建，记录当前活跃事务列表（`m_ids`）、最小活跃事务 ID（`min_trx_id`）、下一个事务 ID（`max_trx_id`）。读取时沿版本链查找，找到对当前 ReadView 可见的最新版本。

**RC 与 RR 的区别：**

- **RC**：每次快照读都重新生成 ReadView，因此能读到其他事务刚提交的数据，可能导致不可重复读。
- **RR**：整个事务内只在**第一次**快照读时生成 ReadView，后续复用，保证同一事务内读取结果一致，实现可重复读。

---

### Q3：行锁、间隙锁、临键锁分别是什么？什么时候加什么锁？

**答：**

| 锁类型 | 锁定范围 | 作用 |
|--------|---------|------|
| **行锁（Record Lock）** | 单个索引记录 | 防止其他事务修改该行 |
| **间隙锁（Gap Lock）** | 索引记录之间的间隙，不含端点 | 防止幻读，阻止在间隙中插入 |
| **临键锁（Next-Key Lock）** | 间隙 + 右端记录（左开右闭区间） | InnoDB 默认行锁算法，兼顾行锁和间隙锁 |

**加锁规则（RR 级别下）：**

- **唯一索引等值查询，记录存在** → 行锁（退化，无需间隙锁）
- **唯一索引等值查询，记录不存在** → 间隙锁（锁住对应间隙防止插入）
- **普通索引等值查询** → 对匹配的索引记录加临键锁（含左侧间隙），并向右继续扫描到第一个不满足条件的记录、锁住其之前的间隙，同时对命中的聚簇索引记录加行锁
- **范围查询** → 涉及范围内的多个临键锁
- **查询不走索引** → 对扫描到的聚簇索引记录及间隙逐一加锁，效果接近锁表，但**并非自动锁升级为表锁**（在 RC 级别下，不满足 WHERE 条件的记录会在评估后释放行锁；不过 RC 下外键检查和唯一键冲突检查仍可能涉及间隙锁）

---

### Q4：死锁是怎么产生的？怎么排查和预防？

**答：**

**产生原因：** 两个或多个事务互相持有对方需要的锁，形成**循环等待**，永远无法推进。

经典场景：事务 A 锁住行 1 等行 2，事务 B 锁住行 2 等行 1，形成环路。

**InnoDB 检测机制：** 使用 **wait-for graph（等待图）**，将事务为节点、等待关系为有向边，实时检测是否存在环。检测到死锁后，选择回滚代价最小（undo log 量少）的事务进行回滚以打破死锁。

**排查方法：**

```sql
SHOW ENGINE INNODB STATUS\G  -- 查看最近一次死锁详情
-- MySQL 8.0+ 还可查询 performance_schema.data_lock_waits
```

**预防策略：**

1. **统一加锁顺序**：所有业务代码按固定顺序访问多行/多表
2. **缩短事务粒度**：避免大事务，减少锁持有时间
3. **合理使用索引**：确保 UPDATE/DELETE 走索引，避免全表扫描加锁
4. **业务允许时降低隔离级别**：RC 级别普通搜索扫描不加间隙锁，可减少范围锁冲突（但外键检查与唯一键冲突检查仍可能涉及间隙锁）

---

## 看到什么就先想到这类

| 关键词/场景 | 联想到 |
|------------|--------|
| "脏读 / 不可重复读 / 幻读" | 四种隔离级别对比表 |
| "InnoDB 默认隔离级别" | RR（可重复读）|
| "如何解决幻读" | MVCC（快照读）+ 间隙锁/临键锁（当前读）|
| "SELECT 为什么不加锁" | 快照读，基于 MVCC 读历史版本 |
| "SELECT FOR UPDATE" | 当前读，加行锁或临键锁 |
| "普通 SELECT 和 FOR UPDATE 结果不一致" | 快照读 vs 当前读，版本不同 |
| "undo log" | 原子性回滚 + MVCC 版本链 |
| "redo log" | 持久性，崩溃恢复 |
| "不走索引为什么像锁表" | WHERE 未命中索引，全表扫描对大量聚簇索引记录及间隙加锁（非自动锁升级为表锁） |
| "间隙锁 / Gap Lock" | 防止幻读，RR 级别，范围查询或不存在记录的等值查询 |
| "死锁" | 循环等待 + wait-for graph 检测 + 回滚代价小的事务 |
| "SHOW ENGINE INNODB STATUS" | 排查死锁、查看锁等待 |
| "DB_TRX_ID / DB_ROLL_PTR" | MVCC 隐藏列，版本链核心 |
| "ReadView / m_ids" | MVCC 快照读的可见性判断 |
| "RC 每次都生成 ReadView" | 不可重复读的根源 |
| "RR 只在第一次生成 ReadView" | 可重复读的实现原理 |

---

## 深度图解

### MVCC 版本链可视化

InnoDB 每行数据维护隐藏字段 `trx_id`（最后修改的事务ID）和 `roll_pointer`（指向 undo log 版本链）。

```mermaid
graph LR
    style R fill:#dbeafe
    style V3 fill:#fef9c3
    style V2 fill:#fef9c3
    style V1 fill:#fef9c3

    R["当前行（最新值）<br/>trx_id=300<br/>name='赵六'"]
    V3["undo log 版本3<br/>trx_id=200<br/>name='张三'"]
    V2["undo log 版本2<br/>trx_id=100<br/>name='李四'"]
    V1["undo log 版本1<br/>trx_id=50<br/>name='王五'"]

    R -->|roll_pointer| V3
    V3 -->|roll_pointer| V2
    V2 -->|roll_pointer| V1
    V1 -->|roll_pointer| NULL
```

**ReadView 可见性判断规则（RR 隔离级别）：**

```mermaid
flowchart TD
    A[读取版本的 trx_id] --> Z{trx_id == creator_trx_id?}
    Z -->|是| C[✅ 可见：自己的写入]
    Z -->|否| B{"trx_id < min_trx_id?"}
    B -->|是| C[✅ 可见：事务已提交]
    B -->|否| D{"trx_id >= max_trx_id?"}
    D -->|是| E[❌ 不可见：事务开启较晚]
    D -->|否| F{"trx_id 在 m_ids 活跃列表中?"}
    F -->|在| G[❌ 不可见：事务尚未提交]
    F -->|不在| H[✅ 可见：事务已提交]
    C --> I[读取该版本数据]
    H --> I
    E --> J[沿 roll_pointer 找下一个版本]
    G --> J
```

> 详见上方 3.4 节 MVCC 快照读部分。

---

### 死锁场景与检测

```mermaid
sequenceDiagram
    participant T1 as 事务T1
    participant RA as 行 row_A
    participant RB as 行 row_B
    participant T2 as 事务T2

    T1->>RA: 加锁（成功）
    T2->>RB: 加锁（成功）
    T1->>RB: 请求加锁 ⏳ 等待T2释放
    T2->>RA: 请求加锁 ⏳ 等待T1释放
    Note over T1,T2: InnoDB 死锁检测（wait-for graph）
    Note over T2: 选代价小的事务回滚
    T2-->>RB: 回滚，释放 row_B
    T1->>RB: 加锁成功 ✅
    T1->>T1: 继续执行并提交
```

**避免死锁的策略：**
- **固定加锁顺序**：所有业务代码按相同顺序申请资源（A→B，不要A→B和B→A混用）
- **缩短事务**：减少事务持有锁的时间，降低锁冲突概率
- **超时设置**：`innodb_lock_wait_timeout`（默认 50s）到期后默认只回滚**当前等待锁的语句**，不会自动回滚整个事务（除非开启 `innodb_rollback_on_timeout=ON`）
- **死锁检测**：`innodb_deadlock_detect=ON`（默认开启），检测到后立即回滚代价最小的事务

---

### Next-Key Lock 区间示意

假设索引列有值 10, 20, 30，InnoDB 在 RR 级别会对查询范围加 Next-Key Lock：

```
(-∞, 10]  (10, 20]  (20, 30]  (30, +∞)
  GAP+REC   GAP+REC   GAP+REC   GAP only

查询 WHERE id = 20（唯一索引）：退化为 Record Lock，只锁记录本身
查询 WHERE id = 20（非唯一索引）：锁 (10, 20] + (20, 30)（防止重复值插入）
查询 WHERE id > 15 AND id < 25：锁 (10, 20] + (20, 30]
```

| 锁类型 | 含义 | 防止 |
|--------|------|------|
| Record Lock | 锁定索引记录本身 | 其他事务修改该行 |
| Gap Lock | 锁定索引记录之间的间隙 | 其他事务在间隙内 INSERT |
| Next-Key Lock | Gap Lock + Record Lock | 幻读 |

> InnoDB 在 RR 级别默认使用 Next-Key Lock。如果查询使用唯一索引等值查询，退化为 Record Lock（无 Gap）。
