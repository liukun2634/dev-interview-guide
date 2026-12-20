---
title: 系统设计
---

# 系统设计

本章面向 5 年以上工程师与架构师岗位的系统设计面试，覆盖分布式系统核心理论、高可用架构设计、常见技术组件，以及综合案例分析。目标是帮助读者建立完整的系统设计知识体系，在面试中能够结构化地分析和设计复杂系统。

## 系统设计知识全景图

| 领域 | 核心概念 |
|------|----------|
| 分布式理论 | CAP/BASE、一致性模型、共识算法（Paxos/Raft/ZAB）、分布式时钟、一致性哈希 |
| 存储与数据 | SQL/NoSQL/NewSQL 选型、分库分表、读写分离、数据一致性、缓存策略 |
| 计算与服务 | 微服务、Service Mesh、Serverless、容器编排（K8s） |
| 通信与协议 | REST/gRPC/GraphQL、消息队列、API 网关、服务发现 |
| 可靠性工程 | 高可用、限流熔断降级、故障转移、灾备、混沌工程 |
| 可观测性 | 分布式追踪、指标监控（Prometheus）、日志聚合（ELK）、告警 |

## 核心概念速查表

| 概念 | 简释 | 详细页面 |
|------|------|----------|
| 一致性哈希 / 虚拟节点 | 将节点和数据映射到同一哈希环，增减节点时仅迁移相邻区间数据 | [分布式理论](./distributed-theory) |
| CAP / BASE | CAP 讨论网络分区时线性一致性与可用性的取舍；BASE 是面向可用性与最终一致性的设计思路 | [分布式理论](./distributed-theory) |
| Paxos / Raft / ZAB | 三种分布式共识算法，用于在节点故障时就某个值达成一致 | [分布式理论](./distributed-theory) |
| 分布式锁 / Redlock | 利用 Redis 或 ZooKeeper 实现跨进程互斥，Redlock 是基于多节点 Redis 的锁方案 | [分布式理论](./distributed-theory) |
| 读写分离 / 主从复制 | 主库处理写请求，从库同步数据后处理读请求，提升读吞吐量 | [存储选型](./database-selection) |
| 分库分表 / ShardingKey | 按业务维度拆分数据库或表以突破单机容量，ShardingKey 决定数据路由规则 | [存储选型](./database-selection) |
| 时序数据库 / 列式存储 | 针对时间序列数据优化的数据库；列式存储适合分析型查询 | [存储选型](./database-selection) |
| Bloom Filter / HyperLogLog | Bloom Filter 用于快速判断元素是否存在；HyperLogLog 用于近似基数统计 | [缓存策略](./caching-strategies) |
| CDN / DNS / 反向代理 | CDN 将静态资源缓存到边缘节点；DNS 负责域名解析；反向代理负责请求分发和 SSL 终止 | [高可用架构](./high-availability) |
| 负载均衡算法 | 轮询、加权轮询、最少连接、一致性哈希等，用于将流量均衡分配到后端节点 | [高可用架构](./high-availability) |
| 蓝绿部署 / 金丝雀发布 | 蓝绿部署通过切换流量实现零停机上线；金丝雀发布先对小比例用户灰度验证 | [高可用架构](./high-availability) |
| 熔断 / 降级 / 限流 | 熔断在下游故障时快速失败；降级返回兜底响应；限流控制请求速率保护系统 | [限流与熔断](./rate-limiting) |
| 消息幂等 / Exactly-Once | 幂等约束重复副作用；Exactly-Once 必须说明事务、存储和外部副作用的保证范围 | [消息队列](./message-queue) |
| 服务发现 / 注册中心 | 服务启动时向注册中心注册地址，调用方动态查询实例列表，支持弹性伸缩 | [微服务架构](./microservices) |
| CQRS / Event Sourcing | CQRS 将读写模型分离；Event Sourcing 以事件日志为系统状态的唯一来源 | [微服务架构](./microservices) |
| 分布式 ID（Snowflake） | 全局唯一 ID 生成方案，由时间戳、机器 ID 和序列号组成，保证趋势递增 | [系统设计方法论](./system-design-methodology) |
| 倒排索引 / 分词 | 倒排索引将词映射到文档列表，是全文搜索的核心数据结构；分词是构建索引的前提 | [搜索与推荐](./search-and-recommendation) |
| OAuth2 / JWT / SSO | OAuth2 是授权框架；JWT 是无状态令牌格式；SSO 实现跨系统单点登录 | [API 设计](./api-design) |

## 面试考察维度

高级工程师和架构师岗位的系统设计面试，通常从以下五个维度综合评估：

1. **需求分析能力**：能否主动澄清需求、区分功能性与非功能性需求、识别系统核心矛盾和瓶颈
2. **架构抽象能力**：能否将复杂系统分解为职责清晰的组件，并画出合理的数据流和交互图
3. **技术深度**：对核心技术（缓存、消息队列、数据库、分布式协议）的掌握程度，能否说清楚内部原理
4. **权衡取舍**：能否清晰说明为什么选 A 而不选 B，包括一致性与可用性、性能与成本之间的取舍
5. **沟通表达**：能否结构化地阐述设计思路，主动引导讨论，对追问做出准确回应

## 分类地图

| 主题 | 概念 | 核心知识点 |
|------|------|------|
| [系统设计方法论](./system-design-methodology) | 从需求推导容量和正确性协议 | 逐层流量估算、并发与尾延迟、故障容量、业务不变量、短链案例 |
| [分布式理论](./distributed-theory) | 分布式系统的理论基石 | CAP/BASE、一致性模型、Paxos/Raft/ZAB、一致性哈希、分布式时钟 |
| [分布式事务](./distributed-transaction) | 跨服务数据一致性方案 | 2PC/3PC、TCC、Saga、本地消息表、事务消息 |
| [高可用架构](./high-availability) | 保障系统持续可用的设计原则 | SLI/SLO/错误预算、故障域、重试与 deadline、灾备切换、演练验收 |
| [高并发读架构](./high-concurrency-read) | 百万 QPS 读怎么扶 | 全链路逐级削峰（CDN/网关/多级缓存/读写分离）、商品详情/热搜/抢票案例 |
| [高并发写架构](./high-concurrency-write) | 秒杀/抢单/发帖的受理与恢复 | 可靠受理、Outbox、库存状态机、积压推导、幂等补偿、故障窗口 |
| [缓存策略](./caching-strategies) | 缓存的使用模式与一致性 | 提交后失效、旧值回填、版本水位、读己之写、新鲜度和回源预算 |
| [限流与熔断](./rate-limiting) | 流量控制与故障隔离 | 令牌桶/漏桶、熔断状态机、降级策略、Sentinel/Hystrix |
| [消息队列](./message-queue) | 异步解耦与削峰填谷 | Kafka/RocketMQ/RabbitMQ、消息可靠性、顺序消息、幂等消费 |
| [微服务架构](./microservices) | 服务拆分与治理 | 服务注册发现、API 网关、服务通信、CQRS、Event Sourcing |
| [存储选型](./database-selection) | 数据库技术选型与数据架构 | SQL/NoSQL/NewSQL、分库分表、读写分离、时序数据库、列式存储 |
| [API 设计](./api-design) | 接口设计规范与安全 | REST/gRPC/GraphQL、版本管理、OAuth2/JWT/SSO、API 网关 |
| [搜索与推荐](./search-and-recommendation) | 搜索引擎与推荐系统架构 | 倒排索引、分词、召回与排序、协同过滤、向量检索 |
| [综合案例](./real-world-cases) | 45 分钟高频综合题速览与架构权衡对照 | 秒杀、IM、Feed 流、短视频推荐核心矛盾与演进 |
| [系统设计实战题](./interview-cases/) | 以常见产品场景构造的模拟设计练习，规模与技术选型按题设讨论 | 即时通信、电商、支付、配送、协作与 AI 平台等场景 |
| [AI 系统设计方法论](./ai-design/) | AI 应用/平台系统设计的全流程设计方法 | 业务边界、权限与数据、评估指标、故障恢复与成本控制 |
| [企业知识库与可信 RAG](./ai-design/enterprise-rag) | 生产级可信 RAG 系统深度拆解 | 文档级撤权一致性、索引版本、检索评估与拒答策略 |

## 建议顺序

深入追问可沿三条线串联：

- **容量与故障**：方法论中的逐层估算 → 高可用的故障域与剩余容量 → [Kubernetes](../engineering-practice/kubernetes) 的 HPA、资源限制和发布预算。
- **读路径正确性**：缓存策略中的失效时序与新鲜度 → [Redis 实战](../engineering-practice/redis) 的复制、故障切换、L1 广播和排障。
- **写路径可靠性**：高并发写的受理状态机 → [分布式事务](./distributed-transaction) 的 Outbox/补偿 → Redis Stream 的 ACK、接管与持久去重。

按以下四个层次推进，可以有效建立知识体系：

1. **方法论**：先看 [系统设计方法论](./system-design-methodology)，掌握面试答题框架，避免在没有结构的情况下陷入细节
2. **理论基础**：阅读 [分布式理论](./distributed-theory) 和 [分布式事务](./distributed-transaction)，打牢 CAP/BASE/一致性的理论基础
3. **技术组件**：依次学习 [高可用架构](./high-availability)、[高并发读架构](./high-concurrency-read)、[高并发写架构](./high-concurrency-write)、[缓存策略](./caching-strategies)、[限流与熔断](./rate-limiting)、[消息队列](./message-queue)、[存储选型](./database-selection)、[API 设计](./api-design)
4. **综合应用**：结合 [微服务架构](./microservices)、[搜索与推荐](./search-and-recommendation) 和 [综合案例](./real-world-cases)，做到融会贯通
