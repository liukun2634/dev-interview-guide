# 程序员面试手册

面向后端、全栈与 AI 工程师的开源中文技术学习与面试参考手册，基于 VitePress 构建，共 9 个板块、270 篇文档，包含 240 余张 Mermaid 架构与时序图。

在线阅读：[https://liukun2634.github.io/dev-interview-guide/](https://liukun2634.github.io/dev-interview-guide/)

编写时重点整理三类内容：底层原理与方案取舍、常见线上故障边界与排查思路，以及可通过仓库脚本离线校验的算法与 AI 评估代码示例。

| 站点首页 | 内页示例（目录与 Mermaid 架构图） |
|---|---|
| [![在线阅读首页](./docs/public/screenshots/home.png)](https://liukun2634.github.io/dev-interview-guide/) | [![AI 技术章节与全栈调用链图](./docs/public/screenshots/ai-overview.png)](https://liukun2634.github.io/dev-interview-guide/ai-technology/) |

## 部分专题示例

如果希望先看写作方式与深度，可以直接打开以下几篇：

- **编程 Agent 机制**：[Claude Code 概念与对比](docs/ai-technology/claude-code/index.md) / [运行机制与主循环](docs/ai-technology/claude-code/runtime.md) — 拆解模型决策、工具权限、上下文压缩与会话恢复
- **AI 可靠性与评测**：[AI 评估与可靠性工程](docs/ai-technology/ai-evaluation.md) / [企业知识库与可信 RAG](docs/system-design/ai-design/enterprise-rag.md) — 含离线可运行评分器、撤权一致性与拒答边界
- **网络与微服务协议**：[gRPC 与 Protobuf 协议深度](docs/computer-networks/grpc-protobuf.md) — HTTP/2 分帧、Varint/ZigZag 编码，以及 Kubernetes L4 Service 下长连接负载均衡失效的原因与 L7 解法
- **数据库线上变更**：[在线数据库变更与平滑迁移](docs/engineering-practice/online-ddl-migration.md) — MySQL MDL 锁队列阻塞、`INSTANT`/`INPLACE` 边界、`gh-ost` 与 Expand-Contract 流程
- **系统观测与排障**：[eBPF 与现代 Linux 观测加速](docs/operating-systems/ebpf-observability.md) / [Kubernetes 弹性治理与排障](docs/engineering-practice/kubernetes-operations.md) — Verifier/CO-RE、火焰图与 Pod 优雅停机竞态
- **工业级算法实现**：[经典排序与工业实现](docs/data-structures-and-algorithms/arrays/sorting.md) / [跳表 SkipList](docs/data-structures-and-algorithms/tree/skip-list.md) / [RoaringBitmap](docs/data-structures-and-algorithms/arrays/roaring-bitmap.md)

## 内容目录

| 板块 | 主要内容 | 入口 |
|---|---|---|
| **AI 技术** | LLM 与推理模型、训练微调、RAG 与 Embedding、Agent Harness 与持久化恢复、MCP / A2A / Skills、Claude Code 专题、评估与安全 | [docs/ai-technology](docs/ai-technology/index.md) |
| **系统设计** | 容量估算与方法论、分布式理论与事务、高并发读写、缓存与限流、消息队列、AI 系统设计及 19 个常见业务场景推演 | [docs/system-design](docs/system-design/index.md) |
| **工程实践** | Git 底层与协作恢复、测试策略与可靠交付、在线 DDL 迁移、应用安全、Docker / Kubernetes / Helm / GitOps、Redis 与 MQ 实战、线上排障与项目复盘 | [docs/engineering-practice](docs/engineering-practice/index.md) |
| **数据库** | MySQL 架构/索引/事务锁/日志、PostgreSQL、Redis、分库分表与 NewSQL、NoSQL、Elasticsearch、数据仓库、向量数据库与对象存储 | [docs/databases](docs/databases/index.md) |
| **数据结构与算法** | 经典排序与字符串匹配、线性结构、树与堆、图与搜索、动态规划、贪心与位运算，以及跳表、RoaringBitmap、AC 自动机、撮合引擎等工程实现 | [docs/data-structures-and-algorithms](docs/data-structures-and-algorithms/index.md) |
| **操作系统** | 进程与线程、CPU 调度、同步与锁、内存管理、文件系统、I/O 模型与零拷贝、系统调用与中断、eBPF 观测、容器隔离原理 | [docs/operating-systems](docs/operating-systems/index.md) |
| **计算机网络** | OSI 与 TCP/IP 模型、TCP / UDP、HTTP / HTTPS、HTTP/3 与 QUIC、gRPC 与 Protobuf、DNS、WebSocket、网络安全、CDN 与网络排障工具 | [docs/computer-networks](docs/computer-networks/index.md) |
| **Web 与框架** | Servlet / Spring / Spring Boot / Spring Cloud、Java 响应式与云原生、ASP.NET Core、Python FastAPI 与 Go Gin/gRPC、JavaScript / TypeScript、浏览器性能、React、Vue 3、Angular | [docs/web-and-frameworks](docs/web-and-frameworks/index.md) |
| **编程语言** | Java（基础、并发原理、并发工具与虚拟线程、集合、JVM、JMH）、C++、C#、Python、Go、Rust 的核心机制与工程实践 | [docs/programming-languages](docs/programming-languages/index.md) |

## 本地运行与校验

需要 Node.js 20+（运行算法示例校验需要 JDK 21+）：

```bash
git clone https://github.com/liukun2634/dev-interview-guide.git
cd dev-interview-guide
npm install
npm run docs:dev
```

仓库提供以下校验脚本，用于检查文档链接与部分示例代码：

```bash
npm run docs:check:source      # 检查 Markdown 内部链接与锚点
npm run docs:check:ai          # 提取并离线运行 AI 章节的 JavaScript 示例
npm run docs:check:algorithms  # 编译并运行算法章节的 Java 示例（需 JDK）
npm run docs:check             # AI 示例校验 + 站点构建 + 链接与 sitemap 校验
npm run docs:check:all         # 包含算法示例在内的完整校验（与 CI 一致）
```

## 参与贡献

欢迎通过 Issue 或 Pull Request 补充专题、修正表述与代码示例，具体流程和风格约定见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## License

除另有说明的第三方内容外，本项目采用 [CC BY-SA 4.0](./LICENSE) 许可协议。允许署名后的商业使用与改编，改编作品需沿用相同或兼容许可。
