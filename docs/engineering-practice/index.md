---
title: 工程实践
---

# 工程实践

本章覆盖生产环境中的核心工程技术，侧重**概念理解**和**面试应对**。每个主题按统一模板编写：核心概念 → 典型场景 → 面试常问 → 常见陷阱。

## 分类地图

| 主题 | 核心知识点 | 面试热度 |
|------|------|------|
| [项目深挖、故障复盘与行为面试](./project-deep-dive-and-bq) | 3 分钟项目叙事、5 类架构追问、Postmortem 证据链、STAR-L 与高质量反问 | 🔥🔥🔥 |
| [测试策略与可靠交付](./testing-and-delivery) | 分层测试、确定性并发、契约、真实依赖、CI 门禁与发布证据 | 🔥🔥🔥 |
| [设计模式](./design-patterns) | SOLID 原则、8 大高频模式、Spring 应用 | 🔥🔥🔥 |
| [Docker 容器化](./docker) | 容器 vs VM、镜像分层、Dockerfile、Compose | 🔥🔥🔥 |
| [Kubernetes](./kubernetes) | 控制循环、网络存储、HPA、PDB、资源限制与发布排障 | 🔥🔥 |
| [Helm 与 Kustomize](./helm-kustomize) | 模板、覆盖配置、渲染验证与环境差异 | 🔥🔥 |
| [GitOps 与 Argo CD](./gitops-argo-cd) | 声明式交付、调谐、权限与回退 | 🔥🔥 |
| [Redis 实战](./redis) | 复制持久化、租约边界、Stream 恢复、Lua 与生产诊断 | 🔥🔥🔥 |
| [消息队列](./message-queue) | Kafka/RabbitMQ、可靠投递、幂等消费、顺序保证 | 🔥🔥🔥 |
| [微服务治理](./microservice-governance) | 限流/熔断/降级、服务注册发现、配置中心 | 🔥🔥 |
| [监控与可观测性](./monitoring-observability) | Metrics/Logs/Traces 三大支柱、Prometheus、ELK | 🔥🔥 |
| [CPU 与内存排障](./cpu-memory-troubleshooting) | 从业务症状到系统、运行时和容器资源证据 | 🔥🔥 |
| [分布式 ID 生成](./distributed-id) | 雪花算法、号段模式、UUID 对比 | 🔥🔥 |

## 建议学习顺序

1. **面试前先校准叙事与验证底线**：先看 [项目深挖、故障复盘与行为面试](./project-deep-dive-and-bq) 和 [测试策略与可靠交付](./testing-and-delivery)，确保简历里的每个项目都能说清“为什么选 A 不选 B、如何验证、失败怎么止血”。
2. **高频工程基础**：接着看 [Redis 实战](./redis)、[消息队列](./message-queue) 和 [设计模式](./design-patterns)，重点掌握客户端可靠消费、锁租约边界与状态并发安全。
3. **容器与云原生交付**：再看 [Docker 容器化](./docker)、[Kubernetes](./kubernetes)、[Helm 与 Kustomize](./helm-kustomize) 与 [GitOps 与 Argo CD](./gitops-argo-cd)。
4. **线上治理与排障闭环**：最后看 [微服务治理](./microservice-governance)、[监控与可观测性](./monitoring-observability)、[CPU 与内存排障](./cpu-memory-troubleshooting) 和 [分布式 ID 生成](./distributed-id)。
