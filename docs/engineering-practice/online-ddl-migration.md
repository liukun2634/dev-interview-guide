---
title: 在线数据库变更与平滑迁移
---

# 在线数据库变更与平滑迁移

生产数据库变更（DDL 与数据迁移）最危险的错觉是“测试环境只跑了 0.2 秒”或“MySQL 8.0 支持 Online DDL 所以不锁表”。大表变更涉及元数据锁队列、存储引擎重建、主从复制延迟以及应用新旧版本并存期的兼容性，任何一环失控都会把一次普通加字段演变成全站雪崩。

## 一、为什么“在线 DDL”依然会导致全站故障

MySQL 从 5.5 引入 **Metadata Lock（MDL，元数据锁）** 用于保护表结构在事务执行期间不被并发修改：
- 所有普通 `SELECT`、`INSERT`、`UPDATE`、`DELETE` 在语句开始时自动获取 **`MDL_SHARED_READ` / `MDL_SHARED_WRITE`**，直到**整个事务提交或回滚**才释放（不是语句结束就释放）。
- 任何 `ALTER TABLE`、`DROP TABLE` 等 DDL 操作在开始准备和最终提交阶段，都必须获取排他的 **`MDL_EXCLUSIVE`**。

**MDL 锁队列级联雪崩**：虽然 `MDL_SHARED` 之间互不阻塞，但一旦有一个等待获取 `MDL_EXCLUSIVE` 的 DDL 排在锁队列中，出于防饿死策略，**之后所有新到达的 `MDL_SHARED`（普通读写）全部会被阻塞在 DDL 后面**。哪怕只有一条慢查询或一个忘记提交的空闲事务（`Sleep` 状态但事务未关闭），就足以让整张核心表完全不可用，并在数秒内耗尽应用连接池。

```mermaid
sequenceDiagram
  participant Q1 as 连接1：慢查询或未提交长事务
  participant DB as MySQL MDL 锁管理器
  participant DDL as 连接2：ALTER TABLE（即使 INSTANT）
  participant APP as 连接3..N：高频业务读写

  Q1->>DB: 执行 SELECT（事务未提交）
  DB-->>Q1: 授予 MDL_SHARED_READ
  DDL->>DB: 请求 MDL_EXCLUSIVE
  Note over DB,DDL: 与连接1冲突，DDL 进入等待队列（Waiting for table metadata lock）
  APP->>DB: 发起普通 SELECT / UPDATE
  Note over DB,APP: 排在 MDL_EXCLUSIVE 之后，全部阻塞！
  Note over APP: 业务连接池在数秒内打满，全站接口超时雪崩
  Q1->>DB: COMMIT / 被 KILL
  DB-->>DDL: 授予 MDL_EXCLUSIVE 并快速完成
  DB-->>APP: 依次放行积压请求（可能引发瞬间 CPU/IOPS 尖刺）
```

### 应急止血与前置防护

1. **快速定位持锁者与等待链**：通过 `SHOW FULL PROCESSLIST` 看到大量 `Waiting for table metadata lock` 时，查询 `performance_schema.metadata_locks`（MySQL 5.7+）与 `information_schema.innodb_trx` 关联出具体阻塞线程 ID 与事务持续时间。
2. **止血顺序**：优先 **`KILL` 正在等待锁的 DDL 连接**——DDL 一旦退出等待队列，后续积压的数百条业务读写会瞬间恢复；随后再评估持锁长查询是否需要终止，避免盲目杀业务事务引发更复杂回滚（锁机制细节见 [事务与锁机制](../databases/transaction-lock)）。
3. **强制会话超时**：执行任何 DDL 前必须设置 `SET SESSION lock_wait_timeout = 5;`，如果 5 秒内拿不到 MDL 则直接放弃并报错退出，由变更脚本在退避后重试，绝不允许 DDL 无限挂在队列上拖垮业务。

## 二、MySQL 与 PostgreSQL 原生 DDL 算法边界

### 1. MySQL 8.0+：`INSTANT`、`INPLACE` 与 `COPY`

| 算法 | 底层机制 | 是否重建表 | 并发 DML | 典型适用场景与关键限制 |
|------|----------|------------|----------|------------------------|
| `INSTANT` | 仅修改数据字典元数据，毫秒级完成 | 否 | 允许（仍需短暂 `MDL_EXCLUSIVE`） | 8.0.12 支持表尾加列；8.0.29 支持任意位置加列/删列；**单表最多累计 64 次行版本（Row Version）**，超限后必须重建表否则报错 |
| `INPLACE` | InnoDB 引擎内部完成，通过 Row Log 记录期间并发变更 | 视操作而定（加索引不重建，改列顺序/重建主键需全表重建） | `LOCK=NONE` 时允许；部分操作仅支持 `LOCK=SHARED` | 新增二级索引、修改列默认值、在同长度字节区间扩容 `VARCHAR`；准备与提交两阶段仍短暂持 `MDL_EXCLUSIVE` |
| `COPY` | Server 层建临时表并逐行拷贝数据 | 是 | **阻塞所有写操作**（`LOCK=SHARED`） | 修改列数据类型、变更字符集、跨字节边界扩容 `VARCHAR` |

**容易踩坑的隐藏退化场景**：
- **`VARCHAR` 长度前缀跨界退化**：InnoDB 中 `VARCHAR` 小于等于 255 **字节**时用 1 字节存长度，大于 255 字节时用 2 字节存长度。在 `utf8mb4`（最多 4 字节/字符）下，将 `VARCHAR(50)`（200 字节）扩容到 `VARCHAR(100)`（400 字节）会跨越 255 字节边界，**无法使用 `INPLACE`，会静默退化为全表锁写的 `COPY`！** 而 `VARCHAR(100)` 扩到 `VARCHAR(200)` 始终大于 255 字节，可使用 `INPLACE`。
- **Row Log 溢出**：大表执行 `INPLACE` 加索引或重建表期间，并发写入产生的变更暂存在 `innodb_online_alter_log_max_size`（默认 128MB）缓冲区，高写入场景下若溢出，DDL 会在运行数十分钟后直接报错 `DB_ONLINE_LOG_TOO_BIG` 回滚。

**工程铁律**：绝不裸写 `ALTER TABLE`，显式声明算法与锁级别，让不符合预期的操作立即失败而非静默锁表：

```sql
SET SESSION lock_wait_timeout = 5;
ALTER TABLE orders
  ADD COLUMN channel_code VARCHAR(32) NOT NULL DEFAULT '',
  ALGORITHM=INSTANT;

-- 加索引明确要求不阻塞读写
ALTER TABLE orders
  ADD INDEX idx_user_created (user_id, created_at),
  ALGORITHM=INPLACE, LOCK=NONE;
```

### 2. PostgreSQL 的 DDL 锁语义与防护

PostgreSQL 多数 `ALTER TABLE` 需要 **`ACCESS EXCLUSIVE`** 锁（阻塞所有读写，且同样存在等待队列级联效应，引擎架构见 [PostgreSQL](../databases/postgresql)）：

- **安全加列**：PG 11+ 执行 `ALTER TABLE t ADD COLUMN c text NOT NULL DEFAULT 'unknown'` 时，常量默认值仅写入系统目录 `pg_attribute.atthasdef/attmissingval`，**无需重写表**；但若默认值为 `volatile` 函数（如 `random()`、`clock_timestamp()`）或修改列类型（如 `int4 -> int8`），会触发全表重写并全程持有 `ACCESS EXCLUSIVE` 锁。
- **在线建索引**：普通 `CREATE INDEX` 会阻塞写操作，生产必须使用 **`CREATE INDEX CONCURRENTLY`**。它通过两次全表扫描避免写锁，但耗时更长且不能放在事务块内执行；如果中途因唯一键冲突或超时失败，会残留一个 **`INVALID`** 状态的无效索引（虽不被查询使用，但仍消耗写维护开销），需先 `DROP INDEX CONCURRENTLY` 清理后再重跑。
- **防级联排队与两阶段加约束**：
  ```sql
  -- 必须设置锁等待超时，避免排队阻塞全表读写
  SET lock_timeout = '2s';

  -- 新增 CHECK 或外键约束拆分为两步：先 NOT VALID（瞬时排他锁），再 VALIDATE（仅持 SHARE UPDATE EXCLUSIVE，不阻塞读写）
  ALTER TABLE orders ADD CONSTRAINT chk_amount_pos CHECK (amount >= 0) NOT VALID;
  ALTER TABLE orders VALIDATE CONSTRAINT chk_amount_pos;
  ```

## 三、外部在线变更工具：`gh-ost` 与 `pt-online-schema-change`

当亿级大表必须执行全表重建（如改列类型、回收大量空洞空间、跨界改字段）时，原生 `INPLACE` 存在三个致命短板：**无法动态限流、无法随时暂停中止、且主库执行完毕后会在从库单线程重放引发漫长复制延迟**（日志复制原理见 [MySQL 日志体系](../databases/mysql-logs)）。生产大表变更普遍采用外部影子表工具，主流代表是 Percona 的 `pt-online-schema-change`（`pt-osc`）与 GitHub 开源的 `gh-ost`。

```mermaid
flowchart LR
  subgraph Origin["原表业务流量"]
    APP["应用服务"] -->|"持续读写"| T1["原表 orders"]
  end

  subgraph Sync["增量变更捕获（二选一）"]
    T1 -->|"pt-osc：同步触发器<br/>AFTER INSERT/UPDATE/DELETE"| T2["影子表 _orders_gho"]
    T1 -->|"写 Row Binlog"| BL["Binlog Stream"]
    BL -->|"gh-ost：伪装从库拉取<br/>异步合并回放"| T2
  end

  subgraph Copy["存量分批拷贝 + 限流"]
    T1 -->|"按主键区间分批<br/>监控 Load / 从库延迟动态限速"| T2
  end

  subgraph Cutover["原子切换"]
    T2 -->|"RENAME TABLE<br/>orders TO _old, _gho TO orders"| NEW["新表上线"]
  end
```

### `pt-osc` 与 `gh-ost` 核心差异

| 维度 | `pt-online-schema-change` | `gh-ost` |
|------|---------------------------|----------|
| 增量同步机制 | 在原表创建 3 个 MySQL 触发器（同步写入影子表） | 伪装成从库连接实例（可连从库读 Binlog），异步解析 Row Binlog 回放 |
| 对主库写入影响 | 较高：每次业务写都在同事务内执行触发器与锁竞争 | 较低：增量应用与业务事务解耦，无触发器锁竞争 |
| 前置条件 | 原表无同名触发器（且 MySQL 5.7 前单表不能有多个同类触发器），有主键或唯一索引 | 要求 `binlog_format=ROW` 且 `binlog_row_image=FULL`，有主键或非空唯一索引 |
| 动态可控性 | 仅支持启动参数设定阈值，运行中不可交互调整 | 支持 Unix Socket / TCP 交互式命令，**运行中随时暂停、调速、动态修改延迟阈值** |
| 外键支持 | 支持通过参数重建子表外键（高风险，需谨慎） | 默认拒绝含外键的表 |
| Cut-over 安全性 | 直接 `RENAME TABLE`，高并发下可能因 MDL 竞争抖动 | 采用“双连接 + 哨兵表锁”两阶段原子切换，可先在从库 `--test-on-replica` 演练 |

### 限流与安全切换机制

- **自动限流（Throttling）**：持续采集主库 `Threads_running`（`--max-load` / `--critical-load`）以及所有业务从库的复制延迟（`--max-lag-millis`，通常设为 1000~1500ms）。指标越界时自动暂停存量拷贝与心跳探测，指标回落后平滑恢复；若触发 `critical-load` 则直接中止迁移并清理影子表。
- **`gh-ost` 原子切换防死锁设计**：主连接先对原表与一张哨兵表执行 `LOCK TABLES orders WRITE, _orders_del WRITE` 挡住新写入并等待 Binlog 队列全部追平，再由第二条连接发起 `RENAME TABLE orders TO _orders_old, _orders_gho TO orders` 进入等待，随后主连接 `DROP TABLE _orders_del` 并释放锁，让 `RENAME` 瞬间抢占并完成切换。若 `RENAME` 超时失败，只需终止第二条连接并解锁，原表零损伤。

## 四、Expand-Contract 零停机架构演进

在线 DDL 工具只解决“表结构物理修改不锁表”，但当变更涉及**修改列名、拆分字段、改变列语义、修改数据类型或跨库迁移**时，应用多实例是滚动发布的，新旧版本代码会在一段时间内**同时读写同一个数据库**。如果直接 `RENAME COLUMN` 或 `DROP COLUMN`，正在运行的旧版 Pod 会瞬间全部报错。

此类破坏性变更必须拆分为 **Expand-Contract（扩展-收缩）** 四个独立发布阶段，确保任意时刻数据库结构同时兼容当前版本与上一个版本的应用：

```mermaid
flowchart TD
  S1["阶段 1：Expand（扩展）<br/>新增兼容列/新表（允许 NULL 或安全默认值）<br/>旧版代码完全无感知"]
  S2["阶段 2：Dual-Write & Backfill（双写与回填）<br/>上线双写代码（写旧+写新，仍读旧）<br/>分批幂等回填历史数据 + 持续对账"]
  S3["阶段 3：Switch Reads（灰度切读）<br/>Feature Flag 逐步切读到新列（1%→10%→100%）<br/>叠加 Shadow Read 对比差异；维持双写"]
  S4["阶段 4：Contract（收缩清理）<br/>先发版移除旧列读写代码并观察<br/>独立窗口物理 DROP 旧列/旧表"]

  S1 --> S2 --> S3 --> S4
  S2 -.->|"回滚：关闭双写/回退应用<br/>旧列始终权威"| S1
  S3 -.->|"回滚：秒级关闭读开关<br/>切回旧列，零数据丢失"| S2
```

### 各阶段工程细节与回滚安全边界

| 阶段 | 当前读来源 | 当前写目标 | 核心工程控制 | 回滚操作与风险 |
|------|------------|------------|--------------|----------------|
| 1. Expand | 旧列 | 旧列 | 新列必须可为空或带默认值，否则旧版应用 `INSERT` 报错 | 直接回滚 DDL 或留空忽略，**零风险** |
| 2. Dual-Write & Backfill | 旧列 | 旧列 + 新列 | 回填脚本按主键区间分批（如 1000 行/批）+ 限流；**幂等保护**（`WHERE new_col IS NULL` 或对比 `updated_at`/版本号，防止陈旧快照覆盖刚发生的双写新值）；全量 Checksum 校验一致 | 回退双写应用，旧列数据完全未受影响，**零数据丢失** |
| 3. Switch Reads | 灰度切至新列 | 旧列 + 新列（或反向双写） | 开启 Shadow Read 异步比对新旧字段返回结果并打点告警；覆盖完整业务周期（含定时批处理、报表、下游 CDC 消费方） | 配置中心关闭 Feature Flag 瞬间切回旧列，因持续双写，**零数据丢失** |
| 4. Contract | 新列 | 新列 | **必须拆成两步**：先上线移除所有旧列引用（确认无 SQL/ORM/BI 依赖），度过回滚窗口后再物理 `DROP COLUMN` | 物理删列前可回退应用；**一旦物理删列即不可逆**，此前需保留逻辑备份或延迟从库 |

**高频遗漏点**：很多团队只检查了核心业务服务的读写，却漏掉了离线数仓同步（Canal/Debezium CDC）、定时对账脚本、管理后台查询以及 `SELECT *` 绑定固定列序的遗留代码。在 Contract 阶段前，应结合慢查询/审计日志与数据库列访问统计确认旧列真正归零。

## 五、生产故障模式与上线前检查清单

### 高频故障与规避策略

1. **复制延迟风暴（Replication Lag Storm）**
   - **现象**：大表回填脚本未做批间休眠，几分钟内产生数十 GB Binlog，读写分离从库延迟飙升至数十分钟，导致用户刚下单查不到订单，甚至触发高可用探测误判主从故障。
   - **对策**：回填严格采用 `WHERE id > ? AND id <= ? LIMIT 1000`（避免大 `OFFSET` 全表扫描），每批提交独立小事务，批间主动检测从库延迟并动态退避。
2. **磁盘空间 2x~2.5x 耗尽**
   - **现象**：100GB 大表做影子表迁移，原以为剩 120GB 够用，结果迁移到 80% 时因同时叠加影子表数据、新增索引、期间暴涨的 Binlog、Undo Log 以及 `tmpdir` 临时排序文件，磁盘 100% 写满导致数据库进入只读或直接宕机。
   - **对策**：迁移前确保数据盘剩余空间至少为**目标表物理体积（含索引）的 2.5 倍**，并单独检查 `tmpdir` 挂载点与 Binlog 过期清理策略。
3. **自增主键与唯一约束冲突**
   - **现象**：在线变更过程中新增唯一索引，但存量数据存在重复记录导致工具报错退出；或在影子表切换后忘记检查新表 `AUTO_INCREMENT` 计数是否追平。
   - **对策**：加唯一索引前先在从库跑分组查重；使用成熟的迁移工具并在 Dry-run 中验证约束与自增值连续性。
4. **外键与触发器引发意外锁表**
   - **现象**：父表执行在线变更时，由于存在物理外键，子表级联检查持锁或 `RENAME` 后外键元数据仍指向 `_old` 表，导致业务插入报外键约束异常。
   - **对策**：高并发在线业务尽量避免物理外键，改由应用层与对账保障引用完整性；存量外键表变更前必须专门演练切换后的 `SHOW CREATE TABLE` 外键指向。

### 变更上线前检查清单（Pre-flight Checklist）

- [ ] **容量评估**：确认目标表行数、物理大小（`information_schema.TABLES`），数据盘与 `tmpdir` 剩余空间 $\ge 2.5 \times$ 表体积。
- [ ] **长事务体检**：变更前检查 `innodb_trx` / `pg_stat_activity`，确认无运行超过数分钟的未提交事务、大报表查询或定时备份任务（如 `mysqldump --single-transaction` 会全程持有表 MDL！）。
- [ ] **锁与算法显式声明**：MySQL 显式指定 `ALGORITHM` 与 `LOCK=NONE` 并设 `lock_wait_timeout`；PostgreSQL 设 `lock_timeout`，索引使用 `CONCURRENTLY`。
- [ ] **兼容性核对**：确认新结构兼容正在运行的旧版应用、灰度新版本以及下游 CDC/报表消费方。
- [ ] **仿真演练（Dry-run）**：在与生产同版本引擎的影子/脱敏库验证语法、执行算法、预计耗时与空间增量。
- [ ] **监控与熔断预案**：提前打开监控大盘（活跃连接数、MDL 等待数、从库延迟、磁盘 IOPS/余量，参见 [监控与可观测性](./monitoring-observability)），明确异常阈值、一键中止命令与回滚步骤。
