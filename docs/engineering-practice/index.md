---
title: 工程实践
---

# 工程实践

本章覆盖生产环境中的核心工程技术，侧重**概念理解**和**面试应对**。每个主题按统一模板编写：核心概念 → 典型场景 → 面试常问 → 常见陷阱。

## 分类地图

| 主题 | 核心知识点 |
|------|------|
| [项目深挖、故障复盘与行为面试](./project-deep-dive-and-bq) | 3 分钟项目叙事、5 类架构追问、Postmortem 证据链、STAR-L 与高质量反问 |
| [Git 底层原理与团队协作](./git-workflow) | 对象模型（Blob/Tree/Commit）、Merge vs Rebase、`reflog`/`revert -m`/`bisect` 事故恢复 |
| [测试策略与可靠交付](./testing-and-delivery) | 分层测试、确定性并发、契约、真实依赖、CI 门禁与发布证据 |
| [在线数据库变更与平滑迁移](./online-ddl-migration) | MySQL MDL 锁队列雪崩、`INSTANT`/`INPLACE`、`gh-ost` vs `pt-osc`、Expand-Contract 零停机演进 |
| [应用安全与供应链防御](./application-security) | BOLA/IDOR 越权、SQLi/SSRF 防御、双密钥轮换、SBOM 与制品签名 |
| [设计模式](./design-patterns) | SOLID 原则、8 大高频模式、Spring 应用 |
| [Docker 容器化](./docker) | 容器 vs VM、镜像分层、Dockerfile、Compose |
| [Kubernetes 核心架构与调度](./kubernetes) | 控制循环、Pod 生命周期、Workload 控制器、调度策略、CNI 网络与 CSI 存储 |
| [Kubernetes 弹性治理、发布与排障](./kubernetes-operations) | Requests/Limits 与 QoS、HPA/VPA/PDB、滚动发布优雅停机、安全治理与 5 类 Pod 故障排查 |
| [Helm 与 Kustomize](./helm-kustomize) | 模板、覆盖配置、渲染验证与环境差异 |
| [GitOps 与 Argo CD](./gitops-argo-cd) | 声明式交付、调谐、权限与回退 |
| [Redis 实战](./redis) | 复制持久化、租约边界、Stream 恢复、Lua 与生产诊断 |
| [消息队列](./message-queue) | Kafka/RabbitMQ、可靠投递、幂等消费、顺序保证 |
| [微服务治理](./microservice-governance) | 限流/熔断/降级、服务注册发现、配置中心 |
| [监控与可观测性](./monitoring-observability) | Metrics/Logs/Traces 三大支柱、Prometheus、ELK |
| [CPU 与内存排障](./cpu-memory-troubleshooting) | 从业务症状到系统、运行时和容器资源证据 |
| [分布式 ID 生成](./distributed-id) | 雪花算法、号段模式、UUID 对比 |

## 反例自测入口

- **一条 `ALTER TABLE` 拖垮全库读写**：为什么加一个字段会把后续所有普通 `SELECT` 全部卡死在 `Waiting for table metadata lock`？ → [在线数据库变更](./online-ddl-migration)
- **`git revert` 掉一次合并后，再合该分支代码凭空消失**：如何理解 `-m 1` 与祖先关系，以及正确补救方式？ → [Git 底层原理](./git-workflow)
- **滚动发布时新老 Pod 切换出现大量 502**：为什么仅配 `readinessProbe` 仍会丢请求，`preStop` 延迟如何规避 Endpoints 异步摘除竞态？ → [Kubernetes 弹性治理、发布与排障](./kubernetes-operations)
- **Kafka 消费循环里调用无参 `commitSync()` 反而丢消息**：为什么会跳过尚未处理的记录？ → [消息队列](./message-queue)
- **角色鉴权通过却被横向越权拖库**：为什么仅校验 JWT + Role 拦不住 BOLA/IDOR？ → [应用安全与供应链防御](./application-security)

## 建议学习顺序

1. **研发协同与交付底线**：先看 [Git 底层原理与团队协作](./git-workflow)、[测试策略与可靠交付](./testing-and-delivery)、[在线数据库变更与平滑迁移](./online-ddl-migration) 和 [应用安全与供应链防御](./application-security)。
2. **高频中间件与代码设计**：接着看 [Redis 实战](./redis)、[消息队列](./message-queue) 和 [设计模式](./design-patterns)，重点掌握锁租约、幂等消费与状态并发安全。
3. **容器与云原生体系**：再看 [Docker 容器化](./docker)、[Kubernetes 核心架构与调度](./kubernetes)、[Kubernetes 弹性治理、发布与排障](./kubernetes-operations)、[Helm 与 Kustomize](./helm-kustomize) 与 [GitOps 与 Argo CD](./gitops-argo-cd)。
4. **线上治理、排障与面试叙事**：最后看 [微服务治理](./microservice-governance)、[监控与可观测性](./monitoring-observability)、[CPU 与内存排障](./cpu-memory-troubleshooting)、[分布式 ID 生成](./distributed-id) 与 [项目深挖、故障复盘与行为面试](./project-deep-dive-and-bq)。
