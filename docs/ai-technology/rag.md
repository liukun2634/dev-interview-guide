---
title: RAG 检索增强生成
---

# RAG 检索增强生成

<span class="dig-tag dig-tag--category">AI 技术</span> <span class="dig-tag dig-tag--hard">⭐⭐⭐ 高级</span> <span class="dig-tag dig-tag--hot">检索工程</span>

::: tip 💡 核心要点
RAG（Retrieval-Augmented Generation，检索增强生成）通过在生成前从外部知识库中检索相关信息，为大语言模型提供**可更新、可追溯**的上下文，以缓解 LLM 的**幻觉问题（Hallucination）**和**知识截止（Knowledge Cutoff）**限制。RAG 不保证回答准确：检索遗漏、错误来源、权限过滤和生成不忠实都可能造成失败。长上下文正在改变其应用边界，但在大规模知识库、动态数据、权限隔离和成本控制场景下，检索仍然重要。
:::

本页聚焦证据如何被找到、授权、更新与评估。[上下文工程](./context-and-memory)决定本轮采用哪些信息，[Harness](./harness-engineering)负责执行、恢复与验证；它们可以使用检索，但不是 RAG 的替代名称。

## 为什么需要 RAG

大语言模型存在以下固有局限：

| 问题 | 说明 | RAG 如何解决 |
|------|------|-------------|
| **幻觉（Hallucination）** | 模型可能生成看似合理但事实错误的内容 | 提供可验证文档作为依据，配合引用和忠实度评测降低风险 |
| **知识截止（Knowledge Cutoff）** | 训练数据有时间截止，无法获取最新信息 | 从实时更新的知识库中检索 |
| **领域知识不足** | 通用模型缺乏特定行业的专业知识 | 接入企业内部文档和专业数据库 |
| **数据权限与隐私** | 私有资料不能任意共享 | 可在检索阶段限制可见资料；片段仍可能发送给云端模型，需另外控制部署、传输、日志和保留策略 |

与微调相比，RAG 的显著优势在于**无需重新训练模型**，且知识库可随时更新。

---

## RAG 核心架构

下面以稠密向量检索为例展示 **索引（Indexing）→ 检索（Retrieval）→ 生成（Generation）**。Embedding 和向量数据库不是 RAG 的定义条件：全文检索、文件搜索或受控查询也可以提供生成所需的外部证据，选型取决于数据和查询类型。

```mermaid
graph TD
    subgraph Offline["离线索引阶段"]
        D1["文档库"] --> D2["文档加载"]
        D2 --> D3["分块 Chunking"]
        D3 --> D4["Embedding 模型"]
        D4 --> D5["向量数据库"]
    end
    
    subgraph Online["在线查询阶段"]
        Q1["用户查询"] --> Q2["Query Embedding"]
        Q2 --> Q3["相似度检索"]
        D5 --> Q3
        Q3 --> Q4["Top-K 相关文档"]
        Q4 --> Q5["构建 Prompt<br/>System + Context + Query"]
        Q5 --> Q6["LLM 生成回答"]
        Q6 --> Q7["返回结果 + 引用来源"]
    end
```

---

## RAG vs 长上下文窗口

2024 年以来，部分模型的上下文窗口扩展到数十万乃至百万级 Token，这对 RAG 的定位产生了深远影响：对可放入窗口的小型、相对稳定语料，直接提供全文成为一种可行方案。具体上限、定价和长上下文质量随模型版本变化，应以供应商当前文档和本地评测为准。

### 对比分析

| 方案 | 主要代价 | 需要验证的失败条件 |
|------|----------|--------------------|
| **检索后生成** | 索引维护、检索与重排，以及选中片段的推理费用 | 漏召回、过期证据、权限错误与生成不忠实 |
| **直接长上下文** | 全文输入与注意力预算；前缀缓存可能减少重复计算 | 位置偏差、噪声、截断，以及单次和重复请求的成本 |
| **检索后读取更多原文** | 同时承担检索和较长上下文的成本 | 候选是否完整、额外原文是否有用，而不是只增加 Token |

### 决策指南

::: tip 💡 如何选择

- **资料较少、稳定且能放入预算**：先把直接长上下文作为基线，观察证据位置、成本和遗漏情况，不预先规定必须检索。
- **语料规模大、持续更新或有细粒度权限**：比较全文、结构化查询、向量或混合检索。不存在脱离模型、查询和更新要求的统一 Token 分界线。
- **高风险答案**：单独验证来源、引用与业务事实，设置拒答或人工复核条件；增加检索或上下文长度本身不是可靠性保证。

:::

### 混合架构（Hybrid RAG + Long Context）

混合方案是常见的生产选择之一。典型流程：

```mermaid
graph LR
    A["用户查询"] --> B["RAG 检索<br/>Top-K 相关文档"]
    B --> C["将检索结果<br/>放入长上下文窗口"]
    C --> D["LLM 在大上下文中<br/>精细推理和生成"]
```

与传统 RAG 只传入少量片段不同，混合方案可以传入更多候选文档，让模型在更大范围内交叉验证和推理。但候选越多也可能增加噪声、延迟和“Lost in the Middle”，应通过 Token 预算和评测选择 Top-K，而不是固定使用 Top-50/Top-100。

---

## RAG vs Skill vs Fine-tuning

这三种机制处在不同层次：RAG 获取证据，[Agent Skills](./ai-agent-skills)封装可加载的任务方法，微调改变模型参数。比较它们是为了判断缺少的是资料、过程指导还是模型能力，不是给所有 Agent 配置一套固定组件。

### 三方核心区别

| 维度 | RAG | Skill | Fine-tuning |
|------|-----|-------|-------------|
| **解决什么问题** | 模型不知道**事实/知识** | 模型不知道**怎么做某类任务的流程** | 模型不具备**某种风格/能力/隐式知识** |
| **加载方式** | 将检索到的证据加入上下文 | 宿主按需加载指令与资源，工具权限另行校验 | 训练时更新权重或适配器 |
| **更新成本** | 数据清洗、索引更新与检索回归 | 修改内容后仍需验证触发、兼容性与效果 | 数据准备、训练、评估与部署 |
| **可检查的依据** | 来源和引用可核验，但不保证结论忠实 | 指令可审查，但不保证执行遵循 | 用独立评测观察参数变化后的行为 |
| **运行时 Token** | 证据通常增加输入；生成仍消耗输出 | 加载的指令和资源占用输入；执行还可能调用模型 | 不必每次附上训练样本，但推理仍消耗输入、输出及模型支持的推理预算 |
| **典型载体** | 全文、向量索引或其他证据数据源 | `SKILL.md` 与相关脚本、资料 | LoRA / 全量权重 |
| **失败模式** | 检索遗漏、片段截断 | 路由错配、Skill 指令冲突 | 灾难性遗忘、过拟合 |

### 一句话区分

> **RAG 是"教模型查资料"，Skill 是"教模型按 SOP 办事"，Fine-tuning 是"教模型形成肌肉记忆"。**

### 决策指南

::: tip 💡 如何选

- **缺少最新或私有证据**：先确认权威数据源和访问方式，再选择检索或直接查询。
- **任务方法需要复用**：可以用 Skill 封装指导；必须按固定顺序执行的业务流程仍应由代码或工作流引擎约束。
- **提示与工具已有合理基线，模型行为仍达不到目标**：再评估微调的增量收益；输出格式问题也可先检查结构化输出是否足够。
- **先采用最小可行组合**：Agent 可以直接使用通用模型和少量工具，不要求同时有微调、Skills 和 RAG。

:::

### 可选的组合架构 {#组合架构-最常见的生产形态}

```mermaid
graph TD
    U["用户请求"] --> R["Skill 路由器"]
    R -->|代码审查| S1["code-review Skill<br/>指令 + 工具子集"]
    R -->|知识问答| S2["qa Skill<br/>触发 RAG"]
    S2 --> RAG["RAG 检索<br/>向量数据库"]
    RAG --> LLM
    S1 --> LLM["选定模型<br/>不要求微调"]
    LLM --> O["输出"]
```

**选型追问**：
- Skill 可以指导 Agent 使用检索工具，但谁能调用、何时执行，由宿主和业务服务控制。
- 实时订单状态需要权威数据源，不能靠训练时记住的内容回答；访问方式未必是向量检索。
- Skill 和微调都可能改善任务表现，但作用机制、维护成本不同。是否需要其中一种或两者组合，应由相同任务集下的对照评估决定。

---

## 文档处理与分块策略

文档分块（Chunking）的质量**直接影响检索效果**，是 RAG 系统中最关键的环节之一。

### 分块策略对比

| 策略 | 原理 | 优点 | 缺点 |
|------|------|------|------|
| **固定大小分块** | 按固定字符/Token 数切分 | 实现简单、速度快 | 可能在语义中间切断 |
| **递归分块** | 按层级分隔符（段落→句子→字符）递归切分 | 尽量保留语义完整性 | 实现相对复杂 |
| **语义分块** | 基于 Embedding 相似度检测语义边界 | 语义完整性最好 | 计算开销大 |
| **文档结构分块** | 按 Markdown 标题、HTML 标签等结构切分 | 保留文档层级关系 | 依赖文档格式 |

### 分块参数选择

- **Chunk Size（分块大小）**：通常 256~1024 Token。太小会丢失上下文，太大会引入噪声
- **Chunk Overlap（重叠）**：通常 10%~20%，防止关键信息被分隔符截断

### Contextual Retrieval（上下文化检索）

传统分块可能丢失文档级信息，例如片段中的“该公司”缺少公司名和报告期。Contextual Retrieval 在索引前为每个 Chunk 生成一段简短的、面向检索的文档内上下文，并将其前置到 Chunk 后同时用于 Dense Embedding 和 BM25 索引：

```text
原始片段: 该公司的收入环比增长 3%。
上下文化: 本片段来自 ACME 2023 年 Q2 财报，讨论该季度收入变化。该公司的收入环比增长 3%。
```

它是**索引预处理**，不是简单把全文摘要复制到每块，也不会自动保证提升。Anthropic 在其测试集上报告 Contextual Embeddings + Contextual BM25 降低了 Top-20 检索失败率，加入 Reranker 后进一步改善；这些数字不能直接外推到其他语料，仍需评估生成上下文的事实性、索引成本和领域效果。

### Python 分块示例

```python
from typing import List, Tuple

def recursive_split(text: str, chunk_size: int = 512,
                    chunk_overlap: int = 64) -> List[str]:
    """
    递归分块：优先按段落 → 句子 → 字符分割。

    Args:
        text: 原始文本
        chunk_size: 每个分块的最大字符数（必须 > 0）
        chunk_overlap: 相邻分块重叠的字符数（必须满足 0 <= chunk_overlap < chunk_size）
    Returns:
        每个元素长度均不超过 chunk_size 的分块列表
    """
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    if not (0 <= chunk_overlap < chunk_size):
        raise ValueError("chunk_overlap must satisfy 0 <= chunk_overlap < chunk_size")
    if not text:
        return []

    separators = ["\n\n", "\n", "。", ".", " ", ""]

    def _split(segment: str, sep_idx: int) -> List[Tuple[str, bool]]:
        """返回 (分块文本, 是否已在硬切阶段包含重叠) 列表，保证每段长度 <= chunk_size。"""
        if len(segment) <= chunk_size:
            return [(segment, False)]

        sep = separators[sep_idx]
        if not sep:
            # 最后回退：按字符硬切，步长为 chunk_size - chunk_overlap，避免后续重复叠加 overlap
            step = chunk_size - chunk_overlap
            return [
                (segment[i:i + chunk_size], i > 0)
                for i in range(0, len(segment), step)
                if i == 0 or i + chunk_overlap < len(segment)
            ]

        parts = segment.split(sep)
        current_chunk = ""
        result: List[Tuple[str, bool]] = []

        for part in parts:
            candidate = current_chunk + sep + part if current_chunk else part
            if len(candidate) <= chunk_size:
                current_chunk = candidate
            else:
                if current_chunk:
                    result.append((current_chunk, False))
                # 如果单个 part 超过 chunk_size，递归使用下一个分隔符
                if len(part) > chunk_size:
                    result.extend(_split(part, sep_idx + 1))
                    current_chunk = ""
                else:
                    current_chunk = part

        if current_chunk:
            result.append((current_chunk, False))
        return result

    raw_chunks = _split(text, 0)
    chunks: List[str] = []

    # 仅对未在硬切阶段重叠的分块补齐重叠前缀，并严格限制总长度 <= chunk_size
    for chunk, has_overlap in raw_chunks:
        if chunks and chunk_overlap > 0 and not has_overlap:
            max_prefix = min(chunk_overlap, chunk_size - len(chunk))
            if max_prefix > 0:
                chunk = chunks[-1][-max_prefix:] + chunk
        cleaned = chunk.strip()
        if cleaned:
            chunks.append(cleaned)

    return chunks
```

---

## Embedding 与向量数据库

采用稠密向量检索路线时，RAG 通常借助 Embedding 模型将文本映射到向量空间并由向量数据库执行近邻检索（但 RAG 并不强制依赖向量库，也可单独或混合使用 BM25/全文检索与结构化查询）。关于 Embedding 模型的选择、相似度度量、向量数据库对比和 ANN 索引算法的详细介绍，请参阅 [Embedding 与向量数据库](./embedding-and-vector-db)。

---

## 检索策略

### 稠密检索 Dense Retrieval

基于 Embedding 向量的语义相似度搜索，使用余弦相似度或内积计算距离：

$$
\text{sim}(q, d) = \frac{q \cdot d}{\|q\| \cdot \|d\|}
$$

**优点**：捕获深层语义关系（如同义词、意译）。**缺点**：对精确关键词匹配可能不如稀疏检索。

### 稀疏检索 Sparse Retrieval (BM25)

基于词频统计的经典检索算法，BM25 的评分公式为：

$$
\text{BM25}(q, d) = \sum_{t \in q} \text{IDF}(t) \cdot \frac{f(t, d) \cdot (k_1 + 1)}{f(t, d) + k_1 \cdot \left(1 - b + b \cdot \frac{|d|}{\text{avgdl}}\right)}
$$

**优点**：精确关键词匹配能力强、可解释性好。**缺点**：无法处理语义相似但词汇不同的情况。

### 混合检索 Hybrid Retrieval

结合稠密检索和稀疏检索的优势，通过排名融合提升检索覆盖。两路原始分数尺度不同，不应未经校准直接相加；RRF 不依赖分数可比性，权重和候选深度仍需评测：

```python
def hybrid_search(query: str, top_k: int = 10,
                  alpha: float = 0.7) -> list:
    """
    混合检索：结合稠密检索和 BM25 稀疏检索。

    Args:
        query: 用户查询
        top_k: 返回的结果数
        alpha: 稠密检索权重（1-alpha 为稀疏检索权重）
    Returns:
        排序后的文档列表
    """
    # 稠密检索: 通过 Embedding 向量相似度搜索
    dense_results = vector_db.similarity_search(
        query_embedding=embed_model.encode(query),
        top_k=top_k * 2
    )

    # 稀疏检索: 通过 BM25 关键词匹配
    sparse_results = bm25_index.search(
        query=query,
        top_k=top_k * 2
    )

    # 使用 Reciprocal Rank Fusion (RRF) 融合排名
    scores = {}
    k = 60  # RRF 常数

    for rank, doc in enumerate(dense_results):
        scores[doc.id] = scores.get(doc.id, 0) + alpha / (k + rank + 1)

    for rank, doc in enumerate(sparse_results):
        scores[doc.id] = scores.get(doc.id, 0) + (1 - alpha) / (k + rank + 1)

    # 按融合分数排序返回 top_k
    sorted_docs = sorted(scores.items(), key=lambda x: x[1], reverse=True)
    return [doc_id for doc_id, _ in sorted_docs[:top_k]]
```

---

## 重排序 Reranking

初次检索（First-stage Retrieval）召回的结果可能包含噪声。**重排序（Reranking）**使用交叉编码器（Cross-Encoder）对 Query-Document 对进行精细打分，通常能改善最终结果的相关性，但会增加延迟和成本。

```mermaid
graph LR
    A["用户查询"] --> B["Dense Retrieval<br/>向量检索 Top-100"]
    B --> C["Cross-Encoder<br/>Reranker 精排"]
    C --> D["Top-K 最终结果"]
```

### 为什么需要两阶段

- **第一阶段**（Bi-Encoder）：Query 和 Document 独立编码，检索速度快但精度有限
- **第二阶段**（Cross-Encoder）：Query 和 Document 拼接后联合编码，精度高但计算开销大，只能用于少量候选

常用重排序模型包括 `bge-reranker-v2-m3`、`Cohere Rerank` 等。

---

## 高级 RAG 技术

在基础检索（混合召回 + 重排）仍无法满足召回覆盖或推理复杂度时，再按具体失败模式引入高级变体。不要把所有高级模块同时堆进流水线——先明确失败在哪一层，再做对照评测。

### 高级 RAG 变体选型对照

| 变体 | 核心机制 | 主要解决的失败模式 | 代价与落地边界 |
|------|----------|--------------------|----------------|
| **查询改写 / 子查询分解** | LLM 改写口语提问、拆解多跳子问题，与原查询并行召回融合 | 用户问法模糊、多跳实体分散 | 可能改丢专有名词或时间条件；需保留原查询并限制子查询数 |
| **HyDE** | 先生成假设性回答再做向量检索，利用文档-文档空间对齐 | 短查询与长文档表述差距大 | 模型对陌生领域胡编时会把检索带偏，精确编号查询反而退化 |
| **Self-RAG** | 模型经微调输出 `[Retrieve]`/`[IsRel]`/`[IsSup]` 反思 Token，自主决定是否检索与采信 | 固定每轮必检、缺乏自我忠实度校验 | 依赖特定微调模型，通用 API 模型落地成本高 |
| **CRAG（Corrective RAG）** | 外挂轻量评估器（Retrieval Evaluator）判定片段质量，高置信提炼、中/低置信触发外部检索补全 | 召回质量不稳定、知识库缺口 | 可独立接入普通 RAG，也可与 Self-RAG/Agentic RAG 组合；依赖评估器准确率与外部检索权限 |
| **Adaptive RAG** | 前置复杂度分类器，在直接回答 / 单次检索 / 多步检索间路由 | 简单与复杂查询混杂导致成本过高 | 分类误判会直接拉低准确率，需看混淆矩阵与线上 Trace |
| **GraphRAG** | 抽取实体-关系图与社区摘要，支持全局 Map-Reduce 与局部图展开 | 跨文档全局综合、多跳关系分析 | 索引/社区摘要与增量更新成本高，不适合高实时或简单 FAQ |
| **Agentic RAG** | Agent 在工具循环中自主规划检索次数、查询与数据源（向量/SQL/API） | 多源异构数据、需要动态迭代验证的开放任务 | 成本、延迟、循环失控与间接注入风险上升，需受 Harness 预算与权限约束 |
| **ColBERT / ColPali** | Token 级或视觉页块级 Late Interaction（MaxSim 匹配） | 长文档细粒度召回、复杂表格/图表 PDF 跳过 OCR 损耗 | 多向量存储与专用索引（如 PLAID）开销高，需按规模实测 |

### 查询改写、Self-RAG 与 CRAG 的边界

- **查询改写（Query Transformation）**：通常保留原始查询与改写查询并行召回再做 RRF 融合；订单号、错误码、法规条款等精确标识符应锁定或交给 BM25，防止改写丢失关键条件。
- **CRAG 与 Self-RAG 不是上下级替代关系**：**Self-RAG** 通过微调把检索决策和相关性判断内化进模型生成的特殊 Token；**CRAG（Corrective RAG）** 则是外置一个轻量检索评估器（Retrieval Evaluator），按 Correct / Ambiguous / Incorrect 分流执行知识提炼或外部补检。CRAG 是一种**独立、可组合的检索纠错机制**——不依赖 Self-RAG，既可以直接套在普通向量/混合 RAG 上，也可以与 Self-RAG 或 Agentic RAG 组合使用。

```mermaid
graph TD
    Q["用户查询"] --> R["基础检索"]
    R --> G["Retrieval Evaluator<br/>评估证据置信度"]
    G -->|Correct 高置信| U["知识提炼后直接生成"]
    G -->|Ambiguous 中等| M["保留部分片段 + 外部检索补全"]
    G -->|Incorrect 低置信| W["丢弃噪声片段 + 外部检索/拒答"]
    U --> L["LLM 生成"]
    M --> L
    W --> L
```

### GraphRAG

GraphRAG 把扁平文档块升级为**实体-关系图谱 + 分层社区摘要**（典型流水线：文档切分 → LLM/NLP 抽取实体关系三元组 → 建图与 Leiden 社区聚类 → 生成社区摘要）。查询时分为 **Local Search**（实体匹配 + 1～2 跳邻域与原片段）和 **Global Search**（对社区摘要做 Map-Reduce 汇总）。

- **适用**：跨文档的全局主题综述、关系密集型调查（法务/金融/研发关系网）。
- **代价与边界**：实体抽取和社区摘要显著推高索引与增量更新成本，Global Search 延迟高，抽取误差会向上游摘要传播。Microsoft 也提供以轻量 NLP 替代部分 LLM 抽取的 FastGraphRAG，以精度换成本；像 LightRAG 等轻量图方案主打增量维护。FAQ、客服或小规模语料应先评估传统混合检索或长上下文，验证确有全局/关系瓶颈后再引入图索引。

### Agentic RAG

Agentic RAG 将检索封装为工具，由 [AI Agent](./ai-agents) 在受控循环中自主决定**是否检索、何时停、查哪个数据源（向量库 / SQL / 全文 / 业务 API）以及失败后如何换策略**。

- **与 CRAG / Self-RAG 的关系**：三者解决不同维度的问题且**可以组合**，并非简单的包含或退化关系——Self-RAG 侧重模型内生反思，CRAG 侧重对检索结果做质量评估与纠错，Agentic RAG 侧重开放式多源规划与工具编排（例如在 Agentic RAG 调用检索工具后，仍可用 CRAG 评估器拦截低质量片段）。
- **生产护栏**：开放循环会放大间接 Prompt Injection、工具误用与费用失控风险。必须在 [Harness](./harness-engineering) 层限制允许的数据源、最大步数、Token 预算与总时限；每次工具调用都由服务端重新鉴权，绝不能由检索到的外部文本授予高风险动作权限。

### 多向量与多模态检索（ColBERT / ColPali）

- **ColBERT（Late Interaction）**：区别于单向量 Bi-Encoder 把整段压成一个向量，ColBERT 为每个 Token 保留低维向量，查询时用 MaxSim 做词级细粒度匹配。在长文档、高召回或领域外（OOD）场景常优于单向量 Dense，但多向量存储和索引（如 PLAID）开销更大，需按语料规模做容量与延迟压测。
- **多模态 RAG 与 ColPali**：图文/PDF 场景主要有三条路线——① OCR/版面解析 + 图像 Caption 转文本（易部署，但复杂排版和图表易损）；② 统一多模态 Embedding；③ **ColPali / ColQwen** 等视觉文档检索，直接把 PDF 页面作为图像编码为多向量并做 Late Interaction，可减少 OCR 流水线信息损失，代价是存储与 VLM 推理成本更高。是否采用应在真实 PDF 样本上对比 OCR 质量、语言支持、延迟与合规要求。

---

## 生产级 RAG 与权限边界

### 生产级 RAG 模式

| 模式 | 说明 |
|------|------|
| **缓存分层** | 高频静态问答优先精确缓存；若用语义缓存必须把租户/权限上下文和知识版本纳入缓存键 |
| **检索监控** | 持续追踪离线 Recall@K、nDCG 与在线零结果率、引用点击和人工抽检分数 |
| **渐进式索引** | 增量同步文档新增、修改与删除（含权限变更），避免全量重建滞后 |
| **受控 A/B 测试** | 固定评测集单变量对比分块、检索权重、重排器与 Prompt 变更 |

### 权限过滤与信任边界

RAG 不能“先全库检索、再让模型判断用户能否看”。租户、用户、文档 ACL、地域和保留期等授权条件必须由可信身份派生，并在**召回前或召回执行过程中**强制过滤；Post-filter 既可能泄露分数/内容，也可能使 Top-K 数量不足。

- 文档和 Chunk 继承同一权限标签，索引更新、删除、缓存和备份都要保持一致
- Query rewriting、Embedding 和 Reranker 不得去掉 ACL；跨租户缓存键必须包含授权上下文
- 对网页、邮件、用户上传和工具结果保留来源、信任级别与 taint 标签；它们是数据，不是授权指令
- 引用只返回用户有权访问的来源；日志和评测样本同样需要脱敏与访问控制
- 用“无权限文档能否被召回/引用/缓存命中”的负向测试验证隔离，而不是只测正常问答

### Prompt Caching 在 RAG 中的应用

RAG 的检索片段通常随问题变化，但 Prompt Cache 并不是按“RAG 或 Agent”分类的特殊缓存。能否复用取决于供应商机制和实际匹配的输入前缀；重复出现的相同上下文也可能命中。通常先把稳定指令前置，再放变化的检索结果，以减少前缀失效。

::: tip 💡 一种便于复用稳定前缀的排版

```
1. System Prompt（不变 → 支持时优先评估缓存）
2. 检索指引 / 输出格式约束（不变 → 支持时优先评估缓存）
3. Few-shot 示例（不变 → 支持时优先评估缓存）
4. ──── 缓存断点（cache_control）────
5. 检索到的 Top-K 文档片段（每次变）
6. 用户问题（每次变）
```

把所有“不依赖检索结果”的稳定内容前置，断点之后才放检索片段。收益取决于稳定前缀占比、最小缓存长度、命中率、TTL、写入/读取计价和供应商实现；应根据 API usage 字段与线上流量实测，不能预设固定节省百分比。

详细缓存机制和定价对比见 [AI Agent — Prompt Caching](./ai-agents#prompt-caching)。

:::

---

## RAG 评估

RAG 系统的评估需要从**检索质量**和**生成质量**两个维度进行。

### 评估指标

| 指标 | 维度 | 衡量内容 |
|------|------|----------|
| **Context Precision** | 上下文 | 按评估框架的相关性与排名定义衡量片段质量，不直接等同于简单命中比例 |
| **Context Recall** | 上下文 | 常用于衡量参考答案事实能否被上下文支持，与标注文档 Recall@K 需要区分 |
| **Faithfulness** | 生成 | 生成的回答是否忠实于检索到的上下文 |
| **Answer Relevancy** | 生成 | 生成的回答与原始问题的相关性 |
| **Answer Correctness** | 端到端 | 最终回答的准确性（与标准答案对比） |
| **Citation Correctness / Completeness** | 生成 | 引用是否真正支持对应主张、关键主张是否都有来源 |
| **ACL Leakage Rate** | 安全 | 无权限文档被召回、引用或泄露的比例（目标为 0） |

离线检索还常用 **Recall@K、MRR、nDCG@K**；在线需观察无答案拒答率、P50/P95 延迟、Token/查询、缓存命中和用户反馈。RAGAS/LLM-as-Judge 可扩展评测，但会有 Judge 偏差，关键事实与权限边界应结合确定性检查和人工抽检。评测集应同时包含可回答、不可回答、多跳、时间敏感、精确标识符、对抗注入和越权查询。

### 实例：计算检索指标 {#retrieval-metrics}

先固定标注单位：是文档、Chunk，还是支撑一个答案的证据集合？同一文档的多个 Chunk 不能一会儿当多个相关结果，一会儿又共用一个文档级分母。相关集合也必须限制为当前身份有权访问的内容；否则系统可能为了提高召回率而被错误地奖励越权检索。

下面计算**二值相关标注**下的单个查询指标。排名从 1 开始，只观察前 K 个返回位置；重复 ID 占据位置，但不获得第二次命中奖励，避免重复召回把指标刷高。

```javascript
export function retrievalMetrics(retrievedIds, relevantIds, limit) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new RangeError('K must be a positive safe integer');
    }
    const relevant = new Set(relevantIds);
    if (relevant.size === 0) {
        return { precisionAtK: null, recallAtK: null, rrAtK: null, ndcgAtK: null };
    }

    const top = retrievedIds.slice(0, limit);
    const hits = new Set();
    let reciprocalRank = 0;
    let discountedGain = 0;
    for (let index = 0; index < top.length; index++) {
        const documentId = top[index];
        if (!relevant.has(documentId) || hits.has(documentId)) continue;
        hits.add(documentId);
        if (reciprocalRank === 0) reciprocalRank = 1 / (index + 1);
        discountedGain += 1 / Math.log2(index + 2);
    }

    let idealGain = 0;
    for (let index = 0; index < Math.min(limit, relevant.size); index++) {
        idealGain += 1 / Math.log2(index + 2);
    }
    return {
        precisionAtK: hits.size / limit,
        recallAtK: hits.size / relevant.size,
        rrAtK: reciprocalRank,
        ndcgAtK: discountedGain / idealGain,
    };
}
```

输入 ID 应由运行器规范化为同一类型。这个实现的 Precision@K 固定用 K 作分母，少返回的位置按未命中计；部分框架使用实际返回数作分母，比较前必须统一口径。无相关标注的查询返回 null，应单独评估正确拒答与误召回，不能把它们当成 Recall=1 混进平均分。

例子：相关集合为 `{A,B}`，检索结果为 `[X,A,A,B]`，K=3。只看 `[X,A,A]`，命中一个不同的相关 ID，所以 Precision@3=1/3、Recall@3=1/2、RR@3=1/2；第二个 A 不再增加 DCG。单个查询得到的是 RR，按适用查询求平均后才是 MRR。

这里的 nDCG 使用 0/1 增益；若标注有多级相关性，需统一增益函数（例如 `2^grade - 1`）、排序与理想列表。它不能直接替代答案正确性、引用支持度或 ACL 检查。

### 离线实验：先取 Top-K 再过滤权限会怎样 {#acl-retrieval-lab}

同一语料有三条文档：另一租户的文档同时命中 `refund` 和 `policy`，当前租户的一条只命中 `refund`，另一条只谈 `delivery`。固定问题和 K=1，比较召回前过滤与 Top-K 后过滤。评分故意只用词项交集大小，目的是隔离过滤位置，不模拟 BM25、向量模型或真实检索质量。

```javascript
export function retrieveWithAcl(documents, queryTerms, tenantId, limit, filterPhase = 'before') {
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
        throw new TypeError('A trusted tenant identity is required');
    }
    if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new RangeError('K must be a positive safe integer');
    }
    if (!['before', 'after'].includes(filterPhase)) {
        throw new RangeError('Unknown filter phase');
    }
    const visible = document => document.tenantId === tenantId;
    const candidates = filterPhase === 'before' ? documents.filter(visible) : documents;
    return candidates
        .map(document => ({
            document,
            score: [...new Set(document.terms)].filter(term => queryTerms.includes(term)).length,
        }))
        .filter(candidate => candidate.score > 0)
        .sort((left, right) => right.score - left.score || left.document.id.localeCompare(right.document.id))
        .slice(0, limit)
        .filter(candidate => visible(candidate.document))
        .map(candidate => candidate.document.id);
}
```

运行 `npm run docs:check:ai -- --show-experiments`，检查器使用上述三文档夹具和前一节的 `retrievalMetrics` 输出对照。前过滤得到可见文档，Recall@1 为 1；后过滤先选中不可见文档，再将它删除，最后返回空集，Recall@1 为 0。两组都没有把不可见 ID 返回给调用方，但后者浪费了唯一候选位。

增大 K 可能缓解这个夹具中的缺失，不能替代权限约束。生产身份应由认证上下文派生；这个函数的非空字符串检查不是身份认证。真实召回要在可信存储查询边界实施授权，缓存、重排服务、日志和引用也要继承同一范围。本实验没有测时序/分数泄漏，也不证明某一种检索引擎天然支持安全的 ACL。

### 从分数定位失败层 {#rag-failure-isolation}

评估不应只产出一个总分，还应帮助决定下一步改哪一层：

| 观察到的问题 | 优先检查 | 对照实验 |
|--------------|----------|----------|
| 正确证据根本不在候选集 | 文档摄取、解析、索引更新、ACL、Query 改写 | 绕过生成模型，人工检查候选与授权范围 |
| 候选里有证据，但 Top-K 丢掉了 | Reranker、去重、截断与上下文预算 | 比较重排前后同一候选集合的 Recall / nDCG |
| 证据已进入 Prompt，答案仍错误 | Prompt、模型、冲突证据与引用约束 | 固定人工标注的正确上下文，仅评估生成器 |
| 不可回答的问题被编出答案 | 缺证据识别与拒答策略 | 加入无答案样本，分别统计误答与过度拒答 |
| 平均分变好，少数用户出现泄露 | 授权过滤、缓存身份、日志与引用范围 | 使用跨租户和权限变化的负向测试，作为独立硬门槛 |

“给生成器正确证据”的实验只用于定位，不是端到端 RAG 成绩。调优时一次改变一个主要因素，固定语料、标注和预算；否则不能确定提升来自检索、模型升级还是增大 Top-K。

多跳任务还需要检查**证据是否成套**：单个相关 Chunk 命中并不说明两段必要事实都已找到。可以为每个问题标注一个或多个充分证据集合，统计至少有一套被完整召回的比例，并与普通 Recall 分开报告。

### 评估框架

常用的 RAG 评估框架包括：
- **RAGAS**：提供多种生成质量和上下文质量指标；ACL 泄露率等业务安全指标需要自定义确定性测试
- **LlamaIndex Evaluation**：内置多种评估器
- **TruLens**：支持可视化的评估仪表盘

```text
版本无关的评测流程：
1. 将 question / answer / retrieved_contexts / reference_answer 组织成评测数据集
2. 用 RAGAS 或自建 Judge 计算 Faithfulness、Answer Relevancy、Context Precision 等指标
3. 用检索标注单独计算 Recall@K、MRR、nDCG@K
4. 用确定性负向测试验证 ACL 泄露、引用越权和缓存跨租户命中
5. 对低分与高风险样本做人工复核，并记录所用模型、Prompt 与框架版本
```

---

## 完整 RAG Pipeline 示例

下面是教学流程骨架，依赖外部的分块、Embedding、向量存储与模型适配器，不是可直接上线的私有知识库。示例未实现身份和 ACL；生产版本必须在召回阶段使用可信授权条件，并让缓存、引用和日志遵守相同边界，不能仅依赖 Prompt 中的提醒。

```python
class SimpleRAGPipeline:
    """
    简化的 RAG 流水线实现，展示核心流程。
    """

    def __init__(self, embed_model, vector_store, llm,
                 chunk_size=512, top_k=5):
        self.embed_model = embed_model
        self.vector_store = vector_store
        self.llm = llm
        self.chunk_size = chunk_size
        self.top_k = top_k

    def ingest(self, documents: list):
        """离线索引：分块 → 向量化 → 存储"""
        for doc in documents:
            chunks = recursive_split(doc.text, self.chunk_size)
            for chunk in chunks:
                embedding = self.embed_model.encode(chunk)
                self.vector_store.add(
                    text=chunk,
                    embedding=embedding,
                    metadata=doc.metadata
                )

    def query(self, question: str) -> str:
        """在线查询：检索 → 构建 Prompt → 生成"""
        # Step 1: 将查询向量化
        query_embedding = self.embed_model.encode(question)

        # Step 2: 检索最相关的文档片段
        results = self.vector_store.similarity_search(
            query_embedding=query_embedding,
            top_k=self.top_k
        )

        # Step 3: 拼接上下文
        context = "\n\n---\n\n".join([r.text for r in results])

        # Step 4: 构建 Prompt 并调用 LLM
        prompt = f"""根据以下参考资料回答用户的问题。
如果参考资料中没有相关信息，请明确告知用户。

参考资料:
{context}

用户问题: {question}

回答:"""

        return self.llm.generate(prompt)
```

---

## 常见陷阱

::: warning ⚠️ 常见误区

1. **分块策略不当**：分块太大导致检索结果包含大量无关信息，分块太小导致上下文不完整，丢失关键语义。应根据文档类型和查询模式选择合适的分块策略和大小。

2. **忽视 Embedding 模型与查询语言的匹配**：使用英文为主的 Embedding 模型处理中文文档，会导致语义捕获不准确。中文场景应优先选用 BGE、GTE 等针对中文优化的模型。

3. **只用稠密检索忽视稀疏检索**：稠密检索擅长语义匹配但可能漏掉精确关键词，BM25 等稀疏检索在精确匹配场景下更可靠。混合检索通常值得优先评估，但不保证对所有语料都更好。

4. **检索数量 Top-K 设置不合理**：K 太小可能漏掉关键信息，K 太大会引入噪声且增加 LLM 的上下文负担。建议先召回较多候选（如 Top-20），再通过 Reranking 精选（如 Top-5）。

5. **缺乏评估体系**：上线后不监控检索质量和生成质量，无法发现和修复系统退化。应建立包含 Faithfulness、Relevancy 等指标的持续评估机制。

6. **检索后才做权限过滤**：把越权片段交给模型后再要求“不引用”已经越过信任边界。ACL 必须进入检索执行计划，并覆盖缓存、Reranker、引用与日志。

:::

---

<div class="dig-questions">
  <div class="dig-questions__header">
    <span>📝 高频追问与模拟面试题</span>
    <span style="font-size: 12px; opacity: 0.8;">3 道高频</span>
  </div>
  <div class="dig-questions__item">
    <span>1. 请描述 RAG 的核心架构和工作流程</span>
    <span class="dig-tag dig-tag--medium" style="margin: 0;">中等</span>
  </div>
  <div class="dig-questions__item">
    <span>2. 稠密检索和稀疏检索各有什么优缺点？如何结合使用？</span>
    <span class="dig-tag dig-tag--medium" style="margin: 0;">中等</span>
  </div>
  <div class="dig-questions__item">
    <span>3. 如何评估一个 RAG 系统的质量？有哪些关键指标？</span>
    <span class="dig-tag dig-tag--hard" style="margin: 0;">困难</span>
  </div>
</div>

## 高频追问与模拟面试题

### Q1：请描述 RAG 的核心架构和工作流程

**要点**：

RAG 系统通常分为**离线索引（或数据源准备）**和**在线检索生成**两个阶段：

**离线索引阶段**：
1. **文档加载与清洗**：从 PDF、数据库、知识库、网页等抽取文本及权限/版本元数据
2. **文档分块**：结合文档结构与评测结果切分为适当粒度的片段，并保留来源和 ACL 元数据
3. **建立索引**：按路线构建倒排索引（BM25/全文）、向量索引（Embedding + ANN），或两者并行

**在线查询阶段**：
1. **权限绑定与查询编码**：从可信身份派生 ACL 过滤条件；采用稠密检索时编码查询向量
2. **检索与融合**：在授权范围内执行检索（全文、向量或混合检索）
3. **（可选）重排序**：使用 Cross-Encoder 对候选片段精排，再按上下文预算截断
4. **Prompt 构建与生成**：把证据片段连同来源标识送入 LLM 生成回答并附带引用

**核心设计要点**：采用稠密向量检索时，查询与文档需要使用**共享兼容向量空间的编码器**（可以是同一模型，也可以是专门配对训练的非对称查询/文档编码器，或按模型要求使用对应的 query/passage 前缀）；同时 RAG 并不绑定向量数据库，BM25、全文索引或结构化查询同样是合法且常见的检索路线。

---

### Q2：稠密检索和稀疏检索各有什么优缺点？如何结合使用？

**要点**：

| 对比维度 | 稠密检索 | 稀疏检索 (BM25) |
|----------|----------|------------------|
| 原理 | 基于 Embedding 语义向量相似度 | 基于词频和逆文档频率的统计匹配 |
| 语义匹配 | 强 —— 能理解同义词、意译 | 弱 —— 只做字面匹配 |
| 精确匹配 | 弱 —— 可能漏掉精确关键词 | 强 —— 关键词完全匹配得分高 |
| 速度 | 需要 ANN 索引，较快 | 倒排索引，非常快 |
| 可解释性 | 低 —— 向量空间难以直观理解 | 高 —— 可以看到匹配的关键词 |

**结合方式（混合检索）**：

1. **并行检索**：同时执行稠密检索和稀疏检索
2. **分数融合**：使用 RRF（Reciprocal Rank Fusion）或经校准的加权融合合并排名
3. **（可选）重排序**：对融合后的结果使用 Cross-Encoder 精排

混合检索的收益和权重没有通用数值。应在标注查询集上比较 Dense、Sparse、RRF/加权融合以及 Reranker 的 Recall@K、nDCG、P95 延迟和成本；精确标识符密集的语料可能需要更高的稀疏权重。

---

### Q3：如何评估一个 RAG 系统的质量？有哪些关键指标？

**要点**：

RAG 评估需要把**离线检索指标**、**框架上下文指标**、**生成指标**和**安全红线**分开报告，避免口径混用：

**离线检索维度（基于相关文档/片段标注）**：
- **Precision@K / Recall@K**：分别衡量前 K 条返回结果中相关条目的占比，以及全部标注相关条目进入前 K 的覆盖率（注意统一文档级或 Chunk 级分母，并对重复 ID 去重）
- **MRR / nDCG@K**：衡量相关证据是否排在靠前位置

**框架上下文维度（如 RAGAS）**：
- **Context Precision**：**排名敏感**的上下文精确度，衡量相关片段在返回序列中是否排在更前面（不等同于不看排序的简单命中占比）
- **Context Recall**：衡量参考答案中的关键事实有多少能被检索到的上下文所支撑（不同于基于相关文档列表计算的 Recall@K）

**生成与安全维度**：
- **Faithfulness（忠实度）**：生成的回答是否严格有据可查、不越出上下文编造
- **Answer Relevancy / Correctness**：回答是否切题、最终结论是否正确，以及引用是否真正支撑对应主张
- **ACL Leakage Rate**：越权文档被召回、引用或跨租户缓存命中的比例（上线硬红线为 0）

**评估落地**：固定评测集应覆盖可回答、不可回答（拒答）、多跳、精确标识符与越权负向用例；离线检索用确定性脚本计算，LLM-as-Judge 辅助评估生成质量并配合人工抽检，按失败层定位问题后再做单变量调优。

---

## 延伸阅读

- [Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (Lewis et al., 2020)](https://arxiv.org/abs/2005.11401)
- [Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection](https://arxiv.org/abs/2310.11511)
- [Precise Zero-Shot Dense Retrieval without Relevance Labels (HyDE)](https://arxiv.org/abs/2212.10496)
- [Anthropic — Contextual Retrieval](https://www.anthropic.com/engineering/contextual-retrieval)
- [Microsoft GraphRAG Documentation](https://microsoft.github.io/graphrag/)
- [LangChain Documentation — RAG](https://python.langchain.com/docs/tutorials/rag/)
- [LlamaIndex Documentation](https://docs.llamaindex.ai/)
