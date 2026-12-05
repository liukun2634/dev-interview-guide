---
title: 网盘与大文件分片同步
---

# 网盘与大文件分片同步

> **面试场景：** 云存储 / 协作办公 / 基础设施（类 Dropbox、OneDrive、百度网盘、Google Drive）系统设计面试  
> **练习说明：** 本文为模拟系统设计练习；文中的用户规模、读写比、块大小与带宽估算均为教学假设，不代表任何具体商业产品的内部实现或真实线上指标。

## 一、题目背景与需求澄清

**常见提问方式：**

> “请设计一个支持多端自动同步的云盘系统（类似 Dropbox / OneDrive）。用户可以上传和下载高达几十 GB 的大文件，支持断点续传、秒传、多端实时增量同步以及历史版本回滚。”

在画图之前，先向面试官澄清四个决定架构方向的核心边界：

### 功能需求（MVP 聚焦）

1. **大文件上传与下载**：支持单文件最高 50 GB，支持分片并发上传与断点续传。
2. **增量同步与秒传**：修改大文件局部内容后，只传输发生变化的块；已存在的相同内容块无需重复上传。
3. **多端同步与离线冲突处理**：同一账号登录桌面端、移动端与 Web 端，一端修改后其余在线设备秒级感知；多端离线编辑同一文件时不能静默覆盖丢失数据。
4. **历史版本与回收站**：保留文件历史版本快照（例如 30 天），支持一键恢复与垃圾数据回收。

### 非功能需求

- **数据持久性**：文件内容一旦提交成功极高持久（如对象存储 11 个 9），严禁“提交成功但块丢失”。
- **元数据强一致**：目录树不能成环，文件提交后读己之写立即可见；避免跨设备看到半写入状态。
- **同步通知低延迟**：在线设备在 1–3 秒内感知变更，按需拉取变化块。
- **存储成本可控**：冷热分层存储 + 块级去重，控制 PB 级存储与上百 Gbps 带宽成本。

---

## 二、容量估算（教学假设与逐步验算）

为方便估算，统一使用十进制 SI 单位（$1\text{ KB} = 10^3\text{ B}$，$1\text{ MB} = 10^6\text{ B}$，$1\text{ GB} = 10^9\text{ B}$，$1\text{ TB} = 10^{12}\text{ B}$，$1\text{ PB} = 10^{15}\text{ B}$），网络带宽按 $1\text{ Byte} = 8\text{ bits}$ 换算，一天按 $86{,}400\text{ s}$ 计算。

### 基础假设

- **用户规模**：注册用户 1 亿，DAU = 2,000 万（$2 \times 10^7$），平均每名活跃用户同时在线 2 台设备。
- **操作频率**：
  - 每活跃用户日均上传/修改文件：2 次；
  - 每活跃用户日均同步/下载文件：6 次（含多端自动拉取，文件读写比 3:1）；
  - 每活跃用户日均元数据请求（浏览目录 + 增量变更拉取）：20 次（元数据读写比约 10:1）。
- **文件与分块特征**：
  - 平均文件逻辑大小：5 MB（大量文档/照片与少量大视频拉高均值）；
  - 目标平均分块大小：4 MB，平均每次文件上传涉及 2 个分片；
  - 增量复用 + 去重节省率假设：30%（即 70% 字节需要实际写入对象存储）；
  - 热冷分布：最近 30 天热数据占总存储 15%，冷/低频数据占 85%；对象存储底层按纠删码 RS(10,4) 约 1.4 倍物理空间放大估算。
- **峰值系数**：日常高峰按均值 3 倍规划（并额外检验 10 倍突刺的架构承压点）。

### 逐步算术推导

| 指标 | 计算过程 | 估算结果 |
|------|----------|----------|
| 日上传文件数 | $2 \times 10^7 \times 2$ | $4 \times 10^7$ 次/天 |
| 上传文件 QPS（均值 / 3 倍峰值） | $4 \times 10^7 \div 86{,}400 \approx 463$；$\times 3 \approx 1{,}389$ | 均值 **463** / 峰值 **~1,400 QPS** |
| 分片上传 QPS（3 倍峰值） | $1{,}400 \times 2\text{ 分片/文件}$ | 峰值 **~2,800 QPS** |
| 下载文件 QPS（均值 / 3 倍峰值） | $2 \times 10^7 \times 6 = 1.2 \times 10^8$；$\div 86{,}400 \approx 1{,}389$；$\times 3 \approx 4{,}167$ | 均值 **1,389** / 峰值 **~4,200 QPS** |
| 元数据读 QPS（均值 / 3 倍峰值） | $2 \times 10^7 \times 20 = 4 \times 10^8$；$\div 86{,}400 \approx 4{,}630$；$\times 3 \approx 13{,}890$ | 均值 **4,630** / 峰值 **~1.4 万 QPS** |
| 每日逻辑上传总量（去重前） | $4 \times 10^7 \times 5\text{ MB} = 2 \times 10^{14}\text{ B}$ | **200 TB/天** |
| 每日净新增块数据（扣除 30% 去重） | $200\text{ TB} \times 0.7$ | **140 TB/天** |
| 1 年 / 3 年净逻辑块存储（不计删除与版本过期回收） | $140\text{ TB} \times 365 = 51{,}100\text{ TB} = 51.1\text{ PB}$；$\times 3$ | **51.1 PB/年** / **153.3 PB（3 年累计上界）** |
| 3 年物理块存储（纠删码 1.4x，忽略 GC 回收） | 热 $23.0\text{ PB} \times 1.4 = 32.2\text{ PB}$；冷 $130.3\text{ PB} \times 1.4 = 182.4\text{ PB}$ | 合计约 **214.6 PB** |
| 3 年元数据裸容量（按上传版本 438 亿行 + 留存同步日志/目录行 ≈ 500 亿行 × 500 B） | $4 \times 10^7 \times 365 \times 3 \approx 4.38 \times 10^{10}$ 版本行，叠加目录/保留期内事件行按 $5 \times 10^{10}$ 估算；$\times 500\text{ B} = 2.5 \times 10^{13}\text{ B}$ | **25 TB** 裸数据（含索引/副本约 75–100 TB；具体取决于历史版本与 `sync_events` 保留策略） |
| 实际入站带宽（去重后均值 / 3 倍峰值） | $140{,}000\text{ GB} \div 86{,}400\text{ s} \approx 1.62\text{ GB/s} \approx 13.0\text{ Gbps}$；$\times 3$ | 均值 **13.0 Gbps** / 峰值 **~38.9 Gbps** |
| 出站带宽（均值 / 3 倍峰值） | $1.2 \times 10^8 \times 5\text{ MB} = 600\text{ TB/天}$；$\div 86{,}400 \approx 6.94\text{ GB/s} \approx 55.6\text{ Gbps}$；$\times 3$ | 均值 **55.6 Gbps** / 峰值 **~166.7 Gbps** |

### 估算推导出的三条硬架构结论

1. **控制面与数据面必须物理分离**：峰值出站 ~167 Gbps、入站 ~39 Gbps，文件字节流绝不能穿透业务应用服务器中转，必须由应用服务签发**限时预签名 URL（Presigned URL）**，客户端直传/直下对象存储及 CDN 边缘节点。
2. **元数据与文件内容分离存储**：元数据总量仅几十 TB 但要求事务一致性、目录树查询和单调版本号，放分片关系型数据库（MySQL/PostgreSQL，按 `namespace_id` 分片）；块数据达上百 PB 且一经写入不可变，放对象存储并配置自动冷热生命周期沉降。
3. **块级去重与冷热分层直接决定成本生死**：3 年差 30% 去重率就差出超过 65 PB 净逻辑存储；按 15% 热数据与 85% 冷数据分层，把冷块沉降到低频/归档存储，可大幅压低单位 TB 成本。

---

## 三、核心架构与数据流

### 高层系统架构

```mermaid
graph TB
    subgraph Client["客户端（Desktop / Mobile / Web）"]
        Watcher["文件系统监听 / UI"]
        Chunker["分块与哈希引擎<br/>CDC / SHA-256"]
        SyncEng["本地同步引擎<br/>本地 SQLite + Cursor"]
    end

    subgraph Edge["接入层"]
        GW["API Gateway<br/>鉴权 / 限流"]
        PushGW["长连接通知网关<br/>WebSocket / Long Polling"]
        CDN["CDN / 边缘加速节点"]
    end

    subgraph Control["控制面服务"]
        MetaSvc["元数据服务<br/>目录树 / 版本 / 冲突校验"]
        BlockSvc["块索引与上传服务<br/>秒传抽检 / 预签名签发"]
        NotifySvc["变更通知服务<br/>推送在线设备"]
        GCWorker["延迟垃圾回收 Worker<br/>Mark-and-Sweep"]
    end

    subgraph Storage["存储层"]
        MetaDB[("元数据分片库 MySQL<br/>按 namespace_id 分片")]
        BlockIdx[("块索引存储<br/>Chunk Hash → Storage Key")]
        MQ["消息队列 Kafka<br/>版本提交事件"]
        Redis[("Redis<br/>在线路由 / 上传会话缓存")]
        OSS[("对象存储 S3 / Blob<br/>热层 + 冷层，不可变块")]
    end

    Watcher --> SyncEng
    SyncEng --> Chunker
    SyncEng -->|"控制面 HTTPS"| GW
    SyncEng <-->|"增量提醒"| PushGW
    Chunker -->|"数据面直传/直下<br/>Presigned URL"| CDN
    CDN <--> OSS

    GW --> MetaSvc
    GW --> BlockSvc
    MetaSvc --> MetaDB
    MetaSvc -->|"Outbox 投递"| MQ
    BlockSvc --> BlockIdx
    BlockSvc --> Redis
    MQ --> NotifySvc
    NotifySvc --> Redis
    NotifySvc --> PushGW
    GCWorker --> BlockIdx
    GCWorker --> OSS
```

### 内容寻址（CAS）与核心数据模型

系统采用**内容寻址存储（Content-Addressable Storage, CAS）**：每个数据块以内容哈希 `SHA-256(chunk_bytes)` 作为逻辑标识，块写入对象存储后**永远不可原地修改**。修改文件只是上传变化的新块，然后创建一条指向新旧块清单的不可变版本记录。

```sql
-- 1. 逻辑文件与目录节点（按 namespace_id 分片）
CREATE TABLE files (
    namespace_id      BIGINT NOT NULL,
    file_id           BIGINT NOT NULL,
    parent_id         BIGINT NOT NULL,           -- 父目录 file_id，根目录为 0
    name              VARCHAR(255) NOT NULL,
    is_dir            TINYINT(1) NOT NULL,
    latest_version_id BIGINT,                    -- 指向当前生效的 file_versions.version_id
    is_deleted        TINYINT(1) NOT NULL DEFAULT 0,
    updated_at        DATETIME(3) NOT NULL,
    PRIMARY KEY (namespace_id, file_id),
    UNIQUE KEY uk_ns_parent_name (namespace_id, parent_id, name, is_deleted)
);

-- 2. 不可变文件版本快照（按 namespace_id 分片）
CREATE TABLE file_versions (
    namespace_id      BIGINT NOT NULL,
    version_id        BIGINT NOT NULL,
    file_id           BIGINT NOT NULL,
    parent_version_id BIGINT,                    -- 乐观锁与冲突检测依据
    revision          BIGINT NOT NULL,           -- namespace 内单调递增的同步版本号
    file_size         BIGINT NOT NULL,
    chunk_hashes      JSON NOT NULL,             -- 按序排列的 SHA-256 块清单
    created_by        BIGINT NOT NULL,
    created_at        DATETIME(3) NOT NULL,
    PRIMARY KEY (namespace_id, version_id),
    INDEX idx_ns_file (namespace_id, file_id, version_id)
);

-- 3. 增量同步事件日志（驱动多端 cursor 拉取）
CREATE TABLE sync_events (
    namespace_id      BIGINT NOT NULL,
    revision          BIGINT NOT NULL,           -- 严格递增，充当客户端游标 cursor
    file_id           BIGINT NOT NULL,
    version_id        BIGINT,
    op_type           VARCHAR(16) NOT NULL,      -- CREATE / UPDATE / RENAME / DELETE
    created_at        DATETIME(3) NOT NULL,
    PRIMARY KEY (namespace_id, revision)
);

-- 4. 内容寻址块索引（按 chunk_hash 分片）
CREATE TABLE chunks (
    chunk_hash        CHAR(64) PRIMARY KEY,      -- SHA-256 hex
    storage_key       VARCHAR(128) NOT NULL,     -- 实际对象键：chunk_hash + generation，避免删写竞争
    size_bytes        INT NOT NULL,
    ref_count         BIGINT NOT NULL DEFAULT 0, -- 近似引用计数，由离线 GC 对账兜底
    state             VARCHAR(16) NOT NULL,      -- ACTIVE / MARKED_GC / DELETING
    unreferenced_at   DATETIME(3),
    INDEX idx_gc_scan (state, unreferenced_at)
);
```

> 说明：上表中 `uk_ns_parent_name` 在允许回收站保留多个同名已删除文件时，实战中常把 `deleted_token`（未删为 0，已删填 `file_id`）放入唯一键，避免两次删除同名文件冲突。

### 分片上传、秒传抽检与多端同步时序图

```mermaid
sequenceDiagram
    participant C1 as 客户端 A（上传方）
    participant BS as 块索引与上传服务
    participant OSS as 对象存储 S3/Blob
    participant MS as 元数据服务（MySQL）
    participant NS as 通知服务（Kafka+WS）
    participant C2 as 客户端 B（同账号在线）

    C1->>C1: 本地分块（CDC）并计算各块 SHA-256
    C1->>BS: 1. init_upload(file_id, base_ver, [h1, h2, h3])
    BS->>BS: 查询块索引：h1 已存在，h2/h3 缺失
    BS-->>C1: 返回 upload_id + h1 抽检挑战(nonce, 偏移区间) + h2/h3 预签名 PUT URL

    par 并发执行
        C1->>BS: 2a. 提交 h1 抽检证明 SHA-256(nonce || bytes)
        BS-->>C1: 校验通过，记录 h1 归属验证完成
    and
        C1->>OSS: 2b. 直传缺失块 h2、h3（带 Content-SHA256 校验）
        OSS-->>C1: 200 OK（ETag / 校验通过）
    end

    C1->>MS: 3. commit_upload(upload_id, base_ver, [h1, h2, h3], Idempotency-Key)
    MS->>MS: 同事务：校验 base_ver 乐观锁 + 递增 revision + 写 file_versions & sync_events + 写 Outbox
    MS-->>C1: 200 OK（new_version_id, new_revision）

    MS->>NS: 4. 异步投递同步事件(namespace_id, new_revision)
    NS-->>C2: 5. 推送轻量提醒“namespace 有更新”
    C2->>MS: 6. GET /sync/delta?cursor=old_revision
    MS-->>C2: 返回增量元数据及缺失块清单 [h2, h3] + 预签名 GET URL
    C2->>OSS: 7. 仅下载变化的块 h2、h3，本地重组并更新 cursor
```

---

## 四、关键设计深挖

### 1. 大文件分片上传与断点续传：定长分块 vs 内容定义分块（CDC）

把 10 GB 文件拆成多个分片并发上传，解决了单连接超时重传、内存溢出和带宽打不满的问题。但面试高频追问是：**“应该按固定 4 MB 切分，还是用内容定义分块？”**

先看一个直接击穿定长分块的**反例**：
- 假设用户有一个 100 MB 的未压缩大文件（如大型代码归档、数据库导出 SQL、未压缩文档或虚拟机镜像），按固定 4 MB 切成 25 个块 `B0 ~ B24`。
- 如果用户在文件**第 1 个字节处插入了 1 个字节**，后续所有字节的偏移量全部后移 1 位。重新按 4 MB 定长切分后，**从 `B0` 到 `B24` 的 25 个块内容全部变化**，哈希全部失配，原本只想传 1 个字节的增量同步直接退化为 **100 MB 全量重传**！

**解决方案：Rabin Fingerprint / FastCDC 滑动窗口内容定义分块（Content-Defined Chunking）**：
- 维护一个固定长度（如 48 字节）的滑动窗口，逐字节向前推进计算轻量滚动哈希（Rolling Hash，步进计算仅需 $O(1)$ 算术操作）；
- 当滚动哈希的低位满足特定掩码条件（例如 `rollingHash & ((1 << 22) - 1) == 0`，对应统计平均块长 $2^{22} = 4\text{ MB}$）时，就在当前位置切出一个块边界；
- 配合**最小块长（如 1 MB）与最大块长（如 8 MB）钳位**，既避免极端全 0/重复内容导致切出无数几 KB 碎块拖垮块索引，又防止几百 MB 一直不命中掩码切出超大块；
- 回到上面的反例：文件头部插入 1 字节后，只有第一个块内容变了，滑动窗口滑到原先那个内容特征位置时**依然命中同一掩码并重新对齐**，后续 `B1 ~ B24` 的边界与 SHA-256 完全不变，只需重传 1 个块（约 4 MB）而非 100 MB！

| 维度 | 定长分块（如固定 4 MB） | 内容定义分块（Rabin / FastCDC） |
|------|------------------------|----------------------------------|
| 头部插入 1 字节后的增量命中率 | 几乎 0%（全块偏移错位） | 极高（仅影响插入点所在 1–2 个块） |
| 客户端 CPU 计算开销 | 低（仅算一次 SHA-256） | 中（滚动哈希 + SHA-256，FastCDC 可达数 GB/s） |
| 适用文件类型 | 视频/图片/已加密或高压缩包（内部字节整体变化，CDC 收益小） | 文档、代码包、未压缩镜像、SQL/日志等频繁局部编辑文件 |
| 工程折中实践 | 对已压缩格式（`.mp4/.jpg/.zip`）可走定长分块省 CPU；对可增量文件走 CDC | 块边界只由内容决定，天然跨版本/跨文件对齐 |

**断点续传怎么做**：
- 客户端本地记录 `upload_id` 与各分片状态；网络断开重连后，重新调用 `init_upload`（携带块哈希清单和 `upload_id`），服务端查 `chunks` 表和本次上传会话的已完成分片记录，**只返回尚未落盘的块索引及新预签名 URL**，客户端跳过已完成分片继续补传，最后调用 `commit_upload` 原子提交新版本。

---

### 2. 秒传与跨用户去重：必须正面回答的安全隐患

秒传（Instant Upload）的直观原理很简单：客户端算完分片 SHA-256 发给服务端，服务端发现 `chunks` 表里已有同哈希的块，就不让客户端传数据，直接把新文件的 `chunk_hashes` 指向该块。

但如果面试里只讲到这里，高阶面试官一定会追问：**“如果允许跨用户全局去重，只凭客户端上报一个 SHA-256 就秒传，会有什么严重安全漏洞？”**

这里有两类经典安全风险：

1. **隐私存在性探测（Side-Channel Oracle 攻击）**：攻击者手头有一份特定敏感文件（例如某公司未公开模板、涉密合同或特定证件扫描件），本地算出 SHA-256 后向网盘发起秒传。如果服务端直接返回“块已存在，秒传成功”，攻击者就能推断出**云端已经存在这份文件**（泄露其他用户的存储隐私）。
2. **Hash-as-Capability 恶意挂载与越权窃取**：如果攻击者通过日志泄漏、弱哈希碰撞或外部索引只拿到了某份机密文件的 SHA-256（自己并不拥有原文件），直接伪造秒传请求就能把其他用户存储在对象存储里的原始块挂载到自己网盘，随后下载明文！

**生产级安全取舍方案**：

| 防护策略 | 实现机制 | 权衡与适用场景 |
|---------|----------|---------------|
| **所有权证明（PoW）挑战-响应抽检** | 命中已有块时，服务端不直接放行，而是随机指定多个字节偏移段 `[offset, length]` 与随机 `nonce`，要求客户端计算对应切片的哈希响应；服务端通过**实时读取对应块切片**或**Merkle Tree 多叶子路径证明**校验 | 显著提高“只知道 Hash 或仅持有部分内容”攻击者的伪造成本（若仅随机抽检部分字节，仍需结合抽检覆盖率评估漏检概率，不能等同于“绝对不可绕过”；实时读块校验也会增加对象存储读开销） |
| **租户/账号级去重隔离（推荐默认用于企业网盘）** | 块寻址键改用 `HMAC(tenant_secret, chunk_bytes)`，只在**同一用户或同一企业租户内**去重，彻底不做跨租户去重 | 牺牲了一部分跨用户公开文件去重空间，但从根本上消除跨租户存在性侧信道与合规风险 |
| **小文件禁用秒传 + 限频混淆** | 对低于一定阈值（如 < 1 MB）的文件始终要求走上传通道；对短时间高频探测不同 Hash 的账号限流并强制完整上传 | 小文件带宽成本极低，用极小代价消除暴力枚举敏感小文件内容的风险 |

---

### 3. 多端增量同步与双端离线冲突解决

#### 为什么采用“轻量通知（Poke）+ 游标增量拉取（Pull）”

不要把完整文件元数据变更列表直接塞进 WebSocket 推送包里，因为移动端切网、桌面休眠都会导致长连接丢包与乱序。更稳健的模式是**通知与数据解耦**：
- 每个 `namespace_id`（个人盘或共享文件夹）维护严格单调递增的逻辑版本号 `revision`；
- 每次提交都在 `sync_events` 表落盘一条以 `revision` 为主键的增量日志；
- 通知服务只通过 WebSocket / HTTP 长轮询向在线设备发一条几十字节的提醒（`{namespace_id, latest_revision}`）；
- 客户端拿本地持久化在 SQLite 里的 `local_cursor` 请求 `GET /sync/delta?cursor=local_cursor&limit=500`，按序拿到全部变更，下载缺失块并原子替换本地文件后，才推进 `local_cursor`。哪怕断网三天，重连后走同一套 `delta` 接口就能完整追平。

#### 双端离线编辑冲突：为什么绝不能静默覆盖（LWW）

假设设备 A 和设备 B 都在同步到 `v1` 后离线修改了 `budget.xlsx`：
1. 设备 A 先联网，提交 `base_version = v1`，元数据服务校验 `latest_version_id == v1` 通过，原子升为 `v2`。
2. 设备 B 随后联网，也带着 `base_version = v1` 请求 `commit_upload`。
3. 服务端乐观锁更新 `UPDATE files SET latest_version_id = :v3 WHERE file_id = :id AND latest_version_id = :v1` 影响行数为 0，立即返回 `409 Conflict` 以及当前最新的 `v2` 元数据。

**为什么不能按时间戳用“最后写入赢（Last-Write-Wins）”覆盖？**
因为网盘承载的是任意二进制格式（Excel、PSD、视频工程、PDF），服务端无法安全做语义级自动合并，且客户端本地时钟不可信。LWW 会导致其中一台设备的数小时编辑**在毫无察觉的情况下被静默丢弃**。

**标准处理策略——保留冲突副本（Conflict Copy）**：
- 服务端/客户端将设备 B 的内容落地为一个显式命名的冲突副本，例如 `budget (DeviceB 的冲突副本 2026-12-04).xlsx`（仍作为正常文件同步到所有设备，不丢任何字节），同时把原文件更新为 `v2`，由用户在本地对比后决定保留哪份；
- 若业务需要多人实时在线编辑同一份富文本文档并自动合并字符级变更，则属于专门的协同编辑引擎范畴（使用 OT 或 CRDT，见 [飞书协同编辑系统设计](./feishu-collab-doc)），而非通用文件块同步。

---

### 4. 历史版本与垃圾回收（GC）：防止并发秒传误删块

基于 CAS 不可变块，`file_versions` 天然支持历史版本回滚——恢复到 7 天前的版本，只需要把 `files.latest_version_id` 指向一条复用旧 `chunk_hashes` 清单的新版本记录（不覆写历史，保持版本号单调递增）。

真正的工程雷区在于**垃圾回收（GC）的并发竞态（TOCTOU 误删）**：

> **致命反例**：
> - `t1`：用户 A 删除了最后一个引用块 `H` 的文件版本，`chunks` 表里 `H` 的 `ref_count` 减为 0。
> - `t2`：用户 B 发起上传，包含内容恰好等于 `H` 的块；块索引服务查到 `H` 存在，让用户 B 秒传跳过上传。
> - `t3`：GC 线程看到 `H.ref_count == 0`，把对象存储里的物理对象 `H` 删掉了。
> - `t4`：用户 B 提交新版本成功，`ref_count` 加回到 1——但对象存储里的物理字节已经被删空！用户 B 以后下载该文件永远报 `404 / 数据损坏`。

**可靠解法：代际对象键 + 跨分片安全引用协议（离线全量 Mark-and-Sweep 为权威删除依据）**

> **为什么不能靠 `ref_count == 0` 直接触发物理删块？**
> 因为 `files` / `file_versions` 按 `namespace_id` 分片，而全局 `chunks` 索引按 `chunk_hash` 分片——两者跨库跨分片，**不存在单机本地事务可以同时原子更新元数据版本与块索引 `ref_count`**！因此任何在线 `ref_count` 都只能是**近似提示（hint）**，绝不能单独作为删除物理对象的权威条件。

1. **物理对象键带代际号**：`storage_key = <chunk_hash>_<generation_id>`，不直接用裸 `chunk_hash` 作物理路径，彻底避免“删除旧物理对象”与“新上传覆盖同一 Key”在对象存储最终一致性下互相踩踏。
2. **先保留（Lease）再提交，切勿先删后查**：
   - 上传/秒传阶段，先在 `chunks` 分片上为目标块续期一个**引用保护租约（`pin_until = NOW() + 24h`）**，且只允许复用 `state = 'ACTIVE'` 的块；
   - 随后在 `namespace` 元数据分片提交新 `file_version` 落盘，并通过异步 Outbox 事件记录块引用（不要求跨分片强同步事务）。
3. **两阶段安全标记 + 离线全量可达性扫描（唯一删除依据）**：
   - GC 绝不凭在线 `ref_count == 0` 立即删块，而是定期运行离线 **Mark-and-Sweep**：以某一全局快照水位 $T_0$ 扫描**全量有效 `file_versions` 引用的 `storage_key` 集合**（Mark），与对象存储/块表清单做差集，仅筛选出满足以下**全部条件**的候选块：`created_at < T_0 - 7天`、`pin_until < T_0` 且未被任何快照版本引用；
   - 第一阶段先将候选块原子切为 `state = 'DELETING'`（此后任何新上传/秒传看到 `DELETING` 一律按“不存在”处理，分配新 `generation_id` 重新上传），再等待一个完整宽限期（如 48 小时，覆盖所有在途会话与异步复制延迟）；
   - 第二阶段复核 `state = 'DELETING'` 且新快照中仍无任何引用后，才安全删除旧 `storage_key` 对应的物理对象并回收记录。

---

## 五、故障边界与条件变化追问

### 1. 上传一半断网 / 客户端超时重试幂等

- **分片层幂等**：每个分片按内容哈希寻址，且上传会话表记录 `(upload_id, chunk_index, chunk_hash, status)`；客户端重试上传同一分片，覆盖相同临时或代际对象键不产生副作用。
- **提交层幂等**：`commit_upload` 必须携带客户端生成的 `Idempotency-Key`（详见 [幂等性与热点 Key 设计](../hot-key-and-idempotency)）。如果在服务端已提交事务但响应丢包时客户端重试，服务端凭借同一事务写入的幂等记录直接重放原 `new_version_id`，既不会误报 `409 Conflict`，也不会凭空创建两份冲突副本。

### 2. 对象存储预签名 URL 过期

- **故障现象**：一个 30 GB 视频在弱网环境下需要传 4 小时，如果 `init_upload` 一次性签发了 30 分钟过期的 7,500 个预签名 URL，传到第 31 分钟后续分片全部返回 `403 Forbidden`。
- **工程处理**：
  1. 预签名 URL 有效期保持较短（如 15–30 分钟）以控制泄漏风险，同时**按批动态签发/续签**（例如客户端每次向 `POST /uploads/{upload_id}/presign` 申请接下来 20–50 个待传分片的 URL，遇到 403 自动续签重试）；
  2. 签发 URL 时必须在签名策略中锁定精确的 `Content-Length` 与 `Content-SHA256`（或 `Content-MD5`）以及单次 `PUT` 路径，防止恶意客户端拿着一个 4 MB 的预签名 URL 往对象存储灌入 50 GB 垃圾数据。

### 3. 大文件夹百万文件同步卡顿

- **故障现象**：开发者不小心把包含 30 万个小文件的 `node_modules` 或训练图片集拖进同步目录，直接触发三重灾难：本地文件监听（inotify / FSEvents）事件风暴、服务端 `sync_events` 短时间暴涨几十万行、另一台笔记本一开机拉取全量目录把本地磁盘 I/O 和界面卡死。
- **工程应对**：
  1. **客户端批量合并与防抖（Coalescing & Debounce）**：对同一路径 1–2 秒内的连续编辑/临时文件写删合并为一次提交；把成百上千个小文件的元数据请求打包为批量接口（`batch_init` / `batch_commit`），减少 RTT 与元数据事务数；
  2. **按需占位同步（Virtual File System / Smart Sync）**：新设备登录或面对百万级共享目录时，默认只同步目录元数据创建“云端占位符”，不立刻下载全部文件内容，用户双击打开或显式点击“离线保留”时再按需拉块；
  3. **分页拉取与热点限流**：`sync/delta` 强制按 `cursor` 分页（如每页 500–1,000 条）并支持断点续拉；目录视图采用虚拟滚动 + 游标分页，同时提供 `.syncignore` 忽略规则和单目录文件数告警阈值。

### 4. 条件变化追问：升级为“千人团队共享文件夹 + 细粒度权限”怎么演进？

面试官常在最后 5 分钟突然把个人网盘改成企业团队网盘。变化会直接击中三个原假设：

1. **单 `namespace` 写热点与版本号争抢**：千人高频往同一个共享根目录写文件时，单行自增 `revision` 锁竞争会变成写瓶颈。演进方向是把锁粒度按子团队/共享空间拆成独立 `namespace_id`，并对高频元数据写入做批处理聚合推进 `revision`。
2. **变更广播扇出爆炸**：一个人改了文件，需要通知 1,000 台在线设备；如果每人每秒改一次就是百万级推送。演进方向是在通知服务层对同一 `namespace_id` 的在线订阅者做 **Pub/Sub 路由 + 秒级通知合并**（1 秒内多次变动只推一条最新 `revision`），并结合退避抖动错开千台设备同一毫秒回源拉 `delta` 的惊群效应。
3. **撤权瞬间生效与预签名 URL 窗口**：把某员工移出机密文件夹后，如果他手里还握着已签发的预签名直连下载 URL，在链接自然过期前依然可以直接从 CDN/对象存储拉块——**仅仅缩短预签名 TTL 只能压缩暴露窗口，无法让已签发直连链接实时失效**！如果业务要求“撤权秒级阻断”，高敏文件不能采用长直连预签名 URL，而应改走**实时鉴权下载代理（流式透传校验会话与 ACL）**、撤销对应签发凭据/边缘签权 Cookie，或在客户端结合企业 KMS 客户托管密钥（CMEK）与设备端远程擦除机制。
