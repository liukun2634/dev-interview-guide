---
title: 向量数据库选型深度
---

# 向量数据库选型深度

<span class="dig-tag dig-tag--category">数据库</span> <span class="dig-tag dig-tag--medium">中级</span>

::: tip 💡 核心要点与阅读分工
本页聚焦**存储与数据库选型视角**：主流向量库架构取舍、ANN 索引（HNSW / IVF / DiskANN）与量化内存账、元数据过滤选择率陷阱及生产落地清单。Embedding 表示学习、模型演进与稠密/稀疏语义对比见 [AI 技术 · Embedding 与向量数据库](../ai-technology/embedding-and-vector-db)；完整端到端召回评测见 [RAG 检索增强生成](../ai-technology/rag)。
:::

## 概念

**向量数据库（Vector Database）**：把 embedding 向量（768-3072 维浮点数）按近邻关系组织，支持**最近邻查询（ANN）**——给一个 query 向量，返回最相似的 Top K。

**与传统数据库的本质区别**：

| 维度 | 传统 DB（MySQL/Redis）| 向量 DB |
|------|---------------------|--------|
| **查询语义** | 精确匹配（=、IN、LIKE）| **语义相似**（余弦/欧氏距离）|
| **索引** | B+ 树 / 哈希 | **ANN 索引**（HNSW / IVF / DiskANN）|
| **典型 query** | `WHERE user_id = 100` | `find Top 10 similar to [0.12, -0.45, ...]` |
| **数据规模** | 行（结构化）| 亿级稠密向量 + metadata |

---

## 主流选型对比

### 选型矩阵

| 数据库 | 类型 | 强项 | 弱项 | 适用场景 |
|--------|------|------|------|---------|
| **Milvus**（Zilliz）| **专用向量 DB**（开源）| 大规模、高吞吐、多索引；支持 GPU 加速与分布式扩展；生态广 | 部署复杂（分布式架构）| 大规模向量检索与高吞吐场景（需结合实测评估） |
| **Qdrant**（Rust）| 专用向量 DB（开源）| 支持 Payload Index 与 Filtered HNSW；Rust 运行时稳定；单机部署简单 | 集群与超大规模运维经验需团队验证 | 中等规模生产与元数据过滤密集场景 |
| **Pinecone** | 云端 SaaS | **零运维、Serverless 按需付费**、低延迟 | 闭源、贵、数据出境 | **不想运维 + 海外业务** |
| **pgvector** | PostgreSQL 扩展 | **已有 PG 直接用**、SQL 关联、事务一致性、支持 HNSW / `halfvec` 与迭代扫描 | 缺乏原生分布式向量分片；与 OLTP 共库时内存和构建开销互相抢占 | **中小到千万级规模 + 已有 PG 栈 + 强事务关联** |
| **Weaviate** | 专用向量 DB（开源）| 内置模块化（OpenAI/HuggingFace 集成）、GraphQL | 性能不如 Milvus/Qdrant | 快速 PoC |
| **Chroma** | 嵌入式（Python 库）| **极简、单文件部署**、Python 友好 | 不适合生产规模 | **本地原型 / 小项目** |
| **Elasticsearch + ANN** | 全文搜索 + 向量 | 全文 + 向量**混合检索**最成熟 | 资源消耗大 | **已有 ES** 想加向量 |
| **Vespa** | 搜索 + 向量 + ML | **学术性能最强**（Yahoo 出品）| 学习曲线陡 | 复杂搜索场景 |
| **OpenSearch + k-NN** | ES fork | AWS 生态 | 同 ES 资源消耗 | AWS 用户 |
| **MongoDB Atlas Vector Search** | NoSQL + 向量 | 已有 MongoDB 直接用 | 仅 Atlas 云版本支持 | MongoDB 用户 |
| **Redis Vector** | KV + 向量 | 已有 Redis 直接用、超低延迟 | 内存贵、不适合大规模 | **缓存 + 小规模实时** |

### 选型决策路径

```mermaid
flowchart TD
    Start["评估向量规模、过滤选择率与现有技术栈"] --> Scale{"向量规模"}
    Scale -->|"< 千万级（中小规模）"| HasPG{"已有 PostgreSQL 且需强事务/SQL 关联？"}
    HasPG -->|"是"| PG["pgvector（HNSW + halfvec / 迭代扫描）"]
    HasPG -->|"否"| Proto{"本地原型还是生产服务？"}
    Proto -->|"本地原型"| Chroma["Chroma / FAISS"]
    Proto -->|"生产服务"| Qdrant1["Qdrant（单机简单 + 过滤强）"]

    Scale -->|"千万 ~ 亿级"| HasES{"已有 ES/OpenSearch 且重全文混合？"}
    HasES -->|"是"| ES["先评估 ES/OpenSearch 混合检索"]
    HasES -->|"否"| Filter{"复杂元数据过滤密集？"}
    Filter -->|"是"| Qdrant2["对比 Qdrant 与 Milvus（同选择率压测）"]
    Filter -->|"否"| Milvus1["Milvus（多索引 + 生态完善）"]

    Scale -->|"> 亿级（超大规模）"| Ops{"自建运维还是托管？"}
    Ops -->|"零运维 + 满足合规"| Pinecone["Pinecone / 托管向量云"]
    Ops -->|"自建可控"| Milvus2["Milvus（分布式分片 + DiskANN / 量化）"]
```

---

## ANN 索引算法对比

**向量数据库的灵魂是 ANN 索引**。精确 K-NN 是 O(N×D)，亿级规模算不动，必须用近似算法。

### 三大主流索引

| 算法 | 原理 | 优点 | 缺点 | 适用 |
|------|------|------|------|------|
| **HNSW**（Hierarchical NSW）| **多层图导航**：上层粗、下层细，类似跳表 | **查询速度最快**（ms 级亿级）、recall 高 | 内存占用大（图结构）、构建慢 | **首选**：实时 RAG / 推荐 |
| **IVF**（Inverted File）| K-Means 聚成 `nlist` 个簇 + 倒排，查询时探测最近的 `nprobe` 个簇再精排 | 内存友好、构建快 | 速度不如 HNSW、需调 `nlist`/`nprobe` 平衡精度 | 显存受限 / 离线 |
| **DiskANN**（微软 2019）| **基于磁盘的图索引**（不需要全内存）| **单机能跑十亿向量**、成本极低 | 速度比 HNSW 慢、Milvus 等已集成 | **超大规模 + 成本敏感** |

### HNSW 关键参数

```python
# Milvus / Qdrant 都用 HNSW
index_params = {
    "M": 16,              # 每层每节点连接数（典型 16-48），越大 recall 越高内存越大
    "efConstruction": 200, # 构建时探索范围，越大 recall 越高构建越慢
    "ef": 64,             # 查询时探索范围（运行时可调），越大越准越慢
}
```

**调优经验**：
- 高质量场景：`M=32, efConstruction=400, ef=128` → recall 95%+，延迟 5-10ms
- 速度优先：`M=16, ef=32` → recall 90%，延迟 1-2ms

### IVF-PQ（极致压缩，10×+ 节省内存）

**IVF + Product Quantization**：聚类 + 把每个向量切段并量化到 8-bit 编号。

```
原始: 768 dim × 4 byte = 3072 byte/vector

IVF-PQ (M=96 段, 每段 8 bit):
  存储: 96 byte/vector  →  压缩 32 倍
  代价: recall 下降 5-10%
```

**适用**：超大规模（亿级以上）+ 可接受少量 recall 损失。Pinecone、Milvus 都支持。

### 量化方案对比

| 量化 | 内存 | 速度 | recall 损失 |
|------|------|------|------------|
| **Flat**（无压缩）| 1× | 慢 | 0%（精确） |
| **HNSW + FP32** | 1.2× | **快** | < 1% |
| **HNSW + FP16** | 0.6× | **快** | < 2% |
| **HNSW + SQ8**（标量量化）| 0.3× | 快 | 2-5% |
| **IVF + PQ** | **0.05×** | 中 | 5-10% |
| **二值量化**（BQ）| **0.03×** | 极快 | 10-20% |

---

## 关键设计要点（生产必知）

### 1. Embedding 维度选择

| 维度 | 模型 | 适用 |
|------|------|------|
| **384** | sentence-transformers/all-MiniLM | 端侧、低成本 |
| **768** | BERT-base | 通用基线 |
| **1024** | BGE-large、CoHere v3 | 中文场景 |
| **1536** | **OpenAI ada-002 / text-embedding-3-small** | **API 默认** |
| **3072** | **OpenAI text-embedding-3-large** | 最高精度 |
| **128-3072 可变** | text-embedding-3 系列（**Matryoshka**）| 可截断维度 |

**关键洞察**：text-embedding-3 等支持 **Matryoshka 表示**的模型，允许按业务精度需求截断向量维度以节省存储与内存；具体召回损失和成本降幅取决于语料分布与目标维度，需在自有检索评测集上实测后再定。

### 2. 混合检索（Hybrid Search）— 按查询分布实测决策

**纯向量检索的短板**：对精确关键词、型号、SKU、错误码、人名或专有缩写的字面匹配较弱。

**Hybrid Search**：结合稠密向量检索（语义）与 BM25/稀疏检索（词面），再通过 RRF 或重排器融合。

```python
# Qdrant 混合检索示例（使用 prefetch + RRF 融合）
from qdrant_client import QdrantClient, models
from qdrant_client.models import Fusion, FusionQuery

results = client.query_points(
    collection_name="docs",
    prefetch=[
        models.Prefetch(query=dense_vector, using="dense", limit=20),
        models.Prefetch(query=sparse_vector, using="sparse", limit=20),  # BM25 / Sparse
    ],
    query=FusionQuery(fusion=Fusion.RRF),  # Reciprocal Rank Fusion
    limit=10
)
```

是否引入混合检索，应与 [RAG 检索增强生成](../ai-technology/rag) 的检索评测框架保持一致：在包含**字面精确查询 + 语义改写查询**的业务评测集上，对比纯向量、纯 BM25 与混合检索的 Recall@K、P95 延迟与索引维护成本。实体编号/术语密集的场景通常收益显著，而纯语义问答或超小规模数据集未必值得承担双索引复杂度，不能直接套用“必然提升 10%～20%”的统一数字。

### 3. 元数据过滤（Filtered Search）

```python
# 检索"用户 100 的文档中最相关的 10 个"
results = client.search(
    collection_name="docs",
    query_vector=query_emb,
    query_filter=Filter(must=[
        FieldCondition(key="user_id", match=MatchValue(value=100)),
        FieldCondition(key="created_at", range=Range(gte=1700000000)),
    ]),
    limit=10
)
```

::: warning ⚠️ 过滤性能与召回权衡（取决于过滤选择率）

> - **Post-filter**（先 ANN 再过滤）：过滤条件宽松（高选择率）时开销低；但当符合条件的文档很少（低选择率，例如按 `tenant_id` / `user_id` 细粒度隔离）时，容易返回不足 K 条甚至为空。
> - **Pre-filter / 过滤感知索引**（先筛候选集，或在遍历 HNSW/IVF 图时结合元数据索引/位图约束）：能保证过滤准确；但不同选择率下的延迟差异很大——极低选择率时直接退化为候选集精确扫描往往更快，中等选择率时则依赖引擎的过滤感知图遍历（如 Filtered HNSW、位图索引或自适应执行计划）来兼顾连通性与速度。
>
> **选型原则**：不要凭“pre-filter 必慢 10 倍”或“某产品过滤绝对最强”做决定。Qdrant（Payload Index + Filtered HNSW）、Milvus（标量索引 + 位图/迭代过滤）、pgvector（迭代扫描 + 元数据索引）及 Vespa/ES 各有实现策略，应按**真实数据规模、过滤选择率分布、召回目标、P95 延迟与运维成本**做同条件基准测试。

:::

### 4. 重排（Reranker）— 按延迟预算与评测收益引入

粗排召回候选集（如 Top 30～100）后，可用 **Cross-Encoder 重排**精筛 Top K。

```python
# 主流 Reranker
from sentence_transformers import CrossEncoder

reranker = CrossEncoder("BAAI/bge-reranker-v2-m3")
scores = reranker.predict([(query, doc) for doc in candidates])
top10 = [c for _, c in sorted(zip(scores, candidates), reverse=True)[:10]]
```

**常见 Reranker**：

| 模型 | 特色 |
|------|------|
| **BGE-Reranker-v2** | 开源常用，支持中英多语 |
| **Cohere Rerank** | 托管 API，接入成本低 |
| **Jina Reranker** | 开源，多语言 |
| **Voyage Rerank** | 托管 API，重排质量较高 |
| **通用 LLM 重排** | 延迟与成本高，适合极少量高价值候选或离线评测 |

Reranker 常能显著改善 Top K 排序质量，但会增加额外推理延迟和算力成本；实际收益取决于粗排质量与任务复杂度，需与 [RAG](../ai-technology/rag) 评测集联动验证，避免脱离业务假设直接宣称固定提升幅度。

---

## 与 RAG 的协作模式

```mermaid
flowchart LR
    Q["用户 Query"] --> ACL["服务端注入 ACL / 租户过滤条件"]
    ACL --> Emb["Embedding 向量化"]
    ACL --> BM25["BM25 / 稀疏词面检索（Top 50）"]
    Emb --> Vec["向量 DB ANN 检索（Top 50）"]
    Vec --> RRF["RRF 倒数排名融合（Top 30）"]
    BM25 --> RRF
    RRF --> Rerank["Cross-Encoder 重排（Top 10）"]
    Rerank --> LLM["上下文组装 + LLM 生成与引用核验"]
```

详见 [RAG 检索增强生成](../ai-technology/rag)。

---

## 常见陷阱

| 陷阱 | 后果 | 解决 |
|------|------|------|
| **直接取出全部 chunk 或不设限** | 内存溢出或延迟飙升 | 严格设置 Top-K 与分页/候选上限 |
| **未在检索前做租户/权限过滤** | 越权泄露其他用户数据（参见 [RAG ACL 实验](../ai-technology/rag)） | 服务端注入强制 `tenant_id` / `acl` 过滤并做权限回归测试 |
| **chunk 切分脱离文档结构** | 过大引入噪声，过小丢失上下文 | 结合标题/段落结构切分并在评测集对比 chunk size 与 overlap |
| **不看查询分布盲选单路检索** | 型号/错误码等字面查询漏召回 | 按真实查询分布实测纯向量、BM25 与混合检索的召回与延迟 |
| **忽略过滤选择率直接上线** | 低选择率下 Post-filter 缺结果，或无标量索引时延迟抖动 | 在真实规模与选择率下压测 Pre-filter / 过滤感知索引方案 |
| **忽视维度与存储成本** | 内存和账单快速膨胀 | 实测量化（FP16/SQ8/PQ）或 Matryoshka 截断后的召回/成本平衡 |
| **只看上线初测不持续监控** | 语料漂移导致召回悄然退化 | 定期跑检索回归集并监控 Recall@K、P95 延迟与零结果率 |

---

## 选型回答思路

> **面试官：你的 RAG 系统选什么向量数据库？为什么？**
>
> **答**：先对齐 **数据规模、过滤选择率、延迟/召回目标、现有技术栈与运维预算**，再在真实语料上做小规模基准对比，而不是直接套“唯一最强”的标签：
> ① **中小规模 + 已有 PostgreSQL** → 优先验证 **pgvector**（事务一致、少一套存储运维）；
> ② **中等规模 + 过滤条件多** → 对比 **Qdrant**（Payload Index + Filtered HNSW）与 **Milvus**（标量索引/位图过滤）在目标选择率下的 Recall@K 与 P95 延迟；
> ③ **超大规模 / 高吞吐** → 评估 **Milvus**（分布式、多索引、DiskANN/量化压缩）或托管方案；
> ④ **不想自运维** → 评估 **Pinecone** 等托管服务，同时核对数据合规、延迟与成本曲线；
> ⑤ **已有 Elasticsearch / OpenSearch** → 先评估原生全文 + 向量混合检索是否已满足 SLA，再决定是否引入独立向量库。
>
> **关键配套决策（均需评测验证）**：
> - **索引与压缩**：结合内存预算对比 HNSW、IVF-PQ、DiskANN 及 FP16/SQ8 量化的召回-延迟-成本三角；
> - **混合检索与重排**：当业务包含大量精确术语/编号时实测向量 + BM25（RRF）与 Cross-Encoder 重排带来的 Recall/MRR 收益与延迟开销；
> - **权限与过滤**：明确多租户 ACL 必须在检索前生效，并在不同过滤选择率下压测，避免线上返回不足 K 条或延迟雪崩。

---

## 选型速查线索

- **小规模 + 已有 PG** → 先评 pgvector（关注并发与索引内存）
- **元数据过滤密集** → 按真实选择率对比 Qdrant / Milvus / pgvector 过滤感知索引
- **亿级规模 + 自建可控** → 评估 Milvus（分布式 / 量化 / DiskANN）
- **低运维诉求** → 评估 Pinecone 等托管服务（核对合规与账单模型）
- **已有 ES 栈** → 先评 Elasticsearch / OpenSearch 混合检索
- **字面编号/术语漏召回** → 在评测集对比加入 BM25 混合检索与重排的收益
- **内存成本过高** → 实测 Matryoshka 截断、SQ8/PQ 量化或 DiskANN 的召回代价
