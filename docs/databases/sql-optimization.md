---
title: SQL 优化
---

# SQL 优化

## 概念

SQL 优化是指通过分析执行计划、改写查询语句、合理利用索引等手段，降低数据库查询的响应时间和资源消耗的过程。核心目标是减少磁盘 I/O、降低 CPU 开销、避免全表扫描。

---

## 核心原理

### 1. EXPLAIN 各字段详解

`EXPLAIN` 是分析查询执行计划的首要工具，执行后返回一张描述查询步骤的表格。

```sql
EXPLAIN SELECT * FROM orders WHERE user_id = 100;
```

**最关键字段速查表：**

| 字段 | 含义 | 关注点 |
|------|------|--------|
| `type` | 访问类型，性能核心指标 | 越靠左越好，避免 `ALL` |
| `key` | 实际使用的索引 | `NULL` 表示未走索引 |
| `rows` | 估算扫描行数 | 越小越好 |
| `Extra` | 附加执行信息 | 出现 `filesort`/`temporary` 需警惕 |
| `possible_keys` | 可能使用的索引 | 辅助判断索引覆盖情况 |
| `filtered` | 经条件过滤后的行比例(%) | 结合 rows 评估实际扫描量 |

**type 访问类型（性能由高到低）：**

| type | 说明 | 典型场景 |
|------|------|---------|
| `system` | 表只有一行 | 系统表 |
| `const` | 主键/唯一索引等值查询，最多一行 | `WHERE id = 1` |
| `eq_ref` | 联表时被驱动表走主键/唯一索引 | `JOIN ON a.id = b.id` |
| `ref` | 非唯一索引等值查询 | `WHERE user_id = 100` |
| `range` | 索引范围扫描 | `WHERE age BETWEEN 20 AND 30` |
| `index` | 全索引扫描（比全表扫描略好） | 覆盖索引但无 WHERE 过滤 |
| `ALL` | 全表扫描，性能最差 | 无索引可用 |

**Extra 常见值含义：**

| Extra 值 | 含义 | 是否需要优化 |
|----------|------|------------|
| `Using index` | 覆盖索引，无需回表 | 理想状态 |
| `Using where` | 在存储引擎层过滤后再由 Server 层过滤 | 通常正常 |
| `Using filesort` | 无法利用索引排序，需额外排序操作 | 需优化 |
| `Using temporary` | 使用临时表（常见于 GROUP BY、ORDER BY） | 需优化 |
| `Using index condition` | 索引下推（ICP），减少回表次数 | 正常 |

---

### 2. 慢查询日志

**开启慢查询日志（MySQL）：**

```sql
-- 查看当前状态
SHOW VARIABLES LIKE 'slow_query_log%';
SHOW VARIABLES LIKE 'long_query_time';

-- 动态开启（重启失效，建议写入 my.cnf）
SET GLOBAL slow_query_log = ON;
SET GLOBAL long_query_time = 1;           -- 超过 1 秒记录
SET GLOBAL slow_query_log_file = '/var/log/mysql/slow.log';

-- 同时记录未走索引的查询
SET GLOBAL log_queries_not_using_indexes = ON;
```

**my.cnf 永久配置：**

```ini
[mysqld]
slow_query_log = 1
slow_query_log_file = /var/log/mysql/slow.log
long_query_time = 1
log_queries_not_using_indexes = 1
```

**使用 `mysqldumpslow` 分析日志：**

```bash
# 按平均查询时间排序，显示前 10 条
mysqldumpslow -s at -t 10 /var/log/mysql/slow.log

# 按总时间排序
mysqldumpslow -s t -t 10 /var/log/mysql/slow.log

# 过滤包含特定关键词的慢查询
mysqldumpslow -g "ORDER BY" /var/log/mysql/slow.log
```

---

### 3. 常见 SQL 改写技巧

#### 子查询 → JOIN

子查询在某些情况下会被优化器物化为临时表，改写为 JOIN 可利用索引。

```sql
-- 优化前：子查询
SELECT * FROM orders
WHERE user_id IN (SELECT id FROM users WHERE status = 'active');

-- 优化后：JOIN
SELECT o.* FROM orders o
INNER JOIN users u ON o.user_id = u.id
WHERE u.status = 'active';
```

#### OR → UNION ALL

`OR` 连接不同列时，可以评估拆成两个索引扫描，但 `UNION ALL` 不去重，必须使两个分支互斥，否则同时满足条件的记录会返回两次。是否更快需要通过执行计划和实际数据验证。

```sql
-- 优化前
SELECT * FROM users WHERE name = 'Alice' OR email = 'alice@example.com';

-- 等价改写：第二个分支排除第一个分支已返回的记录
SELECT * FROM users WHERE name = 'Alice'
UNION ALL
SELECT * FROM users
WHERE email = 'alice@example.com'
    AND (name <> 'Alice' OR name IS NULL);
```

`name IS NULL` 不能省略：SQL 的 NULL 比较结果为 UNKNOWN，单写 `name <> 'Alice'` 会漏掉姓名为空但邮箱匹配的记录。也可以评估 `UNION` 去重，但它按整个投影行去重；只有投影保留唯一键等条件成立时，才不会误合并原本不同的记录。

#### 深分页优化

`LIMIT 100000, 10` 会扫描并丢弃前 10 万行，代价极高。

```sql
-- 优化前：深分页，性能随偏移量线性下降
SELECT * FROM orders ORDER BY id LIMIT 100000, 10;

-- 优化方案一：延迟关联（Deferred Join）
-- 先用覆盖索引定位主键，再回表取完整数据
SELECT o.* FROM orders o
INNER JOIN (
    SELECT id FROM orders ORDER BY id LIMIT 100000, 10
) t ON o.id = t.id;

-- 优化方案二：游标分页（需记录上次最大 ID）
-- 要求前端传入上一页最后一条记录的 ID
SELECT * FROM orders WHERE id > 100000 ORDER BY id LIMIT 10;
```

#### NOT IN → NOT EXISTS / LEFT JOIN IS NULL：先检查 NULL

以下三种写法在 **`orders.user_id` 和 `blacklist.id` 都有 NOT NULL 约束**时等价。不能仅为了性能就改变 NULL 的业务语义，也不存在某种写法对所有数据分布都最快的保证。

```sql
-- 前提：orders.user_id、blacklist.id 均为 NOT NULL
SELECT * FROM orders WHERE user_id NOT IN (SELECT id FROM blacklist);

-- 等价方案一：NOT EXISTS
SELECT * FROM orders o
WHERE NOT EXISTS (SELECT 1 FROM blacklist b WHERE b.id = o.user_id);

-- 等价方案二：LEFT JOIN IS NULL
SELECT o.* FROM orders o
LEFT JOIN blacklist b ON o.user_id = b.id
WHERE b.id IS NULL;
```

若字段允许 NULL，三种朴素写法的行为不同：

| 情况 | 原始 NOT IN | 上面的朴素反连接 |
|------|------|------|
| 黑名单含 NULL，订单用户未匹配 | UNKNOWN，被 WHERE 排除 | 返回该订单 |
| 订单 user_id 为 NULL，黑名单非空 | UNKNOWN，被 WHERE 排除 | 返回该订单 |
| 黑名单为空 | 返回所有订单，包括 user_id 为 NULL 的订单 | 返回所有订单 |

需要**保留原始 NOT IN 在 WHERE 中的筛选结果**时，可用下面的 NULL 感知写法；如果业务实际需要“只排除匹配用户”，则是语义调整，应单独确认，而不是称为等价优化。

```sql
SELECT * FROM orders o
WHERE NOT EXISTS (
    SELECT 1 FROM blacklist b
    WHERE b.id = o.user_id
       OR b.id IS NULL
       OR o.user_id IS NULL
);
```

该写法也保留空黑名单的行为：子查询没有任何行，所以 NULL 用户仍被返回。新增条件可能影响索引使用，先验证结果一致，再比较执行计划。

#### SELECT * → 指定列

- 避免传输不必要的数据，减少网络开销
- 有机会触发**覆盖索引**（Extra: Using index），避免回表

```sql
-- 优化前
SELECT * FROM users WHERE status = 'active';

-- 优化后（假设有联合索引 (status, id, name)）
SELECT id, name FROM users WHERE status = 'active';
-- Extra: Using index，无需回表
```

---

### 4. JOIN 算法

| 算法 | 原理 | 适用场景 |
|------|------|---------|
| **Nested Loop Join (NLJ)** | 驱动表每行去被驱动表通过索引查找 | 被驱动表有索引，小结果集 |
| **Block Nested Loop (BNL)** | 驱动表分批放入 join_buffer，批量与被驱动表匹配 | MySQL 8.0.18 之前被驱动表无索引时的降级方案 |
| **Hash Join (8.0.18+)** | 对较小输入端建哈希表，另一端探测匹配；MySQL 8.0.20+ 已用 Hash Join 替代等值连接的 BNL | 大表等值 JOIN、关联列无索引或索引过滤度低的场景 |

```sql
-- 查看 join_buffer_size（Hash Join 内存预算也受该参数影响）
SHOW VARIABLES LIKE 'join_buffer_size';

-- 优化原则：优先用过滤后结果集小的表驱动大表；高选择性等值关联一般建议加索引
-- MySQL 8.0.18+ 无索引等值 JOIN 会优先走 Hash Join（EXPLAIN FORMAT=TREE 可见）
EXPLAIN FORMAT=TREE SELECT * FROM a JOIN b ON a.id = b.a_id;
```

> **注意优化器成本判断**：并不是出现 `ALL`（全表扫描）或 `Using filesort` 就一定不合理。对于**行数很少的小表**、或者过滤后命中比例很高的查询，全表顺序扫描或小结果集在 `sort_buffer` 中的内存排序，成本往往反而低于走二级索引加大量随机回表。判断是否需要优化，应结合 `EXPLAIN ANALYZE` 实际耗时、扫描行数与是否落盘排序综合评估。

---

### 5. ORDER BY 优化

MySQL 有两种排序模式：

| 模式 | 触发条件 | 说明 |
|------|---------|------|
| **全字段排序** | sort_buffer 足够 | 将所有需要的列放入 sort_buffer 排序，直接返回 |
| **rowid 排序** | 单行数据量超过 `max_length_for_sort_data` | 只排序主键，排完再回表取数据 |

**利用索引排序（最优）：**

```sql
-- 联合索引 (user_id, create_time)
-- 以下查询可利用索引顺序，避免 filesort
SELECT id, amount FROM orders
WHERE user_id = 100
ORDER BY create_time DESC
LIMIT 10;
-- Extra: Using index condition（无 filesort）

-- 以下会产生 filesort（排序方向不一致）
SELECT id, amount FROM orders
WHERE user_id = 100
ORDER BY user_id ASC, create_time DESC;
```

**避免 filesort 的原则：**
- ORDER BY 的列与 WHERE 等值条件共同构成最左前缀索引
- 多列排序方向必须一致（同为 ASC 或同为 DESC）

---

### 6. GROUP BY 优化

| 扫描类型 | 说明 | 触发条件 |
|----------|------|---------|
| **松散索引扫描 (Loose Index Scan)** | 只读取每个分组中满足条件的部分索引条目，效率高 | GROUP BY 列是索引前缀，且使用 MIN/MAX 等聚合 |
| **紧凑索引扫描 (Tight Index Scan)** | 扫描整个索引范围，按分组聚合 | GROUP BY 列是索引但不满足松散扫描条件 |

```sql
-- 联合索引 (status, age)
-- 松散索引扫描：Extra 中显示 Using index for group-by
SELECT status, MAX(age) FROM users GROUP BY status;

-- 无法利用索引时会产生 Using temporary; Using filesort
-- 优化：给 GROUP BY 涉及的列加索引，或调大 tmp_table_size
```

---

### 7. COUNT(*) vs COUNT(1) vs COUNT(column)

| 写法 | 含义 | 是否忽略 NULL | 性能 |
|------|------|--------------|------|
| `COUNT(*)` | 统计所有行数（包含 NULL） | 不忽略 | 最优（优化器专门优化） |
| `COUNT(1)` | 与 COUNT(*) 等价 | 不忽略 | 与 COUNT(*) 相同 |
| `COUNT(column)` | 统计该列非 NULL 的行数 | 忽略 NULL | 略慢（需判断 NULL） |

**本质区别：**
- `COUNT(*)` 和 `COUNT(1)` 在 InnoDB 中完全等价，优化器会自动选择最小的索引进行全索引扫描
- `COUNT(column)` 语义不同，当列含 NULL 时结果会小于总行数
- MyISAM 的 `COUNT(*)` 直接读取元数据，O(1)；InnoDB 需扫描

```sql
-- 推荐写法：语义最明确，性能最优
SELECT COUNT(*) FROM orders WHERE status = 'paid';

-- 统计非 NULL 值（注意语义差异）
SELECT COUNT(remark) FROM orders;  -- remark 为 NULL 的行不计入
```

---

## 索引下推 ICP / 覆盖索引 / MRR — 三大优化器加速器

**高频追问**："EXPLAIN 里 Extra 出现 Using index condition / Using index / Using MRR 是什么意思？"——理解它们能直接把执行计划和存储引擎 I/O 行为对应起来。

### 1. Using index — 覆盖索引（Covering Index）

**定义**：查询只需要的字段**全部在索引里**，**不回表**就能拿到结果。

```sql
-- 索引：idx_user_status_amount (user_id, status, amount)

-- ❌ 走二级索引 + 回表
SELECT * FROM orders WHERE user_id = 100 AND status = 'paid';

-- ✅ 覆盖索引，Extra: Using index（不回表）
SELECT user_id, status, amount FROM orders WHERE user_id = 100 AND status = 'paid';
```

::: tip 💡 实战价值

> 覆盖索引省去了“二级索引 → 主键 → 聚簇索引”的二次回表，在二级索引命中行较多或表宽较大时能显著减少随机页读。优化 `SELECT *` 慢查询的常见手段是：**只列出实际需要的字段 + 设计能覆盖高频查询的联合索引**。

:::

### 2. Using index condition — 索引下推 ICP（MySQL 5.6+）

**定义**：把 WHERE 条件中**能用索引判断的部分**下推到存储引擎层过滤，**减少回表次数**。

```sql
-- 索引：idx_name_age (name, age)
-- SQL: SELECT * FROM users WHERE name LIKE '张%' AND age = 25;
```

**没有 ICP（5.5 之前）**：
```
存储引擎 → 按 name LIKE '张%' 取出所有匹配的索引记录 → 全部回表 → Server 层再过滤 age=25
```
假如有 1000 个"张姓"用户，回表 1000 次。

**有 ICP（5.6+）**：
```
存储引擎 → 按 name LIKE '张%' 过滤 → 在引擎层用 age=25 再过滤 → 只回表满足条件的 50 个
```
在这个数据分布下，回表次数从 1000 次降为 50 次（实际收益取决于前导列与非前导列的过滤比例）。

| 触发条件 | 必须满足 |
|---------|---------|
| 使用**联合索引**或**前缀索引** | ✅ |
| WHERE 条件中**非前导列**能用索引判断 | ✅（如 `age` 在 `(name, age)` 中是第 2 列）|
| 不能用于聚簇索引（主键索引）| ❌ |
| `optimizer_switch='index_condition_pushdown=on'`（默认开）| ✅ |

### 3. Using MRR — Multi-Range Read（MySQL 5.6+）

**问题**：范围扫描时，按二级索引顺序回表 → 主键随机 I/O，性能差。

**MRR 思路**：先把二级索引的**主键 ID 攒一批 + 排序**，再按主键顺序去聚簇索引取数据 → 变随机 I/O 为顺序 I/O。

```sql
-- 索引：idx_age (age)
EXPLAIN SELECT * FROM users WHERE age BETWEEN 20 AND 30;
-- Extra: Using index condition; Using MRR
```

**开启方法**：`SET optimizer_switch='mrr=on,mrr_cost_based=off';`（默认基于代价判断，可能不启用）。

::: warning ⚠️ MRR 实战注意

> MRR 在 SSD 上**收益不大**（SSD 随机 I/O 远强于机械盘），主要给 HDD 或大范围冷数据回表使用；MySQL 8.0 默认基于代价模型决策，不一定主动启用。

:::

### 4. 三个加速器对比速查

| Extra 字段 | 中文名 | 触发条件 | 机制与优化判断 |
|-----------|-------|---------|---------|
| **Using index** | 覆盖索引 | 查询字段全在索引中 | 省去回表，读放大最低 |
| **Using index condition** | 索引下推 ICP | 联合索引非前导列在 WHERE | 引擎层提前过滤，减少无效回表 |
| **Using MRR** | Multi-Range Read | 二级索引范围扫描 | 回表前按主键排序，HDD 上减少随机寻道，SSD 收益有限 |
| **Using where** | Server 层过滤 | 存在无法仅靠索引完全判定的条件 | 常见且未必异常，结合 `rows`/`filtered` 评估 |
| **Using filesort** | 文件排序 | ORDER BY 未复用索引顺序 | 小结果集内存排序可接受；大数据量或落盘排序需优化 |
| **Using temporary** | 用临时表 | GROUP BY / DISTINCT 需建中间表 | 小临时表在内存中开销可控；落盘临时表需重点优化 |

---

## 慢 SQL 实战 5 大场景 — 真实生产案例

### 场景 1：深分页（LIMIT 10000000, 10）— 经典杀手

先区分两种深分页慢的根因：
- 按**聚簇主键**排序（`SELECT * FROM orders ORDER BY id LIMIT 10000000, 10`）时，本身就在聚簇索引上扫描，**并不存在“回表 1000 万次”**，慢是因为需要读取并丢弃 1000 万行完整记录（行越宽，扫描的数据页越多）。
- 按**二级索引**排序并查全列（例如有索引 `idx_status_time (status, created_at)`，执行 `SELECT * FROM orders WHERE status = 1 ORDER BY created_at DESC LIMIT 10000000, 10`）时，才会出现大量**二级索引回表**后又被丢弃的问题。

```sql
-- ❌ 慢：走二级索引 (status, created_at) 扫描并大量回表后丢弃前 1000 万行
SELECT * FROM orders
WHERE status = 1
ORDER BY created_at DESC, id DESC
LIMIT 10000000, 10;

-- ✅ 方案 1：游标分页（用上一页最后一条记录的 (created_at, id) 作为复合游标，避免相同时间戳漏行）
SELECT * FROM orders
WHERE status = 1
  AND (created_at < '2026-06-06 12:00:00'
       OR (created_at = '2026-06-06 12:00:00' AND id < 98765432))
ORDER BY created_at DESC, id DESC
LIMIT 10;

-- ✅ 方案 2：延迟关联（派生表 JOIN；注意 MySQL 不支持 IN (SELECT ... LIMIT ...) 语法！）
SELECT o.* FROM orders o
INNER JOIN (
    SELECT id FROM orders
    WHERE status = 1
    ORDER BY created_at DESC, id DESC
    LIMIT 10000000, 10
) t ON o.id = t.id
ORDER BY o.created_at DESC, o.id DESC;
```

> **两个易错点**：① MySQL 明确不支持 `WHERE id IN (SELECT id FROM ... LIMIT ...)`（报错 `ERROR 1235`），延迟关联必须写成**派生表 `INNER JOIN`**；② 派生表 JOIN 后的外层查询**必须显式补上 `ORDER BY`**，否则无法保证返回顺序。

### 场景 2：索引失效 7 大坑

| 坑 | 反例 | 修正 |
|----|------|------|
| **函数操作索引列** | `WHERE DATE(create_time)='2026-06-06'` | `WHERE create_time >= '2026-06-06' AND create_time < '2026-06-07'` |
| **隐式类型转换** | `WHERE phone = 13800000000`（phone 是 VARCHAR）| `WHERE phone = '13800000000'` |
| **前缀通配** | `WHERE name LIKE '%张'` | 改用全文索引或反向存储 |
| **OR 条件部分无索引** | `WHERE a=1 OR b=2`（b 无索引）| 给 b 建索引或拆 UNION |
| **联合索引违反最左前缀** | 索引 `(a,b,c)` 但 `WHERE b=1` | 调整索引顺序或 SQL |
| **NOT IN / != / <>** | `WHERE status != 'paid'` | 先检查 NULL、状态全集与选择性；不能用不完整的 IN 列表替换，也不一定失效 |
| **`IS NOT NULL`** | 不一定走索引（看选择性）| 业务允许的话改为非 NULL 列 + 默认值 |

### 场景 3：JOIN 慢 — 小表驱动大表 + Hash Join (8.0.18+)

```sql
-- MySQL 8.0.18+ 自动支持 Hash Join（8.0.20+ 在等值连接上取代了 BNL）
EXPLAIN FORMAT=TREE
SELECT * FROM small_table s JOIN large_table l ON s.id = l.sid;
-- 输出: -> Hash join (l.sid = s.id)  cost=1234
```

**优化原则**：
- 小表（过滤后结果集小）做驱动表，大表做被驱动表
- 高并发 OLTP 场景中，被驱动表的 JOIN 列通常应建索引以走 NLJ；无索引时，MySQL 8.0.18+ 会优先走 **Hash Join**（而非旧版 BNL），虽比 BNL 高效但会消耗 `join_buffer_size` 内存，超限时可能落盘

### 场景 4：ORDER BY 走 filesort — 索引排序

```sql
-- 索引：idx_user_time (user_id, create_time)
-- ✅ 索引天然有序，Extra 无 filesort
SELECT * FROM orders WHERE user_id = 100 ORDER BY create_time DESC LIMIT 10;

-- ❌ 排序字段不在索引中，触发 filesort
SELECT * FROM orders WHERE user_id = 100 ORDER BY amount DESC LIMIT 10;
```

**ORDER BY 走索引 3 个条件**：① 排序列在索引中；② WHERE 列 + ORDER BY 列符合最左前缀；③ 排序方向与索引定义一致（MySQL 8.0 支持降序索引后，可为混合排序建对应方向的联合索引）。

### 场景 5：count(*) 优化

```sql
-- 不同写法性能对比（InnoDB）
SELECT COUNT(*)  FROM t;  -- ★ 推荐，优化器会找最小索引扫描
SELECT COUNT(1)  FROM t;  -- 与 COUNT(*) 等价
SELECT COUNT(id) FROM t;  -- 略慢，需判断 id 非空
SELECT COUNT(col) FROM t; -- 最慢，需判断 col 非空（且语义不同）

-- 大表 count 优化方案：
-- 1. 估算值（够用即可）：SHOW TABLE STATUS LIKE 't';
-- 2. 维护单独的计数表 + 事务更新
-- 3. Redis 单独计数（容忍少量误差）
```

::: warning ⚠️ MyISAM vs InnoDB count(*)

> **MyISAM**：表级别维护 row 数，`COUNT(*)` O(1)；
> **InnoDB**：因 MVCC 不同事务看到的行数不同，必须实时扫描，所以 InnoDB 大表 `COUNT(*)` 慢。

:::

### 慢 SQL 排查思路与条件变化追问

慢 SQL 排查按“**定位 → 执行计划分析 → 针对性改写/加索引 → 架构兜底**”推进：先通过慢查询日志或 `performance_schema` 定位高耗时/高扫描量 SQL，再用 `EXPLAIN` / `EXPLAIN ANALYZE` 核对 `type`、`key`、`key_len`、`rows` 与 `Extra`，最后判断是否通过覆盖索引、ICP、改写深分页/排序/JOIN 解决。

**条件变化追问：**
- **如果一张表只有 500 行，`EXPLAIN` 显示 `type=ALL` 或 `Using filesort`，还需要强行加索引消除吗？** 通常不需要。小表全表扫和内存排序的代价可能低于走二级索引再回表，强制加索引反而增加写入维护开销。
- **如果执行计划原本走索引，某天突然变慢走全表扫描了怎么办？** 先检查数据分布倾斜与统计信息是否过期（`ANALYZE TABLE`），再排查是否发生了参数类型变化引发隐式转换、或筛选比例升高导致优化器主动放弃二级索引。

---

## 面试常问 & 怎么答

**Q1: 如何定位和优化慢查询？**

> 分三步走：定位 → 分析 → 优化。
>
> **定位**：开启慢查询日志（`slow_query_log=ON`，`long_query_time=1`），用 `mysqldumpslow` 按总耗时排序，找出 Top N 慢语句。也可用 `performance_schema` 或 `pt-query-digest` 做更细粒度分析。
>
> **分析**：对慢语句执行 `EXPLAIN`，重点看 `type`（是否全表扫描）、`key`（是否走索引）、`rows`（扫描行数）、`Extra`（是否出现 filesort/temporary）。
>
> **优化**：根据分析结果对症下药——缺索引就加索引，有索引没走就检查是否触发了索引失效（函数操作、隐式转换、前缀通配符等）；查询写法有问题就改写（子查询转 JOIN、深分页转游标等）；若是热点数据可引入缓存层。

---

**Q2: EXPLAIN 结果中最关键的字段是哪些？怎么看？**

> 最关键的三个字段是 **type**、**key**、**Extra**。
>
> - `type` 代表访问方式，性能从高到低：`const > eq_ref > ref > range > index > ALL`。生产环境中应至少达到 `ref` 或 `range`，出现 `ALL` 即全表扫描，必须优化。
> - `key` 显示实际使用的索引，为 `NULL` 说明没有走索引。还要结合 `key_len` 判断联合索引是否完整生效。
> - `Extra` 中出现 `Using filesort` 说明排序无法利用索引，出现 `Using temporary` 说明使用了临时表，两者都是性能警告信号，需要针对性优化。`Using index` 则是理想状态，表示覆盖索引命中，无回表操作。

---

**Q3: 深分页（LIMIT 大偏移）为什么慢？怎么优化？**

> **为什么慢**：`LIMIT offset, size` 的实现并非跳过 offset 行，而是先扫描并读取前 `offset + size` 行，然后丢弃前 offset 行，只返回最后 size 行。当 offset 为 10 万时，实际扫描了 10 万零 10 行，且每行可能涉及回表操作，代价极高。
>
> **两种优化方案**：
>
> 1. **延迟关联**：先用覆盖索引（只扫描索引树，无回表）定位目标页的主键集合，再用主键回表取完整数据。
>    ```sql
>    SELECT o.* FROM orders o
>    INNER JOIN (SELECT id FROM orders ORDER BY id LIMIT 100000, 10) t
>    ON o.id = t.id;
>    ```
>
> 2. **游标分页（推荐）**：记录上一页最后一条记录的 ID，下次查询直接从该 ID 之后开始，彻底避免大偏移。
>    ```sql
>    -- 前端记住上次返回的最大 id（如 last_id = 100000）
>    SELECT * FROM orders WHERE id > 100000 ORDER BY id LIMIT 10;
>    ```
>    游标分页的局限是不支持随机跳页，适合无限滚动、下一页等场景。

---

## 看到什么就先想到这类

| 触发信号 | 第一反应 |
|----------|---------|
| 查询响应慢、接口超时 | 慢查询日志 + EXPLAIN 分析，先看 type 和 key |
| EXPLAIN 的 type 是 ALL | 缺索引，或索引失效（函数/隐式转换/前缀%） |
| Extra 出现 Using filesort | ORDER BY 列未走索引，考虑建联合索引或调整排序列顺序 |
| Extra 出现 Using temporary | GROUP BY / ORDER BY 产生临时表，检查索引覆盖情况 |
| 分页接口越翻越慢 | 深分页问题，延迟关联或游标分页 |
| 大表 JOIN 无索引 | Block Nested Loop 或 Hash Join 降级，务必给关联字段加索引 |
| `NOT IN` + 子查询 | 先验证两侧 NULL 约束与空集语义，再比较等价反连接的执行计划 |
| `COUNT(column)` 结果异常 | 检查列是否含 NULL，考虑改用 `COUNT(*)` |

---

## 深度图解与高频面试题

### EXPLAIN 输出字段全解析

执行 `EXPLAIN SELECT ...` 后重点关注以下字段：

| 字段 | 含义 | 好 → 差 |
|------|------|---------|
| **type** | 访问类型（最重要） | system > const > eq_ref > **ref** > range > index > **ALL（需优化）** |
| **key** | 实际使用的索引 | 有值（命中索引）> NULL（未命中，需检查） |
| **rows** | 估算扫描行数 | 越小越好，与实际差距大时考虑 ANALYZE TABLE |
| **Extra** | 额外执行信息 | `Using index`（覆盖索引✅）> `Using where` > `Using filesort`（❌）> `Using temporary`（❌最差） |

**type 字段含义速查：**

| type值 | 含义 | 触发示例 |
|--------|------|---------|
| const | 主键/唯一索引等值查询，最多 1 行 | `WHERE id = 1` |
| eq_ref | 联表时主键/唯一索引匹配 | `JOIN ON 主键` |
| ref | 非唯一索引等值查询 | `WHERE status = 1`（有索引） |
| range | 索引范围扫描 | `WHERE id BETWEEN 1 AND 100` |
| index | 全索引扫描（比 ALL 少 I/O） | 覆盖索引但需全扫 |
| ALL | 全表扫描 | 无可用索引（小表或高命中比场景除外） |

**Extra 关键值解读：**
- `Using index`：覆盖索引，无需回表，最优
- `Using filesort`：无法用索引排序，需额外排序步骤（小结果集内存排序可接受，大结果集考虑加索引）
- `Using temporary`：用临时表（常见于 GROUP BY、DISTINCT），大数据量或落盘时需优化
- `Using join buffer`：JOIN 时被驱动表无索引，用缓冲区（MySQL 8.0.18+ 等值连接优先用 Hash Join）

---

### 大表分页深翻页优化

```sql
-- ❌ 原始写法：MySQL 扫描并回表 100020 行后丢弃前 100000 行
SELECT id, title, created_at FROM articles
ORDER BY created_at DESC, id DESC LIMIT 100000, 20;

-- ✅ 方案1：游标法（补齐唯一键 id 作为 tie-breaker，避免相同 created_at 漏行或重复）
-- 需配合联合索引 INDEX(created_at, id)
SELECT id, title, created_at FROM articles
WHERE (created_at, id) < ('2024-01-01 12:00:00', 12345)
ORDER BY created_at DESC, id DESC LIMIT 20;

-- ✅ 方案2：覆盖索引派生表 JOIN（先用索引定位 ID，再回表；外层显式 ORDER BY 保证最终顺序）
SELECT a.* FROM articles a
INNER JOIN (
    SELECT id FROM articles
    ORDER BY created_at DESC, id DESC LIMIT 100000, 20
) t ON a.id = t.id
ORDER BY a.created_at DESC, a.id DESC;
-- 子查询只走覆盖索引 (created_at, id)，大幅减少回表 IO
```

---

### 高频面试Q&A

**Q: count(\*)、count(1)、count(主键)、count(列名) 有什么区别？**

A: 从快到慢：`count(*)` ≈ `count(1)` > `count(主键)` > `count(列名)`。具体：`count(*)` 是SQL标准，MySQL 8.0已优化，InnoDB会走最小的二级索引统计，不取具体列值；`count(1)` 与之等价；`count(主键)` 需取主键值判断非NULL，略慢；`count(列名)` 只统计该列非NULL的行数，语义不同，且无法走部分优化。建议统一使用 `count(*)`。

**Q: 如何定位慢SQL并优化？**

A: 三步走：① **开启慢查询日志**——`slow_query_log=ON, long_query_time=1`，记录超过阈值的SQL，用 `mysqldumpslow` 分析Top慢查询；② **EXPLAIN 分析执行计划**——重点看 type（是否ALL）、key（是否命中索引）、Extra（是否有filesort/temporary）；③ **针对性优化**——type=ALL则加索引，filesort则给ORDER BY列加索引，大结果集则考虑分页或分表。常见优化方向：消除全表扫描、避免函数操作索引列、使用覆盖索引、拆分大事务。

**Q: 为什么不建议使用 `SELECT *`？**

A: 四个原因：① **无法使用覆盖索引**——`SELECT *` 总需要回表读完整行，而指定列查询可能命中覆盖索引避免回表；② **网络传输浪费**——返回不必要的列增加带宽和序列化开销；③ **binlog膨胀**——ROW格式下UPDATE的前后镜像包含所有字段，binlog文件更大影响主从同步；④ **维护风险**——表结构增加字段后，应用层反序列化可能出错。

**Q: 一条SQL执行很慢有哪些可能原因？**

A: 分两种情况：**偶发性慢**——① 等锁（`SHOW PROCESSLIST` 看 Waiting for lock）；② InnoDB刷脏页（buffer pool脏页比例过高触发强制刷盘）。**持续性慢**——① 未命中索引（EXPLAIN type=ALL）；② 索引失效（函数操作/隐式类型转换/like前缀通配）；③ 数据量太大（需分表）；④ 返回数据量太大（需分页）；⑤ JOIN顺序不当（应让小结果集驱动大表）；⑥ 锁等待（高并发下行锁冲突）。
