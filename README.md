<div align="center">

# 程序员面试手册 / Dev Interview Guide

**A practical, failure-driven interview guide for backend, full-stack, and AI engineers — in Chinese.**

**不只背八股的程序员面试手册 — 覆盖后端、全栈、AI 工程、线上排障与项目深挖全流程**

[![在线阅读](https://img.shields.io/badge/📖_在线阅读-Docs-0969da?style=for-the-badge)](https://liukun2634.github.io/dev-interview-guide/)
[![GitHub Stars](https://img.shields.io/github/stars/liukun2634/dev-interview-guide?style=for-the-badge&color=f5c542)](https://github.com/liukun2634/dev-interview-guide/stargazers)
[![VitePress](https://img.shields.io/badge/Built_with-VitePress-646cff?style=for-the-badge)](https://vitepress.dev/)
[![License: CC BY-SA 4.0](https://img.shields.io/badge/License-CC_BY--SA_4.0-lightgrey?style=for-the-badge)](./LICENSE)

[在线阅读](https://liukun2634.github.io/dev-interview-guide/) · [GitHub 仓库](https://github.com/liukun2634/dev-interview-guide) · [参与贡献](./CONTRIBUTING.md)

</div>

---

> 不是零散背诵清单，而是沿着 **核心机制 → 失败反例 → 可验证代码/日志 → 条件变化追问** 展开，帮你真正扛住技术深挖、白板演练与项目复盘。

## 先用 3 道高频追问测一测

如果你能在 2 分钟内讲清下面 3 个问题的边界和取舍，说明这部分基本功已经很扎实；如果卡壳，点击即可直接进入拆解：

1. **Agent 最终把任务做完了，为什么评估仍可能判失败？** → [AI 评估与可靠性工程](docs/ai-technology/ai-evaluation.md)
2. **文档刚撤权、模型正在流式生成，怎么避免越权泄密？** → [企业知识库与可信 RAG](docs/system-design/ai-design/enterprise-rag.md)
3. **Redis Lua 预扣 + 异步 MQ 写库，为什么仍可能超卖或少卖？** → [高并发写架构](docs/system-design/high-concurrency-write.md)

## 按备考节奏快速上手

| 你的状态 | 建议先看 | 目标 |
|---|---|---|
| **面试临近（3 天自测）** | [项目深挖与行为面试](docs/engineering-practice/project-deep-dive-and-bq.md) · [系统设计 45 分钟演练](docs/system-design/system-design-methodology.md) · [算法 45 分钟现场模拟](docs/data-structures-and-algorithms/foundations/problem-solving-workflow.md) | 校准现场沟通节奏、取舍表达与手工 Dry-Run |
| **按岗位冲刺（1～2 周）** | **后端**：[数据库](docs/databases/index.md) / [系统设计](docs/system-design/index.md) · **AI 工程**：[AI 岗位路线](docs/ai-technology/index.md) · **全栈/前端**：[JS 核心](docs/web-and-frameworks/javascript-core.md) / [浏览器与性能](docs/web-and-frameworks/browser-and-performance.md) / [React](docs/web-and-frameworks/react.md) | 按目标岗位补齐最易被深挖的短板 |
| **高级加分（真实排障）** | [MySQL 死锁日志拆解](docs/databases/transaction-lock.md) · [Linux P99 与 OOM 排障闭环](docs/operating-systems/memory-management.md) · [tcpdump 抓包实录推导](docs/computer-networks/network-troubleshooting.md) | 从真实日志、指标与报文出发推导根因 |

## 📚 9 大领域全覆盖

| 领域 | 核心内容 |
|:------|:------|
| **🤖 AI 技术** | LLM 与推理模型、SFT 链路与训练、RAG/Embedding、Agent Harness、Skills、MCP/A2A、评估放量与安全 |
| **📊 数据结构与算法** | 45 分钟现场模拟、差分对拍与 AI 辅练、通用模板、动态规划、图搜索与工程数据结构手撕（Java/C++） |
| **🌍 Web 与框架** | Spring/Boot/Security、ASP.NET Core、JavaScript 核心与异步、浏览器渲染/缓存/安全、TypeScript、React、Angular |
| **☕ 编程语言** | Java、C++、C#、Python、Go、Rust 的并发模型、内存管理、取消语义与工程陷阱 |
| **🗄️ 数据库** | MySQL 锁与死锁日志、PostgreSQL、Redis、NewSQL、NoSQL、Elasticsearch、数仓、向量库与云存储 |
| **🌐 计算机网络** | 网络模型、TCP/UDP、HTTP/HTTPS/QUIC、DNS、WebSocket、安全边界与 tcpdump 排障实战 |
| **💻 操作系统** | 进程与线程、CFS/EEVDF 调度、futex/内存序、内存与 OOM 排障闭环、epoll/io_uring 与容器隔离 |
| **🏗️ 系统设计** | 45 分钟演练、单体拆解路线、分布式理论与事务、高并发读写、支付/红包/交易/协同/网盘同步与 AI 系统设计 |
| **🔧 工程实践** | 项目深挖与行为面试（STAR-L）、故障复盘、分层测试、Docker/K8s/Helm/GitOps、可观测性与线上排障 |

## 面试深度自测

每个领域至少完成一次“解释机制、构造反例、运行验证、讨论取舍”，不要把读完文章等同于能回答追问。

| 领域 | 深入练习入口 |
|------|--------------|
| 算法 | [不变量、45 分钟模拟与差分测试](docs/data-structures-and-algorithms/foundations/problem-solving-workflow.md) |
| 语言 | [跨语言执行、取消与资源模型](docs/programming-languages/index.md) |
| 框架与前端 | [事务传播与提交验证](docs/web-and-frameworks/data-access/transaction.md)、[JS 事件循环](docs/web-and-frameworks/javascript-core.md)、[React 请求竞态](docs/web-and-frameworks/react.md) |
| 数据库 | [隔离级别、写偏斜与 MySQL 死锁日志](docs/databases/transaction-lock.md) |
| 网络 | [WebSocket 重放与背压](docs/computer-networks/websocket.md)、[tcpdump 抓包实战](docs/computer-networks/network-troubleshooting.md) |
| 操作系统 | [futex 与内存序](docs/operating-systems/synchronization.md)、[Linux P99 与 OOM 排障闭环](docs/operating-systems/memory-management.md) |
| 系统设计 | [API 授权与幂等](docs/system-design/api-design.md)、[网盘与大文件分片同步](docs/system-design/interview-cases/cloud-drive-sync.md) |
| 工程与项目面试 | [项目深挖、故障复盘与行为面试](docs/engineering-practice/project-deep-dive-and-bq.md)、[分层测试与可靠交付](docs/engineering-practice/testing-and-delivery.md) |
| AI 系统与评估 | [AI 评估与放量决策](docs/ai-technology/ai-evaluation.md)、[企业知识库与可信 RAG](docs/system-design/ai-design/enterprise-rag.md) |

## 🎯 适合谁

- 准备**后端 / 全栈**方向技术面试的工程师
- 想把零散八股整理成**可持续复习知识库**的人
- 想系统补齐 **AI / LLM 面试基础**的开发者
- 想边阅读边补充，把面试笔记沉淀成**公开仓库**的人

## 🚀 快速开始

在线阅读（推荐）：**[https://liukun2634.github.io/dev-interview-guide/](https://liukun2634.github.io/dev-interview-guide/)**

本地运行：

```bash
git clone https://github.com/liukun2634/dev-interview-guide.git
cd dev-interview-guide
npm install
npm run docs:dev
```

本地地址以启动日志为准，默认包含 `/dev-interview-guide/` 基础路径。

文档质量检查：

```bash
npm run docs:check:source
npm run docs:check:ai
npm run docs:check
```

`docs:check:source` 快速检查 Markdown 内部链接与锚点；`docs:check:ai` 直接提取文档中的 JavaScript，离线验证评估指标、业务评分与重试策略，不调用收费模型。`docs:check` 会先运行 AI 示例检查，再完成生产构建并检查实际生成页面与 sitemap，GitHub Pages 部署使用同一门禁。搜索索引覆盖标题、正文和行内代码，不索引大段代码块；代码示例仍在文章中完整显示。

## 🤝 参与贡献

欢迎通过 Issue 或 PR 一起完善这个知识库，具体方式请参阅 [贡献指南](./CONTRIBUTING.md)。

## ⭐ Star History

如果这个仓库帮你节省了整理面试知识的时间，欢迎点一个 Star。

[![Star History Chart](https://api.star-history.com/svg?repos=liukun2634/dev-interview-guide&type=Date)](https://star-history.com/#liukun2634/dev-interview-guide&Date)

## License

除另有说明的第三方内容外，本项目采用 [CC BY-SA 4.0](./LICENSE)（知识共享署名-相同方式共享 4.0 国际许可协议）。

允许商业使用和改编；分享时须署名、标注修改，分享改编作品时须使用相同或兼容的许可。详见 [许可摘要](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans)。
