---
title: Redis 核心
---

# Redis 核心

## 概念

Redis（Remote Dictionary Server）是一个开源的、基于内存的键值数据库，支持多种数据结构，常用于缓存、消息队列、分布式锁等场景。

**核心特点：**

- **纯内存操作**：数据存储在内存中，读写速度极快（读约 10 万 QPS，写约 8 万 QPS）
- **单线程命令执行**：避免竞态条件，无需加锁
- **丰富的数据结构**：String、List、Hash、Set、Sorted Set 等
- **持久化支持**：RDB 快照 + AOF 日志
- **高可用**：主从复制、哨兵、集群

---

## 核心原理

### 1. 五种基本数据类型与底层数据结构

> **版本演进提示**：Redis 7.0 起全面使用 **`listpack`** 替代旧版 **`ziplist`**（消除 `ziplist` 修改元素长度时可能触发的连锁更新 $O(N^2)$ 风险）；Redis 7.2 起 Set 也新增了针对小字符串集合的 `listpack` 编码。

| 类型 | 底层编码（Redis 7.0+ 为主） | 适用场景 |
|------|----------|----------|
| String | SDS（`int` / `embstr` / `raw`） | 缓存对象、计数器、分布式锁 |
| List | `listpack`（7.0+ 小列表）/ `quicklist`（节点为 `listpack` 的双向链表；7.0 前节点为 `ziplist`） | 消息队列、最新列表、分页 |
| Hash | `listpack`（7.0+ 替代 `ziplist`）/ `hashtable` | 存储对象字段、用户信息 |
| Set | `intset`（纯整数小集合）/ `listpack`（7.2+ 小字符串集合）/ `hashtable` | 去重、交集并集差集、标签系统 |
| Sorted Set | `listpack`（7.0+ 替代 `ziplist`）/ `skiplist` + `hashtable` | 排行榜、带权重队列、范围查询 |

**各结构详解：**

**String — SDS（Simple Dynamic String）**

```
struct sdshdr {
    int len;    // 已使用长度
    int free;   // 剩余空间
    char buf[]; // 字节数组
};
```

- 相比 C 字符串，SDS 记录长度，`strlen` 复杂度为 O(1)
- 预分配空间，减少内存重分配次数
- 二进制安全，可存储任意二进制数据

**List — listpack / quicklist**

- Redis 3.2 起引入 `quicklist`（多个紧凑列表节点组成的双向链表），平衡内存与头尾操作性能
- Redis 7.0 起 `quicklist` 的内部节点从 `ziplist` 升级为 **`listpack`**，且极小列表可直接采用单个 `listpack` 编码，节点大小由 `list-max-listpack-size` 控制

**Hash — listpack / hashtable**

- Redis 7.0+：字段数 ≤ `hash-max-listpack-entries`（默认 512）且键值长度 ≤ `hash-max-listpack-value`（默认 64 字节）时使用 `listpack`（7.0 之前为 `ziplist`）
- 超出阈值自动转为 `hashtable`

**Set — intset / listpack / hashtable**

- 全为整数且数量 ≤ `set-max-intset-entries`（默认 512）时使用 `intset`（有序数组 + 二分查找，内存紧凑）
- Redis 7.2+：非纯整数小集合在满足 `set-max-listpack-entries`（默认 128）与 `set-max-listpack-value`（默认 64 字节）时使用 `listpack`，超出后转为 `hashtable`

**Sorted Set — listpack / skiplist + hashtable**

- Redis 7.0+：元素数 ≤ `zset-max-listpack-entries`（默认 128）且成员长度 ≤ `zset-max-listpack-value`（默认 64 字节）时使用 `listpack`（7.0 之前为 `ziplist`）
- 超出阈值转为 `skiplist`（跳表）+ `hashtable` 的组合
  - `skiplist` 支持按分值范围查询（`ZRANGE`、`ZRANGEBYSCORE`）
  - `hashtable` 支持 O(1) 单点查分值（`ZSCORE`）

#### 高级数据结构：HyperLogLog / Bitmap / GEO（必背场景）

**Redis 不止 5 种基本类型**，这 3 个高级数据结构是面试加分项，能解决"看似超大内存但用极少 KB" 的场景。

##### HyperLogLog：概率基数统计

**场景**：统计 UV（独立访客数）、独立 IP、独立设备数。

```bash
PFADD ip:20260606 1.1.1.1 2.2.2.2 3.3.3.3
PFADD ip:20260606 1.1.1.1                    # 重复添加，基数不变
PFCOUNT ip:20260606                          # 返回估算值: 3

# 多个 key 合并
PFMERGE ip:202606 ip:20260601 ip:20260602 ...
PFCOUNT ip:202606                            # 月度 UV
```

**核心数字**（必背）：

| 维度 | 值 |
|------|---|
| **每个 key 占用** | **最多 12 KB**（不论你存了多少元素！）|
| **统计能力** | 最多 **2^64 个不同元素** |
| **误差** | **约 0.81%**（标准误差）|

::: tip 💡 12 KB 对比 Set 的 GB 级内存

> 用 `SET` 精确保存 1 亿独立 IP 需要 GB 级内存；用 HyperLogLog 最多只需 **12 KB**，只要业务能接受约 0.81% 的标准误差。

:::

##### Bitmap：位图操作（核心是省内存）

**场景**：用户签到、活跃统计、布隆过滤器、权限位。

```bash
# 用户 1 在 6 月 6 日签到（用户ID作key，日期作offset）
SETBIT signin:user:1 5 1           # 第 6 天签到（offset 从 0 开始）

# 查询用户 1 在 6 月 6 日是否签到
GETBIT signin:user:1 5             # → 1

# 统计某用户本月签到天数
BITCOUNT signin:user:1             # → N 天

# 多用户求交集（同时在 A 和 B 日签到的用户）
BITOP AND result signin:20260606 signin:20260607
BITCOUNT result
```

**空间估算**：1 亿用户的"日活" Bitmap = **12.5 MB**（1 亿 bit / 8 = 1.25 千万 byte）。

##### GEO：地理位置（基于 ZSet 实现）

**场景**：附近的人 / 附近商家 / 打车定位。

```bash
# 添加位置
GEOADD shops 116.404 39.915 "故宫"
GEOADD shops 116.397 39.908 "天安门"

# 查询距离
GEODIST shops "故宫" "天安门" km          # → 0.79

# 查附近 5 km 内的商家
GEOSEARCH shops FROMLONLAT 116.4 39.91 BYRADIUS 5 km ASC COUNT 10

# 按矩形范围查
GEOSEARCH shops FROMLONLAT 116.4 39.91 BYBOX 10 10 km ASC
```

**底层原理**：**GeoHash 编码 + ZSet**。
- 经纬度通过 GeoHash 编码为一个 52-bit 整数 score
- 用 ZSet 存储，**地理位置相近的 GeoHash 整数也相近** → ZRANGEBYSCORE 范围查询即可

##### 三大高级数据结构选型

| 需求 | 选什么 | 内存优势 |
|------|------|---------|
| **UV / 去重计数**（允许 1% 误差）| **HyperLogLog** | 12 KB / key |
| **精确去重**（如月活用户列表）| **Set** + Redis Cluster 分片 | 大 |
| **签到 / 在线状态 / 权限位** | **Bitmap** | 1 亿用户 12 MB |
| **布隆过滤器** | **Bitmap + 多 hash**（或 RBloomFilter）| 1 亿元素 120 MB（1% 误差）|
| **附近的人 / 商家** | **GEO** | 基于 ZSet，性能好 |

::: tip 💡 面试金句

> **"用 Set 存 1 亿 UV 要 2GB，HyperLogLog 只要 12KB——这就是为什么大数据 UV 统计永远用 HLL。"**

:::

---

### 2. 持久化机制

#### RDB（Redis Database Snapshot）

RDB 是将某一时刻内存中的数据以二进制快照的形式写入磁盘。

**触发方式：**

- `save`：阻塞主进程，同步写入（生产环境不推荐）
- `bgsave`：fork 一个子进程异步写入，主进程继续处理请求
- 配置自动触发：`save 900 1`（900 秒内有 1 次写操作则触发）

**bgsave 流程：**

```
主进程 --fork--> 子进程
                  |
                  | 遍历内存数据，写入临时 RDB 文件
                  |
                  v
              替换旧 RDB 文件
```

- fork 使用 **Copy-On-Write（COW）** 机制，fork 时不复制内存，只有写操作时才复制对应页面
- 优点：文件紧凑，恢复速度快，适合灾难恢复和备份
- 缺点：两次快照之间的数据可能丢失

#### AOF（Append Only File）

AOF 将每条写命令以文本形式追加到日志文件，重启时重放命令恢复数据。

**三种 fsync 策略：**

| 策略 | 行为 | 性能 | 数据安全性与边界 |
|------|------|------|------------|
| `always` | 每条写命令进入事件循环后同步 fsync | 最慢 | 最高（通常最多丢失当前未完成落盘的一批次命令） |
| `everysec`（默认） | 后台线程每秒触发一次 fsync | 适中 | 正常情况下约丢失 1 秒内数据；**但并非硬性上限**——若磁盘繁忙导致上次 fsync 超过 1 秒，主线程会推迟下一次 fsync（最多延迟至约 2 秒才阻塞写入），若开启 `no-appendfsync-on-rewrite yes` 且正值 rewrite/bgsave，丢失窗口还会更长 |
| `no` | 由操作系统 page cache 决定刷盘时机 | 最快 | 最低，可能丢失较多数据 |

**AOF 重写（Rewrite）与 Redis 7.0+ Multi-Part AOF：**

- AOF 文件会随写入增长，通过 `bgrewriteaof` 压缩冗余命令。
- **Redis 7.0 之前**：单一 AOF 文件重写时，父进程需额外维护 `aof_rewrite_buf`，重写结束后再通过管道/回放合并到新 AOF，带来额外内存占用与主线程拷贝开销。
- **Redis 7.0+ Multi-Part AOF**：将单一 AOF 拆分为三类文件协作管理：
  - **Base AOF**（基础文件）：一次全量快照（RDB 或 AOF 格式）。
  - **Incremental AOF**（增量文件）：重写期间及之后的新写命令直接追加到新的增量文件，无需父进程重写缓冲区来回拷贝。
  - **Manifest 文件**：记录当前生效的 base 与 incremental 文件列表及加载顺序，原子切换生效。

#### 混合持久化（Redis 4.0+）

```
[ RDB 格式的全量数据 ][ AOF 格式的增量命令 ]
        RDB 头                  AOF 尾
```

- 配置：`aof-use-rdb-preamble yes`（在 Redis 7+ Multi-Part AOF 中表现为 base 文件采用 RDB 格式，增量写入落到 incremental AOF）
- 重启时先加载 RDB 部分（速度快），再重放 AOF 部分（数据完整）
- 兼顾恢复速度与数据安全性

#### RDB vs AOF 对比

| 对比维度 | RDB | AOF |
|----------|-----|-----|
| 文件大小 | 小（二进制压缩） | 大（文本命令，7.0+ 分 base + incremental 管理） |
| 恢复速度 | 快 | 慢（需重放命令） |
| 数据完整性 | 低（两次快照间数据可能丢失） | 高（`everysec` 正常约丢 1 秒，磁盘阻塞时可能超过 1 秒） |
| 写性能影响 | 低（异步 fork，但写多时 COW 内存开销大） | 低～中（取决于 fsync 策略） |
| 适用场景 | 备份、容灾 | 数据安全要求更高的场景 |

**如何选择：**

- 对数据安全要求高 → AOF（`everysec` 或 `always`）
- 对恢复速度要求高 → RDB
- 生产推荐 → **混合持久化**（两者兼顾）

#### 持久化配置权衡与边界

::: tip 💡 三种业务场景的配置权衡

| 业务类型 | 推荐配置 | 数据丢失风险说明 |
|---------|---------|------------|
| **纯缓存**（数据可重建）| 关闭 AOF，按需低频 RDB | 宕机后由数据库或下游重建 |
| **半持久化**（容忍秒级丢失）| 混合持久化 + AOF `everysec` | 正常约 1 秒内；磁盘 I/O 阻塞或重写期间可能超过 1 秒 |
| **高可靠性需求**（金融、订单）| 以关系型数据库（WAL 强持久化）作为事实源，Redis 仅作缓存/加速层 | 不依赖 Redis 单机或异步主从承担“零丢失”承诺 |

**为什么不能靠“Redis + DB 双写”承诺零丢失**：单机 Redis 即使配置 `always`，仍受异步主从复制、断电瞬间未完成刷盘等边界限制；而在应用层简单做“Redis + DB 双写”同样存在部分失败、并发覆盖与崩溃中断导致的不一致问题。真正需要强持久与一致性时，应以**支持事务与 WAL 落盘的数据库为唯一事实源（Source of Truth）**，再通过事务性发件箱（Outbox）或 CDC 同步/失效缓存。

:::

### 4. Redis 分布式锁：从 SETNX 到 Redlock

**分布式锁是 Redis 面试 Top 3 高频题**，2025-2026 年要能讲清"为什么 SETNX 不够、Redlock 为什么有争议、生产到底怎么选"。

#### 演进路线

| 版本 | 方案 | 问题 |
|------|------|------|
| **v1** | `SETNX key 1`（无过期）| **持锁进程崩溃 → 死锁** |
| **v2** | `SETNX key 1` + `EXPIRE`（两步）| **两步不原子**，SETNX 后崩溃仍死锁 |
| **v3** | `SET key value NX EX`（原子）| **锁可能被别人误删**（A 超时但还在执行，B 拿到锁，A 完成后误删 B 的锁）|
| **v4** | `SET key uuid NX EX` + Lua 校验删除 | **锁过期后业务还没结束**仍然是问题 |
| **v5** | **Redisson 看门狗（watchdog）** | **主从切换可能丢锁** |
| **v6** | **Redlock 算法**（多 Master 5 节点）| **学术界质疑安全性** |

#### 正确实现（90% 业务足够用）

```java
// 加锁：SET 原子操作 + 唯一 token
String token = UUID.randomUUID().toString();
Boolean locked = redis.set("lock:order", token,
    SetParams.setParams().nx().ex(30));   // 30 秒过期防死锁

// 业务...

// 解锁：Lua 脚本保证"检查 + 删除"原子
String LUA = """
    if redis.call('get', KEYS[1]) == ARGV[1] then
      return redis.call('del', KEYS[1])
    else
      return 0
    end
    """;
redis.eval(LUA, List.of("lock:order"), List.of(token));
```

#### Redisson 看门狗（生产首选）

```java
RLock lock = redissonClient.getLock("lock:order");
lock.lock();                    // 默认 30 秒过期
try {
    // 业务... 看门狗每 10 秒自动续期
} finally {
    lock.unlock();
}
```

**看门狗机制与边界**：每 `leaseTime/3`（默认 10s）后台定时续期到 30s，进程崩溃时看门狗停止，锁在 TTL 到期后自动释放。**但看门狗并非绝对不会过期**：如果持锁进程发生长时间 **STW GC 停顿**、宿主机 CPU 饥饿或与 Redis 发生**网络分区**，续期请求无法按时到达，锁仍会超时释放并被其他客户端抢占；当原进程恢复继续写下游资源时就会产生并发写冲突。因此，涉及资金或严格互斥的下游写入必须配合单调递增的 **Fencing Token（栅栏令牌）** 或数据库**乐观锁版本号 / 条件更新**做最终防线。

#### Redlock 算法（争议焦点）

Redis 作者 antirez 提出，需要 **N 个（通常 5 个）独立的 Redis Master**：

```
加锁流程:
  1. 当前时间 T1
  2. 用相同 key + token 依次向 N 个 Master 发 SET NX EX
  3. 等待响应；至少 ⌊N/2⌋ + 1 个（严格多数派，如 5 节点至少 3 个）成功 → 进入耗时校验
  4. 实际持锁时间 = TTL - (T2 - T1)
  5. 若实际持锁时间 ≤ 0，认为加锁失败并向全部节点释放
解锁：
  向所有 N 个 Master 发解锁脚本（即使加锁失败或部分失败也要发）
```

#### Redlock 的著名争议（Martin Kleppmann vs antirez）

::: warning ⚠️ Redlock 为什么有争议

**Martin Kleppmann（《设计数据密集型应用》作者）质疑**：
1. **GC pause / 系统暂停** → 持锁进程"卡"30 秒，锁已过期但进程不知道，仍执行业务
2. **时钟漂移** → 不同节点时钟不一致，TTL 判断错误
3. **网络分区** → 5 个节点分布在 2 个机房，分区时可能"双主"

**antirez 反驳**：以上问题对**所有分布式锁**都存在（包括 ZooKeeper、etcd），Redlock 并不更差，且性能优势明显。

:::

#### 真实生产选型

| 场景 | 推荐 |
|------|------|
| **互斥即可，可容忍偶尔失败**（缓存击穿、防重提交）| **单 Redis + Redisson 看门狗** |
| **强一致性要求**（金融、订单兜底）| **不要用 Redis 锁** —— 用 ZooKeeper / etcd（Raft + 临时节点）|
| **特殊场景 + 性能优先** | Redlock，但要清楚它的边界 |

::: tip 💡 条件变化与追问

- **如果把 Redis 换成 etcd / ZooKeeper，是不是就彻底不需要 Fencing Token 了？** 不是。即便锁服务本身基于 Raft/ZAB 强一致，客户端仍可能因长 GC 停顿或网络延迟在租约失效后继续发出旧请求；只有下游存储校验单调递增的 Fencing Token（如 etcd 的 revision、ZK 的 zxid）或业务版本号，才能彻底阻断“过期持锁者”的延迟写入。
- **为什么绝大多数缓存防击穿场景还是用单 Redis + Redisson 而不是 Redlock？** 缓存重建容忍偶发重复回源（只影响性能不影响正确性），Redisson 延迟低、运维简单；而真正要求强互斥的业务更倾向直接用 etcd/ZK 或数据库唯一约束/乐观锁。

:::

#### ZooKeeper 分布式锁实现

**ZK 锁是金融级场景的事实标准**，原理是利用**临时顺序节点 + Watch 机制**：

```
1. 客户端在 /lock 下创建临时顺序节点
   → /lock/lock-0000000001 (Client A)
   → /lock/lock-0000000002 (Client B)
   → /lock/lock-0000000003 (Client C)

2. 检查自己是否是最小序号节点:
   ├─ 是 → 获得锁
   └─ 否 → 监听比自己小一个的节点（不是最小节点，避免"惊群")
          ↓
          被监听节点删除（持锁者释放/崩溃）→ 收到通知 → 再判断是否最小

3. 业务完成 → 删除自己创建的节点 = 释放锁
```

**关键安全保证**：
- **临时节点**：客户端会话断开（如崩溃）自动删除 → 永不死锁
- **顺序节点**：天然防"羊群效应"（thundering herd）
- **Watch 单向触发**：只监听前一个节点，避免万人挤一节点

#### etcd 分布式锁实现

**etcd 基于 Raft 强一致**，是 K8s 自带的注册中心 + 锁服务：

```
1. Client 创建租约（lease），如 10 秒 TTL
2. PUT /lock/my-resource value=client-id LEASE=租约ID + IF_NOT_EXIST
   ├─ 成功 → 加锁，启动 KeepAlive 心跳续约
   └─ 失败 → Watch /lock/my-resource，等删除事件
3. 业务完成 → 撤销租约 → 自动删除 key
```

**etcd 比 ZK 优势**：
- **HTTP/gRPC API**：客户端实现简单（ZK 客户端复杂）
- **轻量**：3 节点集群 200MB 内存够用
- **K8s 生态**：CRD 控制器、Operator 天然集成

#### Redis vs ZooKeeper vs etcd 终极对比

| 维度 | **Redis (Redisson)** | **ZooKeeper** | **etcd** |
|------|------------------|--------------|----------|
| **一致性协议** | 主从异步复制（弱）| **ZAB 强一致** | **Raft 强一致** |
| **加锁性能** | **最快**（~1ms）| 中（5-20ms）| 中（5-15ms）|
| **正确性** | "最大努力" | **金融级保证** | **金融级保证** |
| **客户端复杂度** | 简单（Redisson 封装好）| 复杂（Curator 必备）| **简单**（HTTP/gRPC）|
| **运维成本** | 低（Redis 团队都会）| **高**（ZK 自身难维护）| 中 |
| **生态** | 通用 | Hadoop / Dubbo / Kafka | **K8s / 云原生** |
| **典型应用** | 缓存击穿防护、防重 | 金融、Hadoop、Dubbo 配置中心 | **K8s、容器编排** |

::: tip 💡 现代选型推荐

> **2025 新项目** ① 缓存级互斥 → Redis + Redisson；② 业务强一致 → **etcd**（云原生生态更好）；③ 已有 Hadoop/Dubbo 栈 → ZooKeeper；④ **不要再自己造分布式锁轮子**，3 种都有成熟客户端。

:::

#### 实战：Curator 实现 ZK 分布式锁

```java
// 基于 Apache Curator (ZK 官方推荐客户端)
CuratorFramework client = CuratorFrameworkFactory.newClient(
    "zk1:2181,zk2:2181,zk3:2181",
    new ExponentialBackoffRetry(1000, 3)
);
client.start();

InterProcessMutex lock = new InterProcessMutex(client, "/locks/orders");
boolean acquired = lock.acquire(10, TimeUnit.SECONDS);
if (!acquired) {
    throw new RuntimeException("加锁超时");
}
try {
    // 仅在成功获得锁时进入临界区，并在 finally 中释放
    // 业务...
} finally {
    lock.release();
}
```

#### 实战：etcd 分布式锁（jetcd）

```java
Client etcd = Client.builder()
    .endpoints("http://etcd1:2379", "http://etcd2:2379", "http://etcd3:2379")
    .build();

Lock lockClient = etcd.getLockClient();
Lease leaseClient = etcd.getLeaseClient();

long leaseId = leaseClient.grant(10).get().getID();          // 10s 租约
ByteSequence key = ByteSequence.from("/locks/orders", UTF_8);

LockResponse resp = lockClient.lock(key, leaseId).get();      // 加锁
try {
    // 业务...
} finally {
    lockClient.unlock(resp.getKey()).get();
    leaseClient.revoke(leaseId);
}
```

---

### 5. 内存淘汰策略（8 种）

当内存达到 `maxmemory` 上限时，Redis 根据配置的策略淘汰键。

| 策略 | 淘汰范围 | 淘汰算法 | 说明 |
|------|----------|----------|------|
| `noeviction` | — | — | 不淘汰，写操作直接报错（默认） |
| `allkeys-lru` | 所有键 | LRU | 淘汰最近最少使用的键 |
| `volatile-lru` | 设有过期时间的键 | LRU | 对有 TTL 的键做 LRU 淘汰 |
| `allkeys-random` | 所有键 | 随机 | 随机淘汰任意键 |
| `volatile-random` | 设有过期时间的键 | 随机 | 随机淘汰有 TTL 的键 |
| `volatile-ttl` | 设有过期时间的键 | TTL | 优先淘汰剩余 TTL 最短的键 |
| `allkeys-lfu` | 所有键 | LFU | 淘汰使用频率最低的键（4.0+） |
| `volatile-lfu` | 设有过期时间的键 | LFU | 对有 TTL 的键做 LFU 淘汰（4.0+） |

**LRU vs LFU：**

| 维度 | LRU（最近最少使用） | LFU（最不常使用） |
|------|---------------------|-------------------|
| 核心思路 | 按最近访问时间排序 | 按访问频率排序 |
| 优点 | 实现简单，适合访问时间局部性强的场景 | 能识别"冷门但最近访问一次"的键 |
| 缺点 | 偶发访问的冷数据可能挤占热数据 | 新键初始频率低，可能被过早淘汰 |
| 适用场景 | 通用缓存 | 热点数据分布稳定的场景 |

> Redis 的 LRU/LFU 是**近似实现**，通过采样（默认 5 个键）选出最优淘汰对象，而非严格维护全局排序，以节省内存。

#### 过期键删除策略（高频追问）

::: tip 💡 经典追问："给一个 key 设了 EXPIRE，到点后立刻删除吗？"

**答案：不是**。Redis 用 **3 种策略组合** 平衡 CPU 和内存：

| 策略 | 何时删除 | 优势 | 劣势 |
|------|---------|------|------|
| **惰性删除（Lazy Expire）** | 访问 key 时检查 TTL，过期则删除 | CPU 友好 | **过期但没人访问的 key 永远占内存** |
| **定期删除（Active Expire）** | 后台每 100ms 扫描部分有 TTL 的 key | 内存友好 | CPU 抖动 |
| **内存淘汰兜底** | 内存满 + maxmemory-policy 触发 | 防 OOM | 可能误删未过期 key |

**定期删除算法**：
```
每秒 10 次（hz=10）, 每次随机抽样 ALGORITHM_LOOKUPS_PER_LOOP (20) 个 key:
  ① 过期则删除
  ② 如果抽样中过期比例 > 25%, 立刻再抽样一轮
  ③ 单次执行不超过 25ms (避免阻塞主线程)
```

:::

::: warning ⚠️ 过期延迟影响的是“内存回收”，不是“读到过期值”

> 设了 `EXPIRE 100 秒` 的 key，到点后可能因为没人访问（未触发惰性删除）且定期抽样未扫到，**在内存里多停留一段时间才被物理回收**；但一旦有客户端读取该 key，**惰性删除会立即检查 TTL 并返回 nil，不会把已过期的值返回给读请求**。
>
> **注意区分**：`OBJECT IDLETIME` 仅用于查看 key 自上次访问以来空闲了多少秒（供近似 LRU 排查），**并不是严格 TTL 或强制过期机制**。若业务依赖精确到期触发事件，应由业务层校验时间戳或使用专门的延迟队列/定时调度，而不要依赖 Redis 键空间过期通知的精确实时性。

:::

---

## 跳表 vs 红黑树：Redis ZSet 为什么不用红黑树

**Redis ZSet 用跳表（SkipList）而不是红黑树**，这是面试 Top 5 追问。能讲清 4 个理由立刻显出深度。

#### 4 个核心理由（Redis 作者 antirez 亲述）

| 理由 | 说明 |
|------|------|
| **① 范围查询性能** | ZSet 高频操作是 `ZRANGE` 范围查询。跳表的有序链表天然适合范围遍历；红黑树需要中序遍历，跳跃访问，**对 CPU cache 不友好** |
| **② 实现简单** | 跳表代码不到 100 行，红黑树要 500+ 行；**bug 概率低、调试简单**——对 Redis 单进程稳定性至关重要 |
| **③ 内存可控** | 跳表节点的层数是**随机概率（1/4 概率上升一层）**，平均每节点 1.33 层；红黑树每节点固定 3 个指针 + 颜色位 |
| **④ 并发改造容易**（未来）| 虽然 Redis 当前是单线程，但跳表的局部修改更容易做无锁化（Java `ConcurrentSkipListMap` 就是无锁的）|

#### 跳表 vs 红黑树 vs B+ 树定位

详见 [哈希表 — 跳表 vs B+ Tree vs 红黑树](../data-structures-and-algorithms/hash-table#跳表-vs-b-tree-vs-红黑树-有序结构的世纪选型)。

---

### 4. 缓存三大问题（原理速览）

> 本文聚焦 Redis 底层数据结构、持久化与集群原理；关于多级缓存架构、读写一致性策略、热点 Key / 大 Key 治理与线上故障排查实战，请详见 [缓存策略与架构设计](../system-design/caching-strategies) 与 [Redis 生产实践与故障排查](../engineering-practice/redis)。

| 问题 | 核心触发机制 | 典型解法与取舍 |
|------|-------------|---------------|
| **缓存穿透** | 查询数据库中也不存在的 key，请求持续穿透到 DB | 布隆过滤器前置拦截（有少量误判、不支持直接删除）；或缓存短 TTL 空值（需防海量随机不存在 key 占内存） |
| **缓存击穿** | 单个热点 key 过期的瞬间，高并发请求同时回源 DB | 互斥锁重建（一致性好、等待有延迟）；或逻辑过期 + 异步刷新（无阻塞、短时可能读旧值） |
| **缓存雪崩** | 大量 key 集中过期或 Redis 实例宕机导致全量流量压垮 DB | TTL 随机抖动打散过期；哨兵/Cluster 高可用 + 本地缓存与限流降级兜底 |

---

### 5. 单线程模型与 I/O 多路复用

#### 为什么单线程还快？

Redis 命令执行是单线程的，但性能极高，原因如下：

| 原因 | 说明 |
|------|------|
| 纯内存操作 | 内存访问速度远快于磁盘，无 I/O 等待 |
| 非阻塞 I/O | 使用 epoll/kqueue 等 I/O 多路复用，单线程处理大量连接 |
| 避免上下文切换 | 无多线程切换开销，无锁竞争 |
| 简单高效的数据结构 | 底层数据结构针对内存操作优化 |

**I/O 多路复用模型（以 epoll 为例）：**

```
多个客户端连接
      ↓
   epoll 监听
      ↓
  就绪事件队列
      ↓
  单线程依次处理
  （读取命令 → 执行 → 返回响应）
```

- 单线程处理命令，不存在竞态条件，无需加锁
- 瓶颈在网络 I/O，而非 CPU

#### Redis 6.0 多线程 I/O

| 版本 | 线程模型 |
|------|----------|
| Redis 6.0 之前 | 网络 I/O + 命令执行 均为单线程 |
| Redis 6.0+ | **网络 I/O（读写）多线程** + **命令执行仍为单线程** |

- 多线程只负责网络数据的读取和写回，提升网络吞吐量
- 命令的实际执行依然是单线程串行，保证原子性和线程安全
- 默认关闭，需手动开启：`io-threads 4`

---

### 6. 集群方案

#### 主从复制（Master-Replica Replication）

**全量同步（初次同步）：**

```
Replica 发送 PSYNC replicationid offset
Master 执行 bgsave 生成 RDB → 发送给 Replica
Replica 加载 RDB
Master 将 RDB 生成期间的写命令发送给 Replica（replication buffer）
```

**增量同步（断线重连）：**

- Replica 重连后，发送上次同步的 offset
- Master 从 repl_backlog_buffer 中找到缺失的命令发送
- 若 offset 已不在 backlog 中（缓冲区满），则触发全量同步

**特点：**

- 读写分离：Master 负责写，Replica 负责读
- 无自动故障转移，Master 宕机需手动切换

#### 哨兵模式（Sentinel）

哨兵是独立进程，监控 Redis 节点健康状态，实现自动故障转移。

```
Sentinel 集群（建议 3 个节点）
    ↓ 监控
Master + Replica(s)
```

**核心功能：**

| 功能 | 说明 |
|------|------|
| 监控（Monitoring） | 定期向 Master/Replica 发送 PING，检测是否存活 |
| 通知（Notification） | 故障时通知客户端或管理员 |
| 自动故障转移（Failover） | Master 宕机时，从 Replica 中选出新 Master |
| 配置中心 | 客户端通过 Sentinel 获取当前 Master 地址 |

**主观下线 vs 客观下线：**

- **主观下线（SDOWN）**：单个 Sentinel 认为节点不可达
- **客观下线（ODOWN）**：超过 `quorum` 数量的 Sentinel 都认为节点不可达，才触发故障转移

#### Redis Cluster（分片集群）

Redis Cluster 通过数据分片实现水平扩展，支持 PB 级数据。

**核心概念：**

| 概念 | 说明 |
|------|------|
| Slot（槽） | 共 **16384 个 slot**。默认按 `CRC16(key) % 16384` 计算槽位；若 key 中包含非空的 **`{hash_tag}`**（即第一个 `{` 与其后第一个 `}` 之间的子串），则只对 `{hash_tag}` 子串计算 `CRC16(hash_tag) % 16384`。通过 hash tag 可将关联 key（如 `{user:1001}:profile` 与 `{user:1001}:orders`）强制映射到同一 slot，从而支持多 key 命令、事务与 Lua 脚本 |
| 节点分配 | 每个 Master 节点负责一部分 slot，各 Master 有对应 Replica |
| Gossip 协议 | 节点间通过 Gossip 协议交换状态信息，去中心化 |
| 重定向 | 客户端请求错误节点时收到 MOVED/ASK 响应，重定向到正确节点 |

**为什么是 16384 个 slot？**

- 16384 = 2^14，心跳包中用 bitmap 表示 slot 分配，16384 个 slot 只需 2KB
- 节点数通常不超过 1000，16384 个 slot 粒度足够，不需要更多

**三种集群方案对比：**

| 方案 | 高可用 | 水平扩展 | 自动故障转移 | 复杂度 |
|------|--------|----------|--------------|--------|
| 主从复制 | 中（手动切换） | 否 | 否 | 低 |
| 哨兵模式 | 高 | 否（单 Master 写） | 是 | 中 |
| Redis Cluster | 高 | 是 | 是 | 高 |

---

## Redis 7.x / 8.x 新特性

Redis 自 7.0 起进入"功能成熟期"，2024-2025 年面试中 **Streams、ACL、Functions、Sharded Pub/Sub** 已经从"加分项"变成"中级标配"。

### 关键版本时间线

| 版本 | 发布时间 | 主要变化 |
|------|---------|---------|
| **7.0** | 2022 | Functions、ACL v2、Sharded Pub/Sub、Multi-part AOF、Client-side Cache（RESP3）|
| **7.2** | 2023 | 命令权限收紧、Cluster 性能优化、PSYNC2 复制改进 |
| **7.4** | 2024 | Hash 字段级 TTL、向量集索引预览 |
| **8.0** | 2024 | 核心命令与 I/O 路径优化、Redis Stack 能力整合（含 JSON / Search / TimeSeries）、向量检索原生化 |

### Streams：原生消息队列

Redis 5 引入、7 成熟。Streams 是 List/Pub-Sub 的**完整替代品**，支持消费者组、ACK、重放，类似 Kafka 简化版。

| 特性 | List + BLPOP | Pub/Sub | Streams |
|------|-------------|---------|---------|
| **消息持久化** | ✅ | ❌（fire-and-forget）| ✅ |
| **消费者组** | ❌ | ❌ | ✅ |
| **消息 ACK / 重投** | ❌ | ❌ | ✅（XACK + XPENDING）|
| **消息回溯** | ❌ | ❌ | ✅（按 ID 范围读）|
| **适用场景** | 简单队列 | 实时广播 | 轻量级 MQ、事件溯源 |

```bash
# 生产
XADD orders * user 1001 amount 99.5
# 消费组消费
XGROUP CREATE orders order_consumers $ MKSTREAM
XREADGROUP GROUP order_consumers worker-1 COUNT 10 STREAMS orders >
# 确认处理完
XACK orders order_consumers 1700000000000-0
```

**面试高频追问**：与 Kafka 区别？Streams **单节点性能高、运维简单**，但**没有分区**、依赖 Cluster 才能水平扩展；**百万级 TPS 以下选 Streams，更高量级选 Kafka**。

### Functions：可热加载的服务端脚本

Functions 是 7.0 引入的**Lua 脚本升级版**，相比 EVAL 的三大改进：

| 维度 | EVAL（旧脚本）| Functions（新）|
|------|--------------|--------------|
| **存储方式** | 客户端发送、Server 编译 | **服务端持久化**（FUNCTION LOAD）|
| **复制/AOF** | 重放整段脚本 | 复制 function 调用 |
| **版本管理** | 无 | 库（library）粒度，可热替换 |
| **语言** | Lua 5.1 | Lua（未来可扩展其他）|

```bash
# 加载（脚本会持久化、写入 AOF/RDB）
FUNCTION LOAD "#!lua name=mylib\nredis.register_function('myadd',
  function(keys, args) return tonumber(args[1]) + tonumber(args[2]) end)"
# 调用
FCALL myadd 0 1 2     # → 3
```

**生产用法**：把限流、去重、原子计数等逻辑写成 Functions，应用端只 FCALL，**升级逻辑无需改客户端代码**。

### ACL v2：细粒度权限

Redis 6 引入 ACL，7.0 扩展为支持**按 Key 模式 + 按命令类别 + 按 Pub/Sub Channel**三维授权：

```bash
# 只允许读取 cache:* 前缀的 Key，且只能执行 GET/MGET/EXISTS
ACL SETUSER reporter on >password \
  ~cache:* &* \
  +@read -@dangerous
```

**面试要点**：ACL 解决了 Redis "要么全权限，要么完全只读" 的旧痛点；生产中**应用账号、运维账号、备份账号** 必须用不同 ACL 隔离，是 2025 年安全审计的必查项。

### Sharded Pub/Sub：解决 Cluster 下的广播放大

旧版 Pub/Sub 在 Cluster 中**所有节点都要广播每条消息**，节点越多带宽越炸。Sharded Pub/Sub（7.0）让消息**按 channel 哈希到固定 slot**，只在该 slot 的节点间传播：

```bash
SPUBLISH news:tech "Redis 8 released"
SSUBSCRIBE news:tech
```

**何时切换**：Cluster 节点 ≥ 6 + Pub/Sub 流量大的场景，必换 Sharded 版本。

### Client-Side Cache（RESP3）

RESP3 协议（7.0 默认可选）支持服务端主动推送，让客户端能**安全做本地缓存**——key 在服务端变更时收到 INVALIDATE 通知：

```
应用层缓存（本地，纳秒级访问）
    ↓ 命中失败/失效
Redis（毫秒级）
    ↓ key 变更
INVALIDATE 推送 → 应用层失效本地缓存
```

**收益**：热点 Key 直接在应用本地内存命中，可大幅减少对 Redis 的重复网络往返与热点分片压力，是 Java（Lettuce）/ Go（rueidis 等）客户端的高级特性。

### 8.0 向量检索原生化

Redis 8.0 把 Redis Stack 的 Search 模块合并进核心，**原生支持向量检索**：

```bash
# 创建向量索引（HNSW）
FT.CREATE docs ON HASH PREFIX 1 doc:
  SCHEMA embedding VECTOR HNSW 6 TYPE FLOAT32 DIM 768 DISTANCE_METRIC COSINE
# KNN 查询
FT.SEARCH docs "*=>[KNN 5 @embedding $vec]" PARAMS 2 vec "..." DIALECT 2
```

**对比专用向量库**：Redis 适合**Top-100 万级 + 低延迟在线查询**（< 5ms），数据量更大或召回要求更高时仍需 Milvus/Qdrant。详见 [Embedding 与向量数据库](../ai-technology/embedding-and-vector-db#向量数据库选型实战)。

---

## 面试常问 & 怎么答

### Q1: Redis 为什么这么快？

**答题思路：** 从存储、I/O 模型、线程模型三个维度展开。

**参考回答：**

Redis 快的原因主要有以下几点：

1. **纯内存操作**：所有数据存储在内存中，读写不涉及磁盘 I/O，内存访问延迟在纳秒级别
2. **高效的数据结构**：底层使用 SDS、`skiplist`、`listpack` / `quicklist` 等针对内存优化的数据结构，操作复杂度低
3. **I/O 多路复用**：通过 epoll 等机制，单线程可以同时监听大量连接，非阻塞处理网络事件
4. **单线程命令执行**：避免了多线程的上下文切换开销和锁竞争，逻辑简单，执行效率高
5. **Redis 6.0 网络 I/O 多线程**：网络读写阶段引入多线程，进一步提升网络吞吐量，命令执行仍为单线程保证原子性

> 补充：Redis 的性能瓶颈通常在网络带宽，而非 CPU 或内存。

---

### Q2: 缓存穿透、击穿、雪崩分别是什么？怎么解决？

核心区分在于触发源头：穿透是“DB 本身也不存在该数据”（布隆过滤器 / 空值缓存），击穿是“单个热点 key 过期瞬间并发回源”（互斥锁 / 逻辑过期），雪崩是“大批量 key 同时失效或缓存节点不可用”（随机 TTL / 高可用 / 多级缓存与降级）。完整缓存架构、一致性模型与线上治理案例见 [缓存策略与架构设计](../system-design/caching-strategies) 与 [Redis 生产实践](../engineering-practice/redis)。

---

### Q3: RDB 和 AOF 有什么区别？怎么选？

**答题思路：** 从文件格式、数据安全、恢复速度、性能影响四个维度对比，再给出选择建议。

**参考回答：**

| 维度 | RDB | AOF |
|------|-----|-----|
| 文件格式 | 二进制快照，文件小 | 文本命令日志（Redis 7+ 拆分为 Multi-Part AOF：base + incremental + manifest） |
| 数据安全 | 低，两次快照间数据可能丢失 | 较高（`everysec` 正常约丢 1 秒内数据，但磁盘阻塞时可能超过 1 秒） |
| 恢复速度 | 快（直接加载快照） | 慢（需重放所有命令） |
| 写性能 | 低影响（fork 子进程异步，但写多时 COW 内存放大） | 中等影响（取决于 fsync 策略） |

**选择建议：**

- 对数据安全要求较高 → AOF（`everysec` 或 `always`；但 Redis 并非强一致数据库，核心业务仍以 DB 为事实源）
- 对启动恢复速度要求高，允许少量数据丢失 → RDB
- **生产环境推荐混合持久化**（`aof-use-rdb-preamble yes`），兼顾恢复速度与增量完整性

---

### Q4: Redis 集群的三种方案分别是什么？

**答题思路：** 按演进顺序介绍，每种方案说清楚解决了什么问题、有什么局限。

**参考回答：**

1. **主从复制**：基础方案，Master 写、Replica 读，实现读写分离和数据备份。缺点是 Master 宕机需手动切换，不支持自动故障转移。

2. **哨兵模式（Sentinel）**：在主从基础上引入哨兵进程，实现**自动故障检测和故障转移**。多个哨兵通过投票（quorum）决策，防止误判。缺点是写操作仍集中在单个 Master，无法水平扩展写能力。

3. **Redis Cluster**：将数据分片到 16384 个 slot，分布在多个 Master 节点上，实现**水平扩展**。每个 Master 有对应 Replica，节点间用 Gossip 协议同步状态，支持自动故障转移。缺点是架构复杂，跨 slot 的多 key 操作受限。

**如何选择：**

- 数据量小、并发不高 → 主从复制
- 需要高可用但数据量可控 → 哨兵模式
- 数据量大、需要水平扩展写能力 → Redis Cluster

---

## 看到什么就先想到这类

| 关键词 / 场景 | 首先想到 |
|---------------|----------|
| 排行榜、积分榜 | Sorted Set（`ZADD` / `ZRANGE`）|
| 去重、共同好友 | Set（交集 `SINTER`、并集 `SUNION`）|
| 用户会话、Token 缓存 | String + TTL |
| 购物车、用户信息 | Hash |
| 消息队列、最新动态 | List（`LPUSH` / `RPOP`）|
| 分布式锁 | String + `SET key value NX EX`（或 Redisson）|
| 防止缓存穿透 | 布隆过滤器 |
| 热点 key 过期保护 | 逻辑过期 + 互斥锁 |
| 大量 key 同时过期 | TTL 随机偏移 + 多级缓存 |
| 数据安全要求高的持久化 | AOF everysec + 混合持久化 |
| Redis 自动故障切换 | 哨兵（Sentinel）|
| 海量数据 + 高并发写 | Redis Cluster |
| 计数器（点赞数、访问量） | String `INCR` / `INCRBY` |
| 限流 | String `INCR` + TTL，或 Sorted Set 滑动窗口 |

---

## 深度图解

### 三种高可用方案演进

```mermaid
graph LR
    A["单机 Redis<br/>简单，单点故障"] -->|需要故障转移| B
    B["主从复制<br/>读写分离，需手动切换"] -->|需要自动故障转移| C
    C["哨兵模式 Sentinel<br/>自动主从切换，建议≥3哨兵"] -->|需要水平扩展| D
    D["集群模式 Cluster<br/>16384槽分片，多主多从"]
```

| 方案 | 数据容量 | 高可用 | 自动切换 | 适用场景 |
|------|---------|--------|---------|---------|
| 单机 | < 内存上限 | ❌ | ❌ | 开发/测试 |
| 主从复制 | < 内存上限 | 部分 | ❌ | 读多写少 |
| Sentinel | < 内存上限 | ✅ | ✅ | 中等规模生产 |
| Cluster | TB 级别 | ✅ | ✅ | 大规模生产 |

**Cluster 槽位路由：**

```mermaid
graph TD
    subgraph Cluster["Redis Cluster（3主3从示例）"]
        M1["主节点1<br/>槽 0 ~ 5460"]
        M2["主节点2<br/>槽 5461 ~ 10922"]
        M3["主节点3<br/>槽 10923 ~ 16383"]
        S1["从节点1"] -.->|异步复制| M1
        S2["从节点2"] -.->|异步复制| M2
        S3["从节点3"] -.->|异步复制| M3
    end
    K["客户端请求 key<br/>CRC16(key 或 {hash_tag}) % 16384<br/>→ 路由到对应槽"] --> M1
    K --> M2
    K --> M3
```

---

### RDB vs AOF 持久化对比

> 缓存穿透/击穿/雪崩与多级缓存架构图解详见 [缓存策略与架构设计](../system-design/caching-strategies) 与 [Redis 生产实践](../engineering-practice/redis)。

```mermaid
graph LR
    subgraph RDB["RDB — 快照持久化"]
        R1["T=0 内存数据"] -->|bgsave fork子进程| R2["生成 dump.rdb"]
        R2 -->|主进程继续写| R3["T=N 数据变化..."]
        R3 -->|下次快照触发| R4["新 dump.rdb 替换"]
        R2 -.->|崩溃恢复| R5["恢复到上次快照<br/>中间写入丢失"]
    end

    subgraph AOF["AOF — 追加写命令"]
        A1["每条写命令"] -->|追加| A2["Multi-Part AOF<br/>(base+incremental+manifest)"]
        A2 -->|BGREWRITEAOF| A3["生成新 base + 新增量"]
        A2 -.->|崩溃恢复| A4["重放恢复<br/>everysec 正常约丢1s内<br/>磁盘阻塞时可能超1s"]
    end
```

| 维度 | RDB | AOF（everysec） |
|------|-----|----------------|
| 文件大小 | 小（二进制压缩） | 较大（Redis 7+ 支持 Multi-Part 管理） |
| 数据丢失 | 多（两次快照间隔） | 较少（正常约 1 秒内，磁盘阻塞时可能超过 1 秒） |
| 恢复速度 | 快 | 慢（重放命令） |
| 性能影响 | fork 时短暂阻塞、写多时 COW 内存放大 | 轻微后台 fsync |

**生产建议：** 需要持久化时开启混合持久化（RDB preamble / base + AOF incremental），崩溃恢复优先加载 AOF；核心业务数据仍以关系型数据库为事实源。