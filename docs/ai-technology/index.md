---
title: AI 技术
---

# AI 技术

<span class="dig-tag dig-tag--category">AI 技术</span> <span class="dig-tag dig-tag--hot">🔥 核心章节</span>

::: tip 💡 核心要点
AI 应用工程可以沿着 **LLM 基础 → 最小应用 → Agent 与 Harness → 按任务接入检索、记忆和交互 → 部署与评估** 学习。检索不是每个 Agent 的必选模块，Harness 也不替代 RAG。模型训练与推理基础设施按岗位深入，理解每一层解决什么问题，比按热词凑齐组件更重要。
:::

---

## 全局视角：AI 应用的完整技术栈

理解 AI 技术的最好方式是跟踪**一个用户提问从输入到回答**的完整过程：

```mermaid
flowchart TD
    Input["用户输入（自然语言）"] --> Prompt["Prompt 工程（System Prompt + 上下文组装）"]
    Prompt --> Know["外部知识：权威源检索 → 权限过滤 → 按需读原文"]
    Prompt --> Act["执行动作：Agent Harness · Skill / MCP · 检查点"]
    Prompt --> Direct["单轮任务：无需外部检索与工具"]
    Act -.->|"观测回流"| Prompt
    Know & Act & Direct --> Infer["LLM 推理（KV Cache / 量化与推测解码）"]
    Infer --> Guard["Structured Outputs 业务校验 + 安全护栏（Guardrails）"]
    Guard --> Output["流式输出 → 前端渲染 → 用户看到回答"]
```

多模型、多租户或规模化部署可以引入 **AI Gateway + Model Router**，统一处理协议适配、配额和成本；简单应用不必先搭完整网关。Trace 用于定位过程，Evals 验证任务结果；长任务还需要持久状态、取消和恢复，不能仅依赖一条长连接。

---

## 按岗位学习路线

不同岗位的考察重点差异很大，建议先按目标岗位选择主线，**把 [AI 评估与可靠性工程](./ai-evaluation) 贯穿全程**——先建立基线和验收标准，再按需叠加复杂度：

| 目标岗位 | 优先主线 | 重点深入 |
|----------|----------|----------|
| **AI 应用 / 全栈工程师** | [LLM 原理](./llm-fundamentals) → [Prompt](./prompt-engineering) → [RAG](./rag) → [AI Agent](./ai-agents) → [应用架构](./ai-architecture) | [上下文与记忆](./context-and-memory)、[全栈 AI 实战](./ai-for-fullstack)、[Agent 交互](./agent-ui)、[系统设计](./ai-system-design) |
| **Agent / 平台工程师** | [AI Agent](./ai-agents) → [Harness](./harness-engineering) → [Skills](./ai-agent-skills) / [MCP](./mcp) / [A2A](./a2a) | [安全与越狱](./security-and-jailbreak)、[AI 评估](./ai-evaluation)、[Claude Code 专题](./claude-code/) |
| **模型训练 / 推理基础设施** | [LLM 原理](./llm-fundamentals) → [推理模型](./reasoning-models) → [模型训练](./model-training) → [推理优化](./inference-optimization) | [合成数据与蒸馏](./synthetic-data-and-distillation)、[模型对齐与安全](./evaluation-and-alignment) |
| **多模态 / 具身方向** | [LLM 原理](./llm-fundamentals) → [视觉语言模型](./vision-language-models) → [生成式多模态](./generative-multimodal) | [世界模型与具身智能](./world-models-and-embodied-ai)、[Computer Use](./agent-computer-use)、[Voice Agent](./voice-agents) |

**通用推进顺序（应用工程路线）**：
1. **基础与最小应用**：[AI 概述](./ai-overview) → [LLM 原理](./llm-fundamentals) → [推理模型](./reasoning-models) → [Prompt Engineering](./prompt-engineering)
2. **可控执行**：[AI Agent](./ai-agents) → [Harness Engineering](./harness-engineering) → [上下文与记忆](./context-and-memory)
3. **按任务补齐能力**：外部证据（[RAG](./rag) / [Embedding 与向量数据库](./embedding-and-vector-db)）、协议扩展（[Skills](./ai-agent-skills) / [MCP](./mcp) / [A2A](./a2a)）、交互形态（[Agent UI](./agent-ui) / [Computer Use](./agent-computer-use) / [Voice Agent](./voice-agents)）、生产交付（[应用架构](./ai-architecture) / [系统设计](./ai-system-design)）
4. **底层按需深入**：[模型训练](./model-training) → [合成数据与蒸馏](./synthetic-data-and-distillation) → [推理优化](./inference-optimization) → [对齐与安全](./evaluation-and-alignment)

---

## 分类导航地图 {#分类地图}

### AI 基础

| 主题 | 核心内容 | 详细页面 |
|------|---------|---------|
| AI 概述与发展历程 | ML 分类、Scaling Laws、模型架构与发展背景 | [AI 概述](./ai-overview) |
| LLM 大语言模型原理 | Transformer、注意力、位置编码、Tokenization、解码 | [LLM 原理](./llm-fundamentals) |
| 推理模型与测试时计算 | 串行/并行计算、搜索、验证器、预算与状态 | [推理模型](./reasoning-models) |
| 视觉语言模型 | 多模态架构、视觉编码、训练与应用 | [视觉语言模型](./vision-language-models) |
| 生成式多模态 | 扩散、DiT、Flow Matching、条件编辑与评估 | [生成式多模态](./generative-multimodal) |
| 世界模型与具身智能 | 动作条件预测、VLA、仿真迁移与安全控制 | [世界模型与具身智能](./world-models-and-embodied-ai) |

### LLM 应用技术

| 主题 | 核心内容 | 详细页面 |
|------|---------|---------|
| Prompt Engineering | 示例、推理引导、结构约束与安全边界 | [Prompt Engineering](./prompt-engineering) |
| 上下文工程与 Agent 记忆 | 信息组装、压缩、恢复、记忆生命周期 | [上下文与记忆](./context-and-memory) |
| Embedding 与向量数据库 | 表示学习、向量数据库选型、ANN 算法 | [Embedding 与向量数据库](./embedding-and-vector-db) |
| RAG 检索增强生成 | 分块、检索、重排、授权与失败定位 | [RAG](./rag) |

### AI Agent

按五个问题串起来读：**Agent 如何决定下一步 → Skills 告诉它怎么做 → MCP 连接外部能力 → A2A 委派给独立 Agent → Harness 控制执行与恢复**。这些机制按需组合，不是每个 Agent 都需要全部采用。

| 主题 | 核心内容 | 详细页面 |
|------|---------|---------|
| AI Agent 基本概念 | 决策循环、工具契约与协作边界 | [AI Agent 基本概念](./ai-agents) |
| Agent Skills | 标准目录、渐进加载、指令设计与版本管理 | [Agent Skills](./ai-agent-skills) |
| MCP 模型上下文协议 | 原语、Server、宿主接入、认证与排查 | [MCP](./mcp) |
| A2A 智能体协作协议 | Agent Card、任务、断线恢复与授权 | [A2A](./a2a) |
| Harness Engineering：执行循环与控制边界 | 执行循环、环境沙箱、工具契约、权限审批与预算约束 | [执行循环与控制边界](./harness-engineering) |
| Harness 持久化恢复、幂等与评测 | 检查点恢复、副作用对账、幂等重试、可观测与故障注入评测 | [持久化恢复与评测](./harness-recovery-and-eval) |
| Agent 交互与生成式 UI | AG-UI、A2UI、MCP Apps 与状态恢复 | [Agent 交互](./agent-ui) |
| Computer Use 与多 Agent 编排 | GUI 操作、视觉定位、沙箱与编排 | [Computer Use](./agent-computer-use) |
| 实时语音与 Voice Agent | 实时架构、打断、工具执行与音频评估 | [Voice Agent](./voice-agents) |

### Claude Code

以具体编程 Agent 为主线，连接产品使用、运行机制与工程实现：

| 章节 | 核心内容 | 阅读入口 |
|------|----------|----------|
| 概念与对比 | 产品定位、Coding Agent、Codex / Cursor / Copilot 对比与选型 | [概念与对比](./claude-code/) |
| 使用实践 | 官方安装配置、项目约定、任务验证、权限与自动化 | [使用实践](./claude-code/practice) |
| 运行机制 | 启动与输入、主循环状态、模型流、工具轮、恢复与终止 | [运行机制](./claude-code/runtime) |
| 工具与权限 | 工具契约、并发调度、编辑一致性、审批、Hooks 与沙箱 | [工具与权限](./claude-code/tools) |
| 上下文与会话 | Prompt 组装、缓存预算、压缩记忆、持久化与恢复 | [上下文与会话](./claude-code/context) |
| 协作与扩展 | 子 Agent、任务状态、MCP、Skills、插件与 SDK 接口 | [协作与扩展](./claude-code/extensions) |

### AI 工程实践与面试准备

| 主题 | 核心内容 | 详细页面 |
|------|---------|---------|
| 模型微调与训练 | SFT、LoRA/QLoRA、偏好优化与分布式训练 | [模型训练](./model-training) |
| 合成数据与知识蒸馏 | 数据生产、蒸馏、来源隔离与学生评测 | [合成数据与蒸馏](./synthetic-data-and-distillation) |
| AI 评估与可靠性工程 | 评测集、Judge、业务评分器、统计与发布 | [AI 评估](./ai-evaluation) |
| 模型对齐与 AI 安全 | 偏好优化、反馈、红队与行为边界 | [对齐与安全](./evaluation-and-alignment) |
| LLM 推理优化 | KV、量化、批处理、PD 分离与容量 | [推理优化](./inference-optimization) |
| AI 应用架构设计 | API 迁移、重试、幂等、成本与观测 | [应用架构](./ai-architecture) |
| AI 系统设计练习 | 约束澄清、客服/补全/BI/Computer Use 案例与取舍 | [系统设计](./ai-system-design) |
| AI 前沿趋势与新范式 | 技术变化、适用边界与选型影响 | [前沿趋势](./ai-trends) |
| AI 安全与越狱防护 | 注入、泄露、权限隔离与红队 | [安全与越狱](./security-and-jailbreak) |
| AI 时代面试准备策略 | 岗位自测维度、真实项目证据与条件变化追问 | [面试准备策略](./ai-interview-prep) |
| 全栈工程师 AI 实战能力 | BFF、流式渲染、取消与端到端交互 | [全栈 AI 实战](./ai-for-fullstack) |

### 相邻章节怎么分工

| 要回答的问题 | 主讲章节 |
|--------------|----------|
| 模型怎样提出下一步，工具契约怎样返回结果？ | [AI Agent](./ai-agents) |
| 哪些动作允许执行，失败后怎样恢复并证明完成？ | [Harness](./harness-engineering) |
| 当前请求该读哪些信息，记忆怎样更新和删除？ | [上下文与记忆](./context-and-memory) |
| 证据怎样找到、授权、更新与评估？ | [RAG](./rag) |
| API 迁移、配额、重试与成本如何进入生产契约？ | [应用架构](./ai-architecture) |
| 在给定约束下如何取舍，什么证据会改变选择？ | [系统设计](./ai-system-design) |
| 浏览器与 BFF 怎样处理流、取消、重连和审批？ | [全栈实战](./ai-for-fullstack)与 [Agent UI](./agent-ui) |
| 技术变化改变了哪些决策？ | [前沿趋势](./ai-trends) |

---

## 核心概念边界与对比速查 {#高频面试题速查}

| 对比组 | 核心边界与取舍 | 深入阅读 |
|--------|----------------|----------|
| **RAG vs 微调 vs 长上下文** | RAG 提供可更新/可授权的外部证据；微调改变模型权重（风格/隐式能力）；长上下文直接读入小规模稳定语料。三者可按任务组合，先明确缺资料还是缺能力 | [RAG](./rag) |
| **RAG vs Skill vs Tool** | RAG 找证据；Skill 是按需加载的 SOP/资源包；Tool 是可执行能力。Skill 可指导调用 Tool，但权限始终由宿主 Harness 强制 | [Agent Skills](./ai-agent-skills) |
| **Function Calling vs MCP vs A2A** | Function Calling 是模型生成调用意图的机制；MCP 标准化应用连接外部工具/资源；A2A 标准化独立 Agent 间委派任务，三者互补不替代 | [MCP](./mcp) · [A2A](./a2a) |
| **Agent vs 固定工作流（Chain）** | 路径明确优先用确定性工作流；仅当步骤和工具选择需随环境反馈动态决策时引入 Agent，并配 Harness 预算与验收 | [AI Agent](./ai-agents) · [Harness](./harness-engineering) |
| **Dense vs Sparse (BM25)** | 稠密向量捕获语义改写，BM25 擅长精确术语/编号；混合检索与重排的收益需在真实查询分布上实测 | [RAG](./rag) |
| **Prefill vs Decode** | Prefill 并行处理输入（常偏计算密集）；Decode 逐 Token 自回归生成（低批量时常偏显存带宽密集），需结合 TTFT/TPOT 分别定位 | [推理优化](./inference-optimization) |
| **MHA vs GQA / MQA / MLA** | 通过共享或低维压缩 K/V 降低 KV Cache 显存占用与访存带宽压力，具体表达力需结合架构评估 | [LLM 原理](./llm-fundamentals#transformer-架构) |
| **LoRA vs 全量微调** | LoRA 冻结基座训练低秩增量，显存与切换成本低；全量微调更新全部权重，适合大规模分布改造，效果取决于数据与任务 | [模型训练](./model-training) |
| **RLHF (PPO) vs DPO vs GRPO** | 典型 Reward Model + PPO 路线的 RLHF 需显式奖励模型与 Critic/Value 模型（Critic 并非所有 RLHF 或偏好优化方法的必需组件）；DPO 用离线偏好对直接优化策略；GRPO 用组内相对优势省去 Critic，常与可验证奖励（RLVR）结合 | [对齐与安全](./evaluation-and-alignment) |
| **单模型调用 vs 复合 AI 系统** | 路由/检索/验证可分离优化，也增加延迟和故障面；每个新增组件都应由离线/在线 Evals 证明收益 | [前沿趋势](./ai-trends) · [AI 评估](./ai-evaluation) |
