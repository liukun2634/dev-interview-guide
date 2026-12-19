<div align="center">

# 程序员面试手册 / Dev Interview Guide

**不只背八股的中文开源技术与面试手册 — 聚焦 AI 工程、高并发系统设计、线上排障反例与离线可验证代码**

*A failure-driven, test-verified technical handbook for AI, backend, and full-stack engineers — 270 deep dives & 240+ Mermaid diagrams in Chinese.*

[![在线阅读](https://img.shields.io/badge/📖_在线阅读-Docs-0969da?style=for-the-badge)](https://liukun2634.github.io/dev-interview-guide/)
[![专题规模](https://img.shields.io/badge/深度专题-270_篇-1f883d?style=for-the-badge)](https://liukun2634.github.io/dev-interview-guide/)
[![架构图解](https://img.shields.io/badge/Mermaid_图解-240%2B_张-8250df?style=for-the-badge)](https://liukun2634.github.io/dev-interview-guide/)
[![License: CC BY-SA 4.0](https://img.shields.io/badge/License-CC_BY--SA_4.0-lightgrey?style=for-the-badge)](./LICENSE)

[📖 在线阅读（推荐）](https://liukun2634.github.io/dev-interview-guide/) · [🤖 AI 工程与 Agent 专题](https://liukun2634.github.io/dev-interview-guide/ai-technology/) · [🏗️ 系统设计实战](https://liukun2634.github.io/dev-interview-guide/system-design/) · [🤝 参与贡献](./CONTRIBUTING.md)

<br />

<a href="https://liukun2634.github.io/dev-interview-guide/">
  <img src="./docs/public/screenshots/home.png" alt="程序员面试手册在线站首页预览" width="760" />
</a>

</div>

---

## 为什么不只是一份普通八股文？

很多面试手册停留在“名词解释 + 结论背诵”，面试官追问一句 **“什么条件下会失效？线上怎么排查？”** 就会露馅。本手册聚焦三个高区分度能力：

1. **前沿 AI 工程与 Agent 实战（传统八股盲区）**
   系统拆解确定性 Eval 评分器、企业级可信 RAG 权限与撤权、Agent Harness 执行与持久化恢复、Skills、MCP/A2A、推理优化，以及 6 篇独立的 [Claude Code 运行机制专题](docs/ai-technology/claude-code/index.md)。
2. **图文并重 + 离线可执行代码校验**
   全站包含 **240+ 张 Mermaid 架构图与时序图**，且仓库内置 `npm run docs:check:ai` 与 `npm run docs:check:algorithms`，直接从 Markdown 提取真实代码离线单测验证，避免“纸上谈兵”的伪代码。
3. **反例驱动 + 真实线上排障证据链**
   覆盖 [MySQL MDL 锁队列与 Online DDL](docs/engineering-practice/online-ddl-migration.md)、[K8s 下 gRPC 负载均衡失效](docs/computer-networks/grpc-protobuf.md)、[Linux OOM / eBPF 火焰图](docs/operating-systems/ebpf-observability.md)、[tcpdump 抓包实录](docs/computer-networks/network-troubleshooting.md)，并附带 [把平淡 CRUD 项目讲出架构深度](docs/engineering-practice/project-deep-dive-and-bq.md) 的正反话术对照。

<p align="center">
  <a href="https://liukun2634.github.io/dev-interview-guide/ai-technology/">
    <img src="./docs/public/screenshots/ai-overview.png" alt="AI 技术章节与全栈调用链 Mermaid 图预览" width="760" />
  </a>
</p>

```mermaid
flowchart LR
    A["1. 核心机制<br/>讲清因果与架构"] --> B["2. 失败反例<br/>暴露边界与崩溃窗口"]
    B --> C["3. 可验证证据<br/>代码 / 日志 / 抓包 / 离线校验"]
    C --> D["4. 条件变化追问<br/>流量×10 / 撤权 / 容灾取舍"]
```

## 先用 3 道高频追问测一测

如果你能在 2 分钟内讲清下面 3 个问题的边界和取舍，说明这部分基本功已经很扎实；如果卡壳，点击即可直接进入拆解：

1. **Agent 最终把任务做完了，为什么评估仍可能判失败？** → [AI 评估与可靠性工程](docs/ai-technology/ai-evaluation.md)
2. **文档刚撤权、模型正在流式生成，怎么避免越权泄密？** → [企业知识库与可信 RAG](docs/system-design/ai-design/enterprise-rag.md)
3. **K8s 扩了 10 个 Pod，为什么 gRPC 流量依然全打在 1 台上？** → [gRPC 与 Protobuf 协议深度](docs/computer-networks/grpc-protobuf.md)

## 王牌专题直达

| 方向 | 推荐先读 | 你能直接带走的工程与面试武器 |
|---|---|---|
| **AI 工程与 Agent** | [AI 评估与可靠性](docs/ai-technology/ai-evaluation.md) · [企业可信 RAG](docs/system-design/ai-design/enterprise-rag.md) · [Agent Harness 与恢复评测](docs/ai-technology/harness-engineering.md) · [Claude Code 专题](docs/ai-technology/claude-code/index.md) | 确定性评分器代码、撤权时序边界、长程 Agent 容错与工具权限设计 |
| **高并发与系统设计** | [高并发写架构](docs/system-design/high-concurrency-write.md) · [系统设计 45 分钟演练](docs/system-design/system-design-methodology.md) · [网盘大文件分片同步](docs/system-design/interview-cases/cloud-drive-sync.md) | Outbox + 幂等流水兜底、限流削峰算账公式、19 个实战系统推演 |
| **线上排障与交付底线** | [在线 DDL 平滑迁移](docs/engineering-practice/online-ddl-migration.md) · [eBPF 观测加速](docs/operating-systems/ebpf-observability.md) · [Git 底层与事故恢复](docs/engineering-practice/git-workflow.md) · [项目深挖与 STAR-L](docs/engineering-practice/project-deep-dive-and-bq.md) | MDL 锁雪崩排查、火焰图定位、Expand-Contract 迁移与项目叙事框架 |
| **算法与工业级手撕** | [经典排序与工业实现](docs/data-structures-and-algorithms/arrays/sorting.md) · [字符串匹配](docs/data-structures-and-algorithms/arrays/string-matching.md) · [跳表 / RoaringBitmap / 撮合引擎](docs/data-structures-and-algorithms/index.md) | Timsort/pdqsort/KMP/Z 算法、区间不变量模板与工业级手写实现 |

## 按备考节奏快速上手

| 你的状态 | 建议先看 | 目标 |
|---|---|---|
| **面试临近（3 天自测）** | [项目深挖与行为面试](docs/engineering-practice/project-deep-dive-and-bq.md) · [系统设计 45 分钟演练](docs/system-design/system-design-methodology.md) · [算法 45 分钟现场模拟](docs/data-structures-and-algorithms/foundations/problem-solving-workflow.md) | 校准现场沟通节奏、取舍表达与手工 Dry-Run |
| **按岗位冲刺（1～2 周）** | **AI 工程**：[AI 岗位路线](docs/ai-technology/index.md) · **后端**：[数据库](docs/databases/index.md) / [系统设计](docs/system-design/index.md) · **全栈/前端**：[React](docs/web-and-frameworks/react.md) / [Vue 3](docs/web-and-frameworks/vue3.md) / [FastAPI & Gin](docs/web-and-frameworks/python-go-backend.md) | 按目标岗位补齐最易被深挖的短板 |
| **高级加分（真实排障）** | [MySQL 死锁日志拆解](docs/databases/transaction-lock.md) · [Linux OOM 与 eBPF](docs/operating-systems/memory-management.md) · [K8s 弹性治理与排障](docs/engineering-practice/kubernetes-operations.md) | 从真实日志、指标与报文出发推导根因 |

## 9 大领域知识全景（270 篇）

| 领域 | 核心内容 | 入口 |
|:------|:------|:------|
| **AI 技术** | LLM 与推理模型、SFT 训练、RAG/Embedding、Agent Harness 与持久化恢复、Skills、MCP/A2A、Claude Code、评估与安全 | [进入专题](docs/ai-technology/index.md) |
| **系统设计** | 45 分钟演练、分布式理论与事务、高并发读写、19 个高频场景（支付/红包/交易/协同/网盘/推理）与 AI 系统设计 | [进入专题](docs/system-design/index.md) |
| **工程实践** | Git 底层与恢复、在线 DDL 平滑迁移、应用安全与供应链、分层测试、Docker/K8s（架构+排障）/Helm/GitOps、Redis/MQ 实战 | [进入专题](docs/engineering-practice/index.md) |
| **数据库** | MySQL 锁与死锁日志、PostgreSQL、Redis、NewSQL、NoSQL、Elasticsearch、数仓、向量库选型与云存储 | [进入专题](docs/databases/index.md) |
| **数据结构与算法** | 经典排序与字符串匹配、45 分钟对拍、通用模板、动态规划、图搜索与工业级手撕（跳表/RoaringBitmap/AC 自动机/撮合引擎） | [进入专题](docs/data-structures-and-algorithms/index.md) |
| **操作系统** | 进程与线程、CFS/EEVDF 调度、futex/内存序、内存与 OOM 排障、epoll/io_uring、eBPF 观测加速与容器隔离 | [进入专题](docs/operating-systems/index.md) |
| **计算机网络** | 网络模型、TCP/UDP、HTTP/HTTPS/QUIC、gRPC 与 Protobuf、DNS、WebSocket、安全边界与 tcpdump 排障实战 | [进入专题](docs/computer-networks/index.md) |
| **Web 与框架** | Spring/Boot/Security、ASP.NET Core、Python FastAPI 与 Go Gin/gRPC、JS/TS/浏览器性能、React、Vue 3、Angular | [进入专题](docs/web-and-frameworks/index.md) |
| **编程语言** | Java（含并发原理/工具与虚拟线程）、C++、C#、Python（含 PEP 703 No-GIL）、Go、Rust 的并发、内存与工程陷阱 | [进入专题](docs/programming-languages/index.md) |

## 本地运行与可验证示例检查

在线阅读（推荐）：**[https://liukun2634.github.io/dev-interview-guide/](https://liukun2634.github.io/dev-interview-guide/)**

```bash
git clone https://github.com/liukun2634/dev-interview-guide.git
cd dev-interview-guide
npm install
npm run docs:dev
```

运行仓库内置的离线代码与文档质量校验：

```bash
npm run docs:check:source      # 检查 Markdown 内部链接与锚点
npm run docs:check:ai          # 提取文档中的 JS 代码，离线验证 AI 评估指标与重试策略
npm run docs:check:algorithms  # 回归验证算法示例代码（需 JDK）
npm run docs:check             # AI 示例检查 + 生产构建 + 链接与 sitemap 校验
npm run docs:check:all         # 算法 + AI 示例 + 生产构建 + 链接与 sitemap 全套校验（同 CI 门禁）
```

## 🤝 参与贡献 & 支持项目

如果这些反例拆解、排障闭环或 AI 工程专题帮你扛住了面试追问，欢迎点一个 **Star** 收藏备用；也欢迎通过 Issue / PR 补充你遇到的真实面试追问或指正细节，详见 [贡献指南](./CONTRIBUTING.md)。

## License

除另有说明的第三方内容外，本项目采用 [CC BY-SA 4.0](./LICENSE)（知识共享署名-相同方式共享 4.0 国际许可协议）。

允许商业使用和改编；分享时须署名、标注修改，分享改编作品时须使用相同或兼容的许可。详见 [许可摘要](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans)。
