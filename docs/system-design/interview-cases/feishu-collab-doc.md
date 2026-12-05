---
title: 飞书协同编辑系统设计
---

# 飞书协同编辑系统设计

> **面试场景：** 字节跳动飞书 / 腾讯文档 / 钉钉 后端高级工程师 / 系统设计面试  
> **练习说明：** 本文为模拟设计练习；无出处的规模、阈值与方案均为教学假设，不代表产品内部实现或真实面试记录。

## 题目背景

**面试官常见提问方式：**

> "请设计一个协同编辑系统，类似飞书文档或 Google Docs。多个用户可以同时编辑同一份文档，修改需要实时同步给所有协作者，且不能出现内容丢失或冲突。P99 同步延迟要求 < 500ms，如何设计？"

**业务背景：**

协同编辑是所有现代协作工具的核心功能，技术难度极高——在分布式环境下，多个用户同时对同一份文档进行修改，如何保证所有客户端最终看到一致的内容？这是经典的分布式一致性问题，但要在毫秒级延迟下解决，且对象是结构复杂的富文本文档（不是简单的 key-value）。

**飞书文档的特殊性：**
- 块级编辑模型（Block-based）：文档由段落/表格/图片等 Block 组成，每个 Block 是独立编辑单元
- 支持富文本：粗体/斜体/链接/代码块/嵌套列表
- 支持离线编辑：断网后本地编辑，重连后同步
- 支持历史版本：任意时刻的文档快照

**规模量级（教学假设）：**

- MAU：100,000,000+
- 日活文档：10,000,000+（每天有编辑操作的文档，假设日均每文档产生 1,000 次 op，总计约 **100 亿 ops/天**）
- 同时编辑人数最多的单文档：1,000+ 人并发编辑（公司全员文档）
- 单活跃编辑者操作频率：约 5 op/s（持续打字窗口）
- 全局 op 写入速率：日均 `100 亿 ÷ 86,400s ≈ 11.6 万 ops/s`，按工作日高峰系数 3× 估算峰值约 **35 万 ops/s**
- P99 同步延迟 < 500ms（从用户 A 提交 op 到用户 B 看到变化）

## 关键指标估算

| 指标 | 估算过程 | 结果 |
|------|----------|------|
| 峰值 op QPS（单超大文档） | 1,000 人同时打字 × 5 op/s | **5,000 ops/s**（单文档瓶颈） |
| 全局 op QPS（日均 / 峰值） | 日均：10M 文档 × 1,000 ops/天 ÷ 86,400s ≈ 11.6 万 ops/s；峰值（×3） | 日均 **~11.6 万 ops/s**，峰值 **~35 万 ops/s** |
| WebSocket 连接数 | 100M DAU × 平均 20% 同时在线（工作时段） | **20M 长连接** |
| 文档 Snapshot 大小 | 平均文档 1,000 Block × 每 Block 200B | **~200 KB/文档** |
| Op 每日新增存储 | 10M 文档 × 1,000 ops/文档 × 平均 50B/op | **~500 GB/天**（未压缩） |
| Snapshot 存储量（1 亿份快照） | 10M 文档 × 每 100 次 op 一次快照（10 份/文档 → 1 亿份）× 200 KB | **~20 TB**（未压缩；gzip 后可降至数 TB） |

## 高层架构

```mermaid
graph TB
    subgraph 客户端
        C1[飞书客户端A\niOS/Web]
        C2[飞书客户端B\nmacOS]
        C3[飞书客户端C\nWeb]
    end

    subgraph 接入层
        WS[WebSocket 服务集群\n长连接管理]
    end

    subgraph 核心服务
        OT[OT 服务器\n操作变换引擎]
        RM[房间管理服务\nRoom Manager]
        VER[版本管理服务]
    end

    subgraph 存储层
        OPQ[(Op 队列\nRedis Stream)]
        OPS[(Op 持久化\nMySQL/TiDB)]
        SNAP[(快照存储\n对象存储 OSS)]
        DOC[(文档元数据\nMySQL)]
    end

    C1 & C2 & C3 <-->|WebSocket 双向通信| WS
    WS <-->|op 转发| OT
    OT <-->|版本管理| VER
    OT -->|持久化 op| OPS
    OT -->|op 队列| OPQ
    VER -->|快照读写| SNAP
    RM -->|房间状态| Redis
```

## 核心设计决策

### 决策1：OT vs CRDT——选择 OT + 中央服务器

这是协同编辑系统最核心的架构决策。

**两种主流技术路线对比：**

| 特性 | OT（操作变换）| CRDT（无冲突复制数据类型）|
|------|-------------|----------------------|
| **核心思想** | 通过变换函数解决并发冲突，需要中央服务器定序 | 数据结构本身保证收敛，无需中央协调 |
| **中央服务器** | **必须有**（负责 op 定序和变换） | 不需要（P2P 可行） |
| **实现复杂度** | 中等（变换函数需要精确实现） | 高（富文本 CRDT 极其复杂） |
| **内存开销** | 低（只存当前文档状态） | 高（墓碑标记永不删除） |
| **富文本支持** | 成熟（Google Docs、飞书都用 OT） | 复杂（Yjs 等库在探索，但问题多） |
| **离线支持** | 可以（重连后提交本地 op，服务端 OT 处理）| 原生支持（本地CRDT状态直接合并） |
| **代表产品** | **飞书、Google Docs、腾讯文档** | Notion（部分功能）、Linear |

**本例选择 OT + 中央服务器的理由：**

1. 典型企业云文档本身依赖中央服务器做持久化与权限校验，不需要纯 P2P 场景
2. 中央服务器定序可显著降低 OT 的拓扑复杂度（无需去中心化 OT 的 TP2 性质）
3. 复杂富文本格式（合并单元格、嵌套列表、跨块样式）在早中期 CRDT 生态中边界问题较多
4. 中央服务器便于统一执行文档/块级权限校验（服务端可直接拒绝无权限写操作）

**OT vs CRDT 的条件取舍：**

| 维度 | OT（本例候选方案） | CRDT |
|------|-------------------|------|
| 架构要求 | 需要中央服务器建立操作全序 | 支持真正 P2P，无需中心节点 |
| 实现复杂度 | transform 函数与双向状态同步需严格实现 | 每种数据类型需独立实现 merge 语义（富文本 CRDT 复杂） |
| 富文本支持 | 工程验证周期长（Google Docs 等长期采用） | 富文本 CRDT（如 Yjs/Peritext）近年已趋成熟 |
| 离线编辑 | 离线堆积大量 op 后与服务端并发 op 多步变换成本高 | 天然支持长时间离线合并，收敛语义更强 |
| 内存开销 | 较低（服务端维护版本与操作日志） | 较高（需保存逻辑时钟与墓碑/元信息） |
| **选型取舍要点** | 有稳定中心服务、强权限校验、块级文档缩小冲突域时，OT 工程可控；若强调长时间离线协作或去中心化同步，优先评估 CRDT | |

> **延伸讨论**：新一代离线优先协作产品（如 Linear、部分笔记工具）更多采用 CRDT。面试中如果被追问“如果改为支持长时间离线多端编辑，OT 会遇到什么瓶颈？”，可以顺着“离线 op 堆积导致重连变换爆炸与冲突率上升 → 需评估快照覆盖、分支合并或迁移 CRDT”展开分析。

### 决策2：OT 核心原理与实现

**Operation（操作）的数据结构：**

```typescript
interface Operation {
  type: "insert" | "delete" | "retain" | "format";
  position: number;       // 操作位置（字符级别）
  content?: string;       // 插入内容
  length?: number;        // 删除或保留长度
  attributes?: Record<string, any>;  // 格式化属性 {bold: true}
  
  // OT 控制元数据
  doc_id: string;         // 文档 ID
  client_id: string;      // 客户端 ID
  base_version: number;   // 该操作基于的文档版本号
  op_id: string;          // 操作唯一 ID（UUID）
}
```

**OT 双向变换（Transform）原理：**

OT 的核心契约不是单向函数，而是**双向变换 `(op1', op2') = transform(op1, op2)`**：
- 假设 `op1` 与 `op2` 基于**同一个文档状态 `S`** 并发产生；
- 返回值 `(op1', op2')` 满足收敛性（TP1）：
  $$\text{apply}(\text{apply}(S, op_1), op_2') = \text{apply}(\text{apply}(S, op_2), op_1')$$
- 语义分工清晰：
  - `op1'` 是**在 `op2` 已经执行之后**，再应用 `op1` 所需的变换结果；
  - `op2'` 是**在 `op1` 已经执行之后**，再应用 `op2` 所需的变换结果。

假设文档初始状态为 `"Hello"`：

- 客户端 A 在位置 5 插入 `" World"`（`op_A`：insert at 5）
- 客户端 B 在位置 0 插入 `"Say: "`（`op_B`：insert at 0）

服务器先收到 `op_A` 并执行（文档变为 `"Hello World"`），随后收到并发的 `op_B`：

```
双向变换：(op_B', op_A') = transform(op_B, op_A)
  - op_B'（在 op_A 已执行后应用）：仍在位置 0 插入 "Say: "
  - op_A'（在 op_B 已执行后应用）：位置偏移 +len("Say: ")=5，变为在位置 10 插入 " World"

1. 服务端（已执行 op_A → "Hello World"）：
   应用 op_B'（pos=0 插入 "Say: "）→ "Say: Hello World"
2. 客户端 B（本地已执行 op_B → "Say: Hello"，收到服务端广播的 op_A）：
   计算 (op_B', op_A') = transform(op_B, op_A)
   应用 op_A'（pos=10 插入 " World"）→ "Say: Hello World"
   同时将本地在途操作更新为 op_B'（供后续冲突变换使用）
```

**OT 双向变换函数实现（简化版，含同位置插入 tie-breaker）：**

```python
def transform(op1, op2):
    """
    双向变换：输入基于同一文档状态的并发操作 (op1, op2)，
    返回 (op1_prime, op2_prime)，满足：
      apply(apply(doc, op1), op2_prime) == apply(apply(doc, op2), op1_prime)
    其中：
      - op1_prime：op2 已应用后，应执行的 op1 变换版本
      - op2_prime：op1 已应用后，应执行的 op2 变换版本
    """
    if op1.type == "insert" and op2.type == "insert":
        # 同位置插入必须使用确定性 tie-breaker（按 client_id 字典序排在前的保持原位，后者向后偏移）
        op1_comes_first = (
            op1.position < op2.position
            or (op1.position == op2.position and op1.client_id < op2.client_id)
        )
        if op1_comes_first:
            op1_prime = op1
            op2_prime = op2.with_position(op2.position + len(op1.content))
        else:
            op1_prime = op1.with_position(op1.position + len(op2.content))
            op2_prime = op2
        return op1_prime, op2_prime

    elif op1.type == "insert" and op2.type == "delete":
        if op1.position <= op2.position:
            # op1 在删除区间起点之前（或恰好在起点）插入
            return op1, op2.with_position(op2.position + len(op1.content))
        elif op1.position >= op2.position + op2.length:
            # op1 在删除区间之后插入
            return op1.with_position(op1.position - op2.length), op2
        else:
            # op1 落在删除区间内部：op1' 落在删除起点，op2' 拆分为避开新插入文本的两段删除
            return op1.with_position(op2.position), split_delete_around_insert(op2, op1)

    elif op1.type == "delete" and op2.type == "insert":
        # 对称复用 (insert, delete) 逻辑
        op2_prime, op1_prime = transform(op2, op1)
        return op1_prime, op2_prime

    # ... 其他情况（delete + delete, format 等）
```

**服务端 OT 处理流程：**

```python
class OTServer:
    def __init__(self):
        self.doc_locks = {}  # 文档级别锁

    def process_op(self, incoming_op):
        doc_id = incoming_op.doc_id

        with self.doc_locks[doc_id]:
            # 1. 获取服务端当前文档版本
            server_version = self.get_current_version(doc_id)
            client_base_version = incoming_op.base_version

            # 2. 获取从 client_base_version 到 server_version 之间已落盘的并发 op
            concurrent_ops = self.get_ops_since(doc_id, client_base_version)

            # 3. 按时间序将 incoming_op 针对每个已执行的 server_op 做变换
            #    注意变换方向：transform(client_op, server_op) 的第一个返回值才是
            #    “在 server_op 已应用之后应执行的 client_op'”
            transformed_client_op = incoming_op
            for server_op in concurrent_ops:
                transformed_client_op, _ = transform(transformed_client_op, server_op)

            # 4. 应用变换后的 client_op' 到权威文档
            new_version = server_version + 1
            self.apply_op(doc_id, transformed_client_op, new_version)

            # 5. 持久化变换后的 op（带最终服务端版本号）
            transformed_client_op.server_version = new_version
            self.save_op(transformed_client_op)

            # 6. 广播给该文档的所有其他协作者
            self.broadcast(doc_id, transformed_client_op, exclude=incoming_op.client_id)

            # 7. 返回确认给提交者（含最终版本号）
            return {"status": "ok", "server_version": new_version}
```

### 决策3：文档数据模型（Block-based）

飞书文档采用**块级数据模型**（Block-based Model），而非字符级模型（Operational Transformation 的传统实现方式）。

```typescript
// 飞书文档的逻辑树结构
interface Document {
  doc_id: string;
  root_block_id: string;  // 根 Block
  version: number;
}

interface Block {
  block_id: string;       // 全局唯一 ID（UUID）
  doc_id: string;
  parent_id: string | null;  // 父 Block（文档结构树）
  block_type: "paragraph" | "heading" | "table" | "image" | "code" | "list_item";
  content: BlockContent;  // 根据类型不同，内容结构不同
  children: string[];     // 子 Block ID 列表（有序）
  created_at: Date;
  updated_at: Date;
  version: number;        // Block 级别版本号
}

interface ParagraphContent {
  type: "paragraph";
  text: RichTextSpan[];   // 富文本段落
}

interface RichTextSpan {
  text: string;
  attributes: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    color?: string;
    link?: string;
  };
}
```

**Block 级操作（Op 粒度为 Block 级别）：**

```typescript
// Block 级操作类型
type BlockOp = 
  | { type: "insert_block"; parent_id: string; index: number; block: Block }
  | { type: "delete_block"; block_id: string }
  | { type: "update_block"; block_id: string; content: BlockContent }  // 富文本内容变更
  | { type: "move_block"; block_id: string; new_parent: string; new_index: number }
```

**Block 级模型的优势：**

1. **冲突范围缩小**：两个用户编辑不同 Block 时完全不冲突，只有编辑同一 Block 时才需要 OT 处理
2. **协作体验更好**：可以精确显示"谁正在编辑哪个 Block"（实时光标）
3. **历史版本效率高**：只需记录变化的 Block，不需要保存完整文档

### 决策4：离线编辑

**客户端离线编辑流程：**

```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as OT服务器

    Note over C: 正常在线编辑
    C->>S: op (base_version=100)
    S-->>C: ack (server_version=101)

    Note over C: 网络断开
    C->>C: 本地执行 op_A (base_version=101)
    C->>C: 本地执行 op_B (base_version=101, 基于op_A)
    C->>C: 本地执行 op_C (base_version=101, 基于op_A+op_B)
    Note over C: ops 缓存在本地队列

    Note over C: 网络恢复
    C->>S: op_A (base_version=101)
    S->>S: 与服务端并发ops进行OT变换
    S-->>C: ack (server_version=108, 含服务端并发ops)

    C->>S: op_B' (base_version=108, 变换后的op_B)
    S-->>C: ack (server_version=109)

    C->>S: op_C' (base_version=109)
    S-->>C: ack (server_version=110)

    Note over C: 客户端重放服务端并发ops，文档一致
```

**客户端本地 OT 状态机（必须双向保留并更新 `pending_op'` 与 `buffer_op'`）：**

经典的 Jupiter / Google Docs 客户端 OT 状态机维护两个本地槽位：`pending_op`（已发往服务端、等待 ACK 的单个在途操作）和 `buffer_ops`（在途期间或离线时继续产生、尚未发送的本地操作缓冲，工程上可合并为单个复合 `buffer_op`）。收到远端广播 `remote_op` 时，**绝不能只取 `remote_op'` 而丢弃另一半变换结果**——必须同时把 `pending_op` 更新为 `pending_op'`、把 `buffer_ops` 中的每个操作更新为 `buffer_op'`，否则后续远端操作到达或发往服务端的缓冲操作都会基于过期坐标产生偏移错乱。

```python
class ClientOTEngine:
    def __init__(self, initial_version=0):
        self.server_version = initial_version
        self.pending_op = None    # 已发送给服务端、等待 ACK 的在途 op（同一时刻最多 1 个）
        self.buffer_ops = []      # 本地已执行、尚未发送的缓冲 op 队列（离线或等待 ACK 时积累）
        self.local_doc = Document()

    def apply_local_op(self, op):
        # 立即在本地执行，保证打字零延迟体验
        self.local_doc.apply(op)

        if network.is_connected() and self.pending_op is None:
            op.base_version = self.server_version
            self.pending_op = op
            network.send(op)
        else:
            # 有在途 op 或当前离线，先缓存在本地队列（可在发送前 compose 合并）
            self.buffer_ops.append(op)

    def on_server_ack(self, server_version):
        # 服务端确认了当前的 pending_op，推进基准版本号
        self.server_version = server_version
        self.pending_op = None

        # 发送下一个缓冲 op（此时它已针对之前所有远端 op 完成变换，且携带最新 base_version）
        if self.buffer_ops and network.is_connected():
            next_op = self.buffer_ops.pop(0)
            next_op.base_version = self.server_version
            self.pending_op = next_op
            network.send(next_op)

    def on_server_broadcast(self, remote_op):
        # 推进客户端已知的服务端版本
        self.server_version = remote_op.server_version
        transformed_remote = remote_op

        # 1. 与在途 pending_op 做双向变换，必须保留更新后的 pending_op'
        if self.pending_op is not None:
            transformed_remote, self.pending_op = transform(
                transformed_remote, self.pending_op
            )

        # 2. 依次与缓冲队列中的 buffer_op 做双向变换，并原地更新为 buffer_op'
        new_buffer = []
        for buf_op in self.buffer_ops:
            transformed_remote, transformed_buf = transform(transformed_remote, buf_op)
            new_buffer.append(transformed_buf)
        self.buffer_ops = new_buffer

        # 3. 将经过所有本地未确认操作变换后的远端 op 应用到本地文档
        self.local_doc.apply(transformed_remote)
```

### 决策5：历史版本与 Snapshot

**快照策略：**

不能无限保存所有 op（会导致恢复文档时需要回放数千个 op，极慢）。采用定期快照 + 增量 op 回放。

```python
class VersionManager:
    SNAPSHOT_INTERVAL = 50  # 每 50 个 op 创建一次快照
    
    def should_create_snapshot(self, doc_id, current_version):
        return current_version % self.SNAPSHOT_INTERVAL == 0
    
    def create_snapshot(self, doc_id, version, doc_state):
        """将当前完整文档状态序列化并存到 OSS"""
        snapshot_data = doc_state.serialize()  # JSON/Protobuf 序列化
        key = f"snapshots/{doc_id}/v{version}.snapshot"
        oss.put(key, snapshot_data)
        
        # 记录快照元数据
        db.insert_snapshot_record(doc_id, version, key, len(snapshot_data))
    
    def restore_to_version(self, doc_id, target_version):
        """恢复文档到任意历史版本"""
        # 1. 找到最近的快照（不超过 target_version）
        snapshot = db.get_latest_snapshot_before(doc_id, target_version)
        
        # 2. 从 OSS 加载快照
        doc = Document.deserialize(oss.get(snapshot.storage_key))
        
        # 3. 回放快照版本到目标版本之间的 ops（最多 50 个 op）
        ops_to_replay = db.get_ops(doc_id, snapshot.version, target_version)
        for op in ops_to_replay:
            doc.apply(op)
        
        return doc  # 最多只需回放 50 个 op，速度快
```

**Snapshot 间隔选择（N=50）的数学依据：**

| 参数 | 数值 | 说明 |
|------|------|------|
| 平均 op 大小 | ~100 bytes | 插入/删除/格式化操作 |
| op 回放速度 | ~10,000 ops/s | 单线程内存操作 |
| N=50 时回放耗时 | 50 ÷ 10,000 = **5 ms** | 用户打开文档的额外等待 |
| N=500 时回放耗时 | 500 ÷ 10,000 = **50 ms** | 勉强可接受 |
| N=50 时 Snapshot 存储成本 | 每 50 ops 一次快照，文档有 10,000 ops → 200 次快照 × 平均文档大小 500KB = **100 MB/文档** | 偏高 |
| 实际策略 | **动态间隔**：小文档 N=100，大文档（>100页）N=500，后台低峰期强制 snapshot | 平衡存储与恢复速度 |

**存储层设计：**

```sql
-- Op 历史表（按 doc_id + version 排序）
CREATE TABLE `doc_op` (
  `op_id`         VARCHAR(36) NOT NULL COMMENT 'UUID',
  `doc_id`        VARCHAR(36) NOT NULL,
  `server_version` INT        NOT NULL COMMENT '服务端全局版本号',
  `client_id`     VARCHAR(36) NOT NULL COMMENT '提交者客户端ID',
  `user_id`       BIGINT      NOT NULL,
  `op_type`       VARCHAR(20) NOT NULL COMMENT 'insert_block/delete_block等',
  `op_data`       JSON        NOT NULL COMMENT '操作内容（序列化后的Op对象）',
  `created_at`    DATETIME(3) NOT NULL,
  PRIMARY KEY (`op_id`),
  UNIQUE KEY `uk_doc_version` (`doc_id`, `server_version`),
  INDEX `idx_doc_created` (`doc_id`, `created_at`)
) ENGINE=InnoDB;

-- 快照元数据表
CREATE TABLE `doc_snapshot` (
  `snapshot_id`   BIGINT      NOT NULL AUTO_INCREMENT,
  `doc_id`        VARCHAR(36) NOT NULL,
  `version`       INT         NOT NULL COMMENT '快照对应的文档版本号',
  `storage_key`   VARCHAR(200) NOT NULL COMMENT 'OSS存储路径',
  `size_bytes`    INT,
  `created_at`    DATETIME    NOT NULL,
  PRIMARY KEY (`snapshot_id`),
  INDEX `idx_doc_version` (`doc_id`, `version` DESC)
) ENGINE=InnoDB;
```

### 决策6：权限控制

```python
class PermissionService:
    def check_write_permission(self, user_id, doc_id, op):
        # 1. 文档级权限
        perm = db.get_permission(user_id, doc_id)
        
        if perm == "view_only":
            raise PermissionError("只读用户不能编辑文档")
        
        if perm == "comment_only":
            # 只能添加评论，不能修改正文
            if op.type not in ["insert_comment", "delete_comment"]:
                raise PermissionError("当前权限只能添加评论")
        
        # 2. Block 级权限（锁定区域）
        if op.block_id:
            block_lock = redis.get(f"block_lock:{op.block_id}")
            if block_lock and block_lock != user_id:
                # 该区域被其他用户锁定（但飞书不实现"排他锁"，只显示光标）
                pass  # 飞书选择不锁定，显示光标提示即可

    def show_realtime_cursors(self, doc_id):
        """实时光标：显示其他用户当前编辑位置"""
        # 所有编辑者的光标位置通过 WebSocket 广播
        # 不是 op，不需要 OT，直接转发最新位置即可
        pass
```

## 详细设计

### OT 冲突解决时序图

```mermaid
sequenceDiagram
    participant CA as 客户端A
    participant SRV as OT服务器
    participant CB as 客户端B

    Note over CA,CB: 初始文档版本 = v10，内容 = "Hello"

    par 并发操作
        CA->>SRV: op_A: insert " World" at pos=5, base_version=10
        CB->>SRV: op_B: insert "Say: " at pos=0, base_version=10
    end

    Note over SRV: 服务器先收到 op_A
    SRV->>SRV: 应用 op_A，文档 = "Hello World", version=11
    SRV->>SRV: 保存 op_A (server_version=11)
    SRV-->>CA: ACK (server_version=11)
    SRV->>CB: 广播 op_A (server_version=11)

    Note over SRV: 服务器收到 op_B (base_version=10)
    SRV->>SRV: concurrent_ops = [op_A] (v10→v11)
    SRV->>SRV: (op_B', _) = transform(op_B, op_A)
    Note over SRV: op_B': 在 pos=0 插入 "Say: "，位置不变
    SRV->>SRV: 应用 op_B'，文档 = "Say: Hello World", version=12
    SRV-->>CB: ACK (server_version=12)
    SRV->>CA: 广播 op_B' (server_version=12)

    Note over CA: 客户端A收到 op_B'
    CA->>CA: 本地文档已是 "Hello World"
    CA->>CA: 应用 op_B'：insert "Say: " at pos=0
    CA->>CA: 文档 = "Say: Hello World" ✓

    Note over CB: 客户端B收到 op_A（此时 pending_op = op_B）
    CB->>CB: 本地已应用 op_B（文档 = "Say: Hello"）
    CB->>CB: (op_A', op_B') = transform(op_A, op_B)
    Note over CB: op_A': insert " World" at pos=10（偏移 5 个字符）；pending_op 更新为 op_B'
    CB->>CB: 应用 op_A'：文档 = "Say: Hello World" ✓

    Note over CA,CB: 最终状态一致 ✓
```

### 实时协作感知（Awareness）

```mermaid
sequenceDiagram
    participant CA as 用户A（正在编辑段落2）
    participant SRV as 服务器
    participant CB as 用户B（正在浏览）

    CA->>SRV: awareness_update {user_id: A, cursor: {block_id: "block_002", offset: 15}}
    Note over SRV: awareness 消息不经过 OT，直接广播
    SRV->>CB: awareness_update {user_id: A, cursor: ...}
    CB->>CB: 在段落2第15字符处显示"A的光标"（蓝色光标指示）
```

**光标位置的 OT 变换（CursorOp）：**

当用户 A 在位置 10 插入 5 个字符，而用户 B 的光标也在位置 10 时，B 的光标位置必须同步更新：

```python
def transform_cursor(cursor_pos: int, op: Operation) -> int:
    """将光标位置相对于已应用的 op 进行变换"""
    if op.type == "INSERT":
        if op.position <= cursor_pos:
            return cursor_pos + len(op.content)  # 插入点在光标前，光标后移
        return cursor_pos  # 插入点在光标后，光标不变
    elif op.type == "DELETE":
        if op.position + op.length <= cursor_pos:
            return cursor_pos - op.length  # 删除在光标前，光标前移
        elif op.position <= cursor_pos:
            return op.position  # 光标在删除范围内，移到删除起点
        return cursor_pos
```

飞书中每个用户的光标是独立的 `CursorState`，广播给同文档其他用户时，接收方需对本地未 ack 的 op 序列依次调用 `transform_cursor`，确保显示位置正确。

### 接口设计

**文档编辑 WebSocket 协议**

```typescript
// 客户端 → 服务端
interface ClientMessage {
  type: "submit_op" | "awareness_update" | "request_sync";
  op?: Operation;
  awareness?: AwarenessState;
  base_version?: number;
}

// 服务端 → 客户端
interface ServerMessage {
  type: "ack" | "op_broadcast" | "awareness_broadcast" | "sync_response" | "error";
  
  // ack
  server_version?: number;
  
  // op_broadcast（其他用户的操作广播）
  op?: Operation;
  
  // sync_response（重连后的全量同步）
  snapshot?: DocumentSnapshot;
  pending_ops?: Operation[];
}
```

**文档历史版本 HTTP API**

```
GET /api/v1/docs/{doc_id}/history?page=1&size=20
Response:
{
  "versions": [
    {"version": 125, "user_id": 1001, "user_name": "张三", "changed_at": "2024-06-01T12:00:00Z", "summary": "修改了第3段"},
    {"version": 100, "user_id": 1002, "user_name": "李四", "changed_at": "2024-06-01T10:00:00Z", "summary": "添加了表格"}
  ]
}

GET /api/v1/docs/{doc_id}/restore?version=100
Response: 恢复到指定版本的文档内容
```

## 踩过的坑 / 生产经验

### 坑1：OT Transform 函数缺少同位置 Tie-Breaker 导致双向分叉

**现象：** 两个用户同时在同一位置打字，两端最终看到的字符顺序相反甚至出现内容错位。

**根因：** 当两个 `insert` 落在完全相同的 `position` 时，如果两边都保持原位置不变，就会出现 `apply(apply(doc, A), B') != apply(apply(doc, B), A')` 的收敛破坏：

```python
# 错误实现：同位置插入没有 tie-breaker，两端结果互相颠倒（"AB" vs "BA"）
def transform_insert_insert_WRONG(op1, op2):
    if op1.position == op2.position:
        return op1, op2  # ← 错误！两端都插在原位，最终顺序不一致
```

```python
# 正确实现：双向变换 + 按 client_id 字典序做确定性 tie-breaker
def transform_insert_insert_CORRECT(op1, op2):
    if op1.position < op2.position or (
        op1.position == op2.position and op1.client_id < op2.client_id
    ):
        # op1 排在前，op2 排在后（向后偏移 len(op1.content)）
        return op1, op2.with_position(op2.position + len(op1.content))
    else:
        # op2 排在前，op1 排在后（向后偏移 len(op2.content)）
        return op1.with_position(op1.position + len(op2.content)), op2
```

**推荐验证方式：** 用 **Property-Based Testing（基于属性的测试）** 随机生成大量并发 op 对，自动校验 OT 收敛性（TP1）：

```python
from hypothesis import given, strategies as st

@given(
    doc=st.text(min_size=5, max_size=100),
    ops_ab=st.lists(random_op_strategy, min_size=2, max_size=2)
)
def test_ot_convergence(doc, ops_ab):
    """
    OT 收敛性（TP1）测试：
    (op_a', op_b') = transform(op_a, op_b)
    必须满足 apply(apply(doc, op_a), op_b') == apply(apply(doc, op_b), op_a')
    """
    op_a, op_b = ops_ab[0], ops_ab[1]
    op_a_prime, op_b_prime = transform(op_a, op_b)

    # Path 1: 先应用 A，再应用 op_b'
    doc_1 = apply(apply(doc, op_a), op_b_prime)

    # Path 2: 先应用 B，再应用 op_a'
    doc_2 = apply(apply(doc, op_b), op_a_prime)

    assert doc_1 == doc_2, f"OT convergence violation! op_a={op_a}, op_b={op_b}"
```

在协同编辑引擎研发中，通常会对上万组随机生成的并发编辑序列持续执行这类性质测试，以暴露手工单测难以覆盖的边界收敛漏洞。

### 坑2：大文档历史 Op 回放极慢

**现象：** 某个大文档（会议纪要积累了 1 年，约 5 万个 op），用户查看 1 个月前的历史版本时，需要等待 30 秒以上。

**根因：** 快照间隔太长（每 500 个 op 一个快照），回放最多需要回放 500 个 op；而 5 万个 op 的文档有很长的"初始化"阶段没有快照。

**解决方案：**

1. **强制定期快照**：对于 op 数量 > 1000 的文档，快照间隔从每 500 个 op 降低到每 50 个 op
2. **后台补建快照**：对现有大文档，后台任务异步补建快照（不影响线上服务）
3. **快照压缩**：大文档快照用 gzip 压缩后存 OSS，节省存储并加快加载

```python
def backfill_snapshots(doc_id):
    """为大文档补建快照"""
    ops = db.get_all_ops(doc_id)
    doc = Document()
    
    for i, op in enumerate(ops):
        doc.apply(op)
        if i % 50 == 49:  # 每50个op创建一个快照
            snapshot_data = doc.serialize()
            compressed = gzip.compress(snapshot_data)
            key = f"snapshots/{doc_id}/v{op.server_version}.snapshot.gz"
            oss.put(key, compressed)
            db.insert_snapshot_record(doc_id, op.server_version, key)
```

### 坑3：重连时文档状态不一致（脏读）

**现象：** 用户网络波动后重连，本地文档和服务器文档不一致，用户看到"乱码"或"文档内容倒退"。

**根因：** 重连时客户端发送了本地缓存的 op（base_version 是断线前的），但在重连过程中，服务器已经处理了其他用户的大量 op，导致 OT 变换需要处理大量并发 op，某些边界情况处理不正确。

**解决方案：**

```python
def handle_reconnect(doc_id, client_base_version):
    server_version = get_current_version(doc_id)
    
    if server_version - client_base_version > MAX_OPS_FOR_INCREMENTAL_SYNC:
        # 差距太大（>200个op），发送完整快照（全量同步）
        snapshot = get_latest_snapshot(doc_id)
        ops_after_snapshot = get_ops(doc_id, snapshot.version, server_version)
        return {
            "type": "full_sync",
            "snapshot": snapshot,
            "ops": ops_after_snapshot,
            "server_version": server_version
        }
    else:
        # 差距小，发送增量 op
        missing_ops = get_ops(doc_id, client_base_version, server_version)
        return {
            "type": "incremental_sync",
            "ops": missing_ops,
            "server_version": server_version
        }
```

## 扩展考点

### 追问方向

**Q：如何实现评论/批注功能（Comments）？**

评论与正文内容解耦：
- 评论锚定到文档的特定 Block 范围（通过 block_id + 起止 offset 标记）
- 评论本身存储在独立的 comment 表，不走 OT（评论是独立的实体，不需要冲突解决）
- 当被注释的文本被删除时，评论标注为"已失效"

**Q：如何处理文档被大量用户同时编辑时的服务端压力？**

- 文档维度水平分片：通过 doc_id 路由，同一文档的所有操作路由到同一个 OT 服务实例（避免分布式 OT）
- 文档实例化：每个活跃文档在某个 OT 服务节点上有一个"文档实例"（内存中持有当前版本），无需每次查 DB
- 内存快照 + 定时持久化：文档实例定时将状态持久化到 DB，重启时从 DB 恢复

**Q：飞书多端同步（手机+电脑+Web）如何保证最终一致？**

所有客户端都通过同一个 OT 服务器同步，服务器是唯一的权威版本。多端切换时，新客户端连接后先请求服务端当前版本（全量 Sync 或增量 Sync），然后进入正常 OT 流程。

### 边界 Case

- **文档被删除时仍有人在编辑**：文档删除后，OT 服务器拒绝后续 op 提交（返回错误），客户端收到后提示用户"文档已被删除或无权访问"
- **超大文档（100MB）**：分页加载 Block，只加载可视区域附近的 Block；不可见区域的 Block 不参与实时 OT（延迟加载）
- **恶意大量 op 攻击**：限制单用户 op 提交频率（每秒最多 50 个 op），超出部分丢弃并告警

### 演进路径

```
v1.0：单用户编辑 + 自动保存（每 30s 保存）
  ↓
v2.0：锁定编辑（同一时刻只有一人能编辑）
  ↓
v3.0：OT 协同编辑（字符级别）
  ↓
v4.0：Block 级别 OT + 富文本支持
  ↓
v5.0：离线编辑 + 移动端优化
  ↓
v6.0：AI 协同（AI 建议实时插入，基于 OT 机制）
```

### 监控与告警指标

| 指标 | 类型 | 告警阈值 | 说明 |
|------|------|---------|------|
| `ot_transform_latency_ms` | Histogram | P99 > 200ms 触发告警 | OT 操作变换耗时，超时导致编辑延迟 |
| `op_queue_length_per_doc` | Gauge | > 100 触发告警 | 单文档待处理操作队列长度，积压说明处理能力不足 |
| `sync_conflict_rate` | Counter | > 0.1% 触发告警 | OT 冲突解决触发率，高于阈值检查 transform 函数正确性 |
| `websocket_reconnect_rate` | Counter | > 5% 触发告警 | WebSocket 重连率，高于阈值检查网络质量或服务稳定性 |
| `snapshot_creation_latency_ms` | Histogram | P99 > 5000ms 触发告警 | 文档快照创建耗时，影响历史版本和增量恢复速度 |
| `offline_op_merge_failure_rate` | Counter | > 0.01% 触发告警 | 离线编辑重连合并失败率，失败导致用户编辑内容丢失 |

## 面试评分维度

| 维度 | 基础分（60分） | 加分项（80+分） | 满分项（100分） |
|------|---------------|----------------|----------------|
| **核心算法选择** | 知道协同编辑需要解决冲突 | 说出 OT vs CRDT 的区别 | 分析飞书选择 OT 的原因（有中央服务器、富文本成熟度） |
| **OT 实现** | 知道需要变换函数 | 说出 Transform 的基本逻辑（位置偏移） | 说出客户端 OT（inflight + pending 队列）+ 服务端定序流程 |
| **数据模型** | 提到 Block 结构 | 说出 Block 级 Op 减少冲突范围 | 完整的 Op 数据结构 + 版本号管理 |
| **历史版本** | 提到要保存历史 | 说出快照 + 增量 op 回放策略 | 快照间隔与回放性能的权衡分析 |
| **离线支持** | 提到客户端缓存 | 说出重连后的批量 op 提交 | 客户端 inflight/pending 队列设计，重连全量/增量同步 |
| **生产经验** | 了解 OT 实现难度高 | 提到 Property-Based Testing 验证 OT 正确性 | 结合"丢失更新" bug 案例 + 大文档快照补建方案 |
