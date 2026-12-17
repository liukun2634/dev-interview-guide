---
title: Kubernetes 核心架构与调度
---

# Kubernetes 核心架构与调度

<span class="dig-tag dig-tag--category">工程实践</span> <span class="dig-tag dig-tag--advanced">进阶</span> <span class="dig-tag dig-tag--hot">高频</span>

> **系列导航**：本页为 Kubernetes 上篇，聚焦控制平面与数据平面架构、List-Watch / Informer 控制循环、Pod 生命周期与探针、工作负载控制器、调度机制、CNI/Service/Gateway API 网络、PV/PVC/CSI 存储及 Operator 模式。资源治理（QoS/OOM/CFS 节流）、HPA/VPA/KEDA/PDB、发布策略与优雅终止、RBAC/PSS/NetworkPolicy 及生产排障请阅读下篇 [Kubernetes 弹性治理、发布与排障](./kubernetes-operations)。

::: tip 💡 核心要点
Kubernetes 是容器编排的事实标准。**学习顺序：先懂设计哲学（声明式 + 控制循环）→ 再吃透控制平面与 Node 协作 → 逐个模块理解 Pod、工作负载、调度、网络与存储背后的“为什么”**；弹性治理、优雅发布与故障排障在下篇展开。
:::

## 控制循环与请求路径总览

```mermaid
flowchart LR
    subgraph CP["控制平面 Control Plane"]
        API["API Server<br/>认证 / 授权 / 准入"] <--> ETCD["etcd<br/>唯一事实来源"]
        CM["Controller Manager<br/>Informer + Workqueue 调谐"] <-->|"List-Watch"| API
        SCH["Scheduler<br/>Filter / Score / Bind"] <-->|"List-Watch"| API
    end
    subgraph DP["数据平面 Node"]
        KL["kubelet<br/>CRI 启动容器 + 探针"] <-->|"List-Watch"| API
        KP["kube-proxy / eBPF<br/>Service 负载均衡"] <-->|"Watch EndpointSlice"| API
        POD["Pod<br/>共享网络与存储卷"]
        KL --> POD
        KP --> POD
    end
    USR["kubectl apply / 业务流量"] -->|"声明期望状态"| API
    USR -->|"Ingress / Gateway API"| KP
```

本页结构：

1. [核心概念](#一、核心概念-是什么) —— K8s 是什么、设计哲学、整体架构、控制循环深挖
2. [核心模块详解](#二、核心模块详解) —— Pod 与探针、工作负载、配置、Service 与网络、存储、调度、Operator
3. [基础部署示例](#三、基础部署示例) —— 无状态部署与配置注入 YAML
4. [面试常见问题](#四、面试常见问题-架构与调度篇) —— 架构、工作负载、网络、存储与 Operator 高频题

---

# 一、核心概念（是什么）

## 1.1 K8s 解决什么问题

容器（Docker）解决了"单个应用怎么打包和运行"，但生产环境有成百上千个容器，带来新问题：**挂了谁重启？流量怎么分发？怎么滚动升级不停机？配置和密钥怎么管？跨机器怎么调度？** Kubernetes 就是解决这些"**大规模容器编排**"问题的系统。

## 1.2 设计哲学：理解 K8s 的思维模型

在记忆一堆组件之前，先理解 K8s 的**三条设计主线**——几乎所有面试深挖题都能用它们解释。

### 主线一：声明式 API（Declarative）

**命令式 vs 声明式**是理解 K8s 的第一把钥匙：

| 范式 | 你怎么表达 | 例子 |
|------|-----------|------|
| **命令式**（Imperative） | 告诉系统**怎么做**（一步步操作） | `docker run` / `docker stop` / 手动扩容 |
| **声明式**（Declarative） | 告诉系统**要什么**（期望的最终状态） | `replicas: 3`——我要 3 个副本，怎么达到你自己想办法 |

> **核心思想**：用户只声明**期望状态（Desired State）**写进 etcd，K8s 自己负责把**实际状态（Current State）**不断拉向期望状态。你不用管"当前有几个 Pod、挂了要重建谁"——这些都交给控制器。

**为什么声明式更好**：
- **幂等**：同一份 YAML `apply` 一百次结果一样，不怕重复执行
- **自愈**：Pod 挂了控制器自动重建，因为"实际 ≠ 期望"
- **可版本化**：YAML 进 Git 就是 GitOps 的基础（ArgoCD 的原理）

### 主线二：控制循环（Control Loop / Reconciliation）

K8s 的"大脑"不是一次性执行命令，而是**无数个控制器在跑无限循环**，每个循环做三件事：

```
      ┌──────────────────────────────────┐
      │        Reconcile Loop            │
      │   1. Observe  观察实际状态         │  ← 从 API Server 读当前状态
      │   2. Diff     对比期望状态         │  ← Desired（etcd）vs Current
      │   3. Act      执行动作消除差异      │  ← 创建/删除/更新资源
      │        ↺  （永远循环）             │
      └──────────────────────────────────┘

例：Deployment 期望 replicas=3，实际只有 2 个
   → Diff 发现少 1 个 → ReplicaSet 控制器创建 1 个新 Pod → 收敛
```

> **这就是 K8s 自愈能力的本质**：不是"监控到故障再告警人工处理"，而是"控制器持续对比期望与实际，自动消除差异"。理解了 reconcile loop，就理解了 Deployment 滚动更新、HPA 扩缩容、Operator 的共同原理——**它们全是控制循环的不同实现**。

### 主线三：一切围绕 API Server + etcd

```
     用户 / 控制器 / kubelet
              │  （只能通过 API Server 读写，谁都不能直连 etcd）
              ▼
      ┌──────────────┐        ┌────────┐
      │  API Server  │ ◄────► │  etcd  │   ← 唯一的"事实来源"(Source of Truth)
      └──────────────┘        └────────┘
              ▲
      list-watch（增量监听状态变化，而非轮询）
```

| 设计 | 为什么这么设计 |
|------|--------------|
| **只有 API Server 能访问 etcd** | 收敛所有认证/授权/准入/校验逻辑到一处；其他组件无状态，可任意重启/多副本 |
| **API 资源状态持久化到 etcd** | etcd 用 Raft 维护一致性；应用数据、节点上的容器状态和外部云资源并不因此获得备份 |
| **组件间用 list-watch 而非轮询** | 控制器/kubelet 通过 watch **长连接增量接收**状态变更，实时且低开销；避免几千个组件疯狂轮询 API Server |
| **控制器通过 API 资源解耦** | 编排协作以资源状态为中心；API Server 到 kubelet 的日志/执行请求、kubelet 到运行时的 CRI 调用等仍是直接通信 |

::: tip 💡 面试黄金回答（一句话讲透 K8s 设计）

> **"K8s 的本质是一个声明式的状态机：用户把期望状态写进 etcd，一群控制器通过 list-watch 监听变化，各自跑 reconcile loop 不断把实际状态拉向期望状态。所有读写都经过 API Server，etcd 是唯一事实来源。理解了'声明式 + 控制循环'，滚动更新、自愈、HPA、Operator 就都是同一个模式的不同实现。"**

:::

## 1.3 整体架构

**控制平面（Control Plane）与数据平面（Node）分离**是 K8s 的基本架构：控制平面负责"决策"（调度、编排、状态管理），Node 负责"执行"（真正跑容器）。

```
┌─────────────────── 控制平面 Control Plane（Master）───────────────────┐
│  API Server    Scheduler    Controller Manager    Cloud Controller   │
│                          etcd（集群状态存储）                          │
└──────────────────────────────────────────────────────────────────────┘
         │                    │                    │
┌─── Node 1 ───┐     ┌─── Node 2 ───┐     ┌─── Node 3 ───┐
│ kubelet       │     │ kubelet       │     │ kubelet       │
│ kube-proxy    │     │ kube-proxy    │     │ kube-proxy    │
│ 容器运行时     │     │ 容器运行时     │     │ 容器运行时     │
│ ┌───┐ ┌───┐  │     │ ┌───┐ ┌───┐  │     │ ┌───┐        │
│ │Pod│ │Pod│  │     │ │Pod│ │Pod│  │     │ │Pod│        │
│ └───┘ └───┘  │     │ └───┘ └───┘  │     │ └───┘        │
└──────────────┘     └──────────────┘     └──────────────┘
```

**Master（控制平面）组件**：

| 组件 | 职责 | 一句话理解 |
|------|------|-----------|
| **API Server** | 集群统一入口，所有操作经 REST API；负责认证、授权、准入、校验 | 集群"前台"，唯一能读写 etcd 的组件 |
| **Scheduler** | 监听未调度 Pod，按资源/亲和性等策略分配到合适 Node | 只决定"放哪个节点"，不负责启动 |
| **Controller Manager** | 运行各类控制器（Deployment、ReplicaSet、Node、Endpoint…），持续收敛状态 | reconcile loop 的"集散地" |
| **etcd** | 分布式 KV 存储，保存集群全部状态，Raft 强一致 | 集群唯一"事实来源"，挂了集群失忆 |
| **Cloud Controller Manager** | 对接云厂商 API（LB、云盘、节点生命周期） | 让 K8s 与云平台解耦 |

**Node（数据平面）组件**：

| 组件 | 职责 |
|------|------|
| **kubelet** | 每个 Node 的"代理"，接收 PodSpec 确保容器按期望运行；上报节点/Pod 状态 |
| **kube-proxy** | 维护节点网络规则（iptables/IPVS），实现 Service 转发与负载均衡 |
| **容器运行时（CRI）** | 真正拉镜像、跑容器（containerd、CRI-O；Docker 已于 1.24 移除 dockershim）|

::: tip 💡 一次 `kubectl apply` 背后发生了什么（高频串场题）

> ① `kubectl` 把 YAML 发给 **API Server** → 认证/授权/准入 → 写 **etcd**；② **Deployment Controller** watch 到 → 创建 ReplicaSet；③ **ReplicaSet Controller** watch 到 → 创建 Pod 对象（还没节点）；④ **Scheduler** watch 到未调度 Pod → 选节点 → 写回 `nodeName`；⑤ 对应节点 **kubelet** watch 到 → 调容器运行时拉镜像起容器；⑥ kubelet 上报状态写回 etcd → `kubectl get pod` 看到 Running。
>
> **编排链路由 API 资源变化驱动，控制器监听的是 API Server，而不是直连 etcd。** kubelet 仍要通过 CRI 调用运行时。`Running` 只描述 Pod 阶段，不等于应用已经 Ready，也不等于请求已经可以通过 Service 成功到达。

:::

## 1.4 核心资源对象总览

| 资源对象 | 作用 | 详见 |
|----------|------|------|
| **Pod** | 最小调度单元，封装一个或多个容器 | [2.1](#_2-1-pod-最小调度单元) |
| **Deployment / ReplicaSet** | 声明式管理无状态 Pod，滚动更新/回滚 | [2.2](#_2-2-工作负载-workload) |
| **StatefulSet / DaemonSet / Job / CronJob** | 有状态 / 每节点 / 批处理 | [2.2](#_2-2-工作负载-workload) |
| **Service / Ingress** | 稳定访问入口 / 七层路由 | [2.4](#_2-4-service-与网络) |
| **ConfigMap / Secret** | 配置 / 敏感数据注入 | [2.3](#_2-3-配置管理-configmap-secret) |
| **PV / PVC / StorageClass** | 持久化存储 | [2.5](#_2-5-存储-volume-pv-pvc) |
| **HPA / VPA / PDB** | 自动伸缩与中断预算 | [下篇：弹性治理](./kubernetes-operations#二、自动伸缩与可用性预算) |
| **RBAC / PSS / NetworkPolicy** | 权限、Pod 安全与网络隔离 | [下篇：安全与隔离](./kubernetes-operations#四、安全与网络隔离) |

## 1.5 控制循环深挖：事件会丢，为什么仍能收敛？

控制器不是把每个通知当作必须执行一次的业务命令，而是把通知当作“这个对象可能需要重新检查”的提示。典型链路是：

```text
API Server LIST/WATCH
  -> Informer 本地缓存
  -> Workqueue（通常按 namespace/name 排队、去重）
  -> Reconcile：读当前状态，计算差异，执行有限动作
  -> 成功后结束；暂时失败则限速重试
```

**为什么不直接在 watch 回调里创建资源？** 事件可能重复，连接可能中断，控制器可能在执行外部操作后崩溃；本地缓存也可能暂时落后于 API Server。必须基于当前状态做幂等调谐，而不是假定通知恰好送达一次。watch 的旧 `resourceVersion` 不再可用时，客户端需要重新 LIST 并恢复 WATCH。

| 字段/机制 | 解决的问题 | 不能推导出的保证 |
|-----------|------------|------------------|
| `metadata.resourceVersion` | 标识资源版本；更新时用于乐观并发控制，冲突后重新读取并计算 | 不是业务时间戳，也不能当作业务自增序列 |
| `metadata.generation` | 对 Deployment 等资源，期望配置变化会递增代数 | 不表示控制器已经完成发布 |
| `status.observedGeneration` | 支持该字段的控制器报告自己观察到的期望代数 | “已观察”不等于“全部副本可用”，还要看 Conditions 和副本数 |
| `ownerReferences` | 建立 Deployment、ReplicaSet、Pod 等从属关系，供垃圾回收使用 | 不负责回滚外部数据库、云服务中的副作用 |
| `finalizers` | 删除时先设置 `deletionTimestamp`，等待清理控制器完成职责后移除标记 | 控制器失效会让对象长期 Terminating；强行移除可能泄漏外部资源 |

**Operator 创建云资源的例子**：创建云盘成功后，写回 Kubernetes 状态失败。下一次调谐不能盲目再创建一块盘，应通过对象 UID 派生的幂等标识查询已有资源，再补写状态。删除则要考虑云 API 超时、资源已不存在、凭据失效，确保重试能够推进，而不是无限重复副作用。

### 控制平面故障与业务故障不是同一件事

| 故障 | 通常还能工作 | 受影响的能力与检查点 |
|------|--------------|----------------------|
| API Server 暂不可用 | 已运行容器与已下发的部分网络规则可能继续服务 | 新发布、调度及状态更新受阻；依赖实时 Kubernetes API 的应用可能直接失败 |
| Scheduler 不可用 | 已调度 Pod 不会因此停止 | 新 Pod 保持 Pending；检查调度器健康和 leader election |
| Controller Manager 不可用 | 现有进程通常继续运行 | 副本补齐、节点处理等调谐受阻，不能把“存量可用”当作“自愈可用” |
| etcd 失去多数派 | 现有数据平面可能继续运行 | 控制平面无法正常提交状态更新；恢复 quorum 或按流程恢复快照 |
| 工作节点失联 | 其他节点上的副本可能继续服务 | 检测、驱逐、重建、存储挂载都需要时间；失联节点上的旧进程未必已停止 |

**备份边界**：etcd 快照保存 Kubernetes API 状态，不包含 PVC 中的数据库数据，也不自动包含外部密钥和所有证书。恢复演练要同时验证 etcd 快照、解密所需密钥、应用备份、卷快照一致性及恢复后的网络依赖，实际测量 RPO/RTO。

---

# 二、核心模块详解

> 每个模块按"**是什么 → 怎么用 → 为什么这么设计（原因和内核）**"讲。

## 2.1 Pod（最小调度单元）

### 是什么

Pod 是 K8s 最小调度单元，封装一个或多个共享资源的容器。

### 为什么 Pod 是最小单位，而不是容器？（设计内核）

> **Pod = 一组"必须部署在一起、共享资源"的容器的原子单元。**

| 设计原因 | 说明 |
|---------|------|
| **共享网络** | 同 Pod 内所有容器共享网络命名空间（同一 IP、同一端口空间），可 `localhost` 互访——适合主容器 + Sidecar |
| **共享存储** | 同 Pod 容器可挂同一个 Volume，方便数据共享 |
| **共同生命周期** | "生死与共"的进程作为整体调度、伸缩、重建，避免调度到不同节点无法通信 |
| **保持单一职责** | 一个容器一个进程（Docker 最佳实践），多进程协作用多容器 Pod 而非"胖容器" |

**Sidecar 模式**是 Pod 多容器设计的最典型应用：主容器专注业务，Sidecar 处理横切关注点（服务网格代理、日志、监控），二者共享网络与存储、同生共死。K8s **1.28 引入原生 Sidecar**（`initContainers` + `restartPolicy: Always`），保证 Sidecar 先启动、晚退出，解决启动竞态与优雅退出。

### Pod 生命周期

```
Pending → Running → Succeeded / Failed

Pod 内部启动过程（不含原生 Sidecar 的常规情况）:
  Init Container（串行，全部成功才继续）
    → Main Container 启动，PostStart Hook 可能与入口进程并发
      → 运行中（探针持续检测）
        → 进入终止宽限期 → PreStop Hook（可选）→ TERM → 到期后 KILL
```

| 阶段 | 含义 |
|------|------|
| **Pending** | 已接受但容器未全部创建（拉镜像/调度中）|
| **Running** | 至少一个容器在运行 |
| **Succeeded** | 所有容器正常退出（exit 0），不重启 |
| **Failed** | 所有容器退出，至少一个非正常退出 |
| **Unknown** | 无法获取状态（通常节点失联）|

**Init Container 典型用途**：等待依赖就绪（DB/配置中心）、预处理数据、权限/网络初始化——串行执行且必须全成功，主容器才启动。

### 三种探针（分工不同，不能混用）

| 探针 | 作用 | 失败后果 | 用途 |
|------|------|---------|------|
| **livenessProbe** | 是否**还活着** | **重启容器** | 检测死锁等无法自恢复状态 |
| **readinessProbe** | 是否**能接流量** | **从 EndpointSlice 摘除**（不重启） | 启动预热、依赖未就绪先不接流量 |
| **startupProbe** | 是否**启动完成** | 重启；**通过前禁用另两个** | 保护启动慢的应用（Java/大模型） |

::: warning ⚠️ liveness 和 readiness 别用同一个查外部依赖的端点

> 若两者都探包含 DB 检查的 `/health`，DB 抖动可能导致所有实例反复重启，进一步增加连接与恢复压力。liveness 应检查进程自身不可恢复的故障；readiness 判断能否提供所承诺的服务，而不是把所有下游都列为硬依赖。共享依赖故障时，若所有副本同时被摘除，反而失去返回缓存或降级响应的能力。

:::

## 2.2 工作负载（Workload）

### 是什么

Pod 通常不直接创建，而是交给上层 **Workload Controller** 管理。选哪个取决于应用特性：

| Controller | 适用场景 | 核心特性 | 典型例子 |
|-----------|---------|---------|---------|
| **Deployment** | **无状态**应用 | Pod 对等、随机命名、滚动更新/回滚 | Web 服务、API 网关 |
| **StatefulSet** | **有状态**应用 | 稳定标识（`app-0`）+ 独立存储 + 有序启动/伸缩 | MySQL、Kafka、ZK |
| **DaemonSet** | **每节点一个** | 每 Node 各跑一个，节点加入自动补 | 日志采集、监控、CNI |
| **Job** | **一次性任务** | 跑完即退，保证成功完成 N 次 | 数据迁移、批处理 |
| **CronJob** | **定时任务** | 按 cron 周期创建 Job | 定时备份、报表 |

### Deployment vs StatefulSet（高频对比）

| 维度 | Deployment | StatefulSet |
|------|-----------|-------------|
| Pod 身份 | 随机后缀（`app-7d4f-xk2p`）| 稳定有序（`app-0`、`app-1`）|
| 网络标识 | IP 随机变化 | 固定 DNS，配 Headless Service |
| 存储 | 共享或无持久存储 | 每 Pod 独占 PVC，重建仍绑原数据 |
| 启动/伸缩顺序 | 通常并行，不保证顺序 | 默认 `OrderedReady`；可用 `Parallel` 放宽扩缩容顺序，更新另由更新策略控制 |

### 为什么是 Deployment → ReplicaSet → Pod 三层？（设计内核）

> **关键答案：为了实现滚动更新和版本回滚。**

```
Deployment（管版本 + 更新策略）
    ├── ReplicaSet v1（旧版本 image:1.0）← 保留，用于回滚
    └── ReplicaSet v2（新版本 image:2.0）← 当前
            └── Pod、Pod、Pod

滚动更新: 按策略增加 v2、缩减 v1；是否无损取决于容量、就绪和摘流
回滚:     恢复旧 Pod 模板，扩容旧 ReplicaSet、缩减新 ReplicaSet
```

**职责分离**：ReplicaSet 只负责"维持 N 个副本"（副本控制）；Deployment 在其上管理"多版本 + 更新策略 + 回滚"（版本控制）。`revisionHistoryLimit` 保留的是历史 ReplicaSet 对象，不保证旧 Pod 或节点镜像缓存仍在。回滚仍可能经历调度、拉镜像、启动和就绪检查；也不会自动恢复数据库 schema 或外部配置。

## 2.3 配置管理（ConfigMap / Secret）

### 是什么

- **ConfigMap**：存非敏感配置（键值对或配置文件）
- **Secret**：存敏感数据（密码、证书、token）

两者都可通过**环境变量**或**文件挂载**注入 Pod。

### 设计内核：Secret 不是加密，只是 Base64

> Secret 数据仅 Base64 编码，任何有读权限的人都能 `base64 -d` 还原明文。生产必须：① 开 etcd 静态加密（EncryptionConfiguration）；② 用外部密钥系统（Vault / AWS Secrets Manager / External Secrets Operator）；③ RBAC 严格限制读取权限。

**环境变量 vs 文件挂载的关键区别**：普通投射卷中的 ConfigMap/Secret 更新会最终同步，但使用 `subPath` 挂载不会自动更新，应用也必须主动重新读取或监听文件变化。环境变量在容器启动后固定，需要替换 Pod 才能使用新值。不可变配置配合版本化名称或 Pod 模板中的配置摘要，可以把配置变化纳入可追踪的发布过程。

## 2.4 Service 与网络

### 为什么需要 Service？—— Pod 是"牲畜"不是"宠物"（设计内核）

**Pod 是临时的（Ephemeral）**：滚动更新、扩缩容、故障重建都会让 Pod 被销毁重建，**IP 每次都变**。客户端直接记 Pod IP，一重建就找不到了。

```
没有 Service: 客户端记 10.1.1.5 → Pod 重建 → 变 10.1.1.9 → 找不到 ❌
有 Service:   客户端访问 Service（稳定 ClusterIP / DNS）
              → Service 靠 Label Selector 动态跟踪 Pod → 负载均衡到存活 Pod ✅
```

> **Service 的本质**：给一组"随时会变"的 Pod 一个**稳定虚拟入口（ClusterIP + DNS + 负载均衡）**，靠 **Label Selector** 动态维护后端列表（Endpoints）。这就是"把 Pod 当牲畜而非宠物"（Cattle not Pets）云原生理念。

### Service 类型

| 类型 | 访问范围 | 适用 |
|------|----------|------|
| **ClusterIP**（默认） | 仅集群内部 | 微服务互调 |
| **NodePort** | 集群外，`节点IP:端口`（30000-32767）| 测试临时对外 |
| **LoadBalancer** | 集群外，云厂商 LB | 生产对外暴露 |
| **ExternalName** | DNS 返回外部名称的 CNAME | 外部服务别名，不提供代理或健康检查 |
| **Headless**（`clusterIP: None`） | 返回 Pod IP 列表 | StatefulSet 固定寻址 |

> Headless 是 `ClusterIP` Service 的一种配置，不是单独的 `spec.type`。生产 HTTP 服务常用 **ClusterIP + Ingress/Gateway** 组合；NodePort 也可以作为外部负载均衡的后端，并非只能用于测试。

### 服务发现 + Endpoints（内核）

在常用的 `cluster.local` 集群域下，CoreDNS 为 Service 提供 `<service>.<namespace>.svc.cluster.local` 记录。EndpointSlice 控制器维护后端地址及 `ready`、`serving`、`terminating` 条件，网络数据平面据此选择后端。普通 Service 通常不把新连接分配给未就绪 Pod，但 `publishNotReadyAddresses` 等配置会改变此行为；已有连接也不会因 readiness 失败自动迁移。新系统优先使用 EndpointSlice，旧 Endpoints API 已从 Kubernetes 1.33 起弃用。

### 容器网络模型与 CNI

**K8s 网络四大铁律**：① 每个 Pod 一个 IP，Pod 内容器共享网络命名空间；② 所有 Pod 不经 NAT 互通（跨节点也是）；③ 节点与 Pod 互通；④ Pod 自看 IP == 他看它的 IP。

> **关键**：Kubernetes 定义 Pod 网络模型，常见 Linux 容器运行时通过 CNI 接口调用网络插件完成地址分配、网络配置。CNI 是独立规范，不是由 Kubernetes 单独定义；NetworkPolicy 是否生效取决于网络实现。

| 网络实现 | 常见能力 | 选型时必须确认 |
|----------|----------|----------------|
| **Flannel** | VXLAN 等 Pod 连通方案 | 单独使用通常不执行 NetworkPolicy，需要其他策略组件 |
| **Calico** | 路由、Overlay、网络策略及可选 eBPF 数据平面 | 底层网络是否支持路由模式、MTU、策略与内核兼容性 |
| **Cilium** | eBPF 数据平面、网络策略、可观测性及可选 Service 代理替换 | 内核要求、替换 kube-proxy 的配置、升级与故障定位成本 |

### kube-proxy 与替代数据平面（内核 + 规模瓶颈）

| 实现 | 核心机制 | 评估重点 |
|------|----------|----------|
| kube-proxy **iptables** | 生成 netfilter 规则，配合 conntrack 转发 | 新连接匹配成本、规则同步耗时、Service/Endpoint 变化频率 |
| kube-proxy **nftables** | 使用 nftables 的集合和映射表达转发规则 | Kubernetes、内核和网络插件支持情况，以及 NodePort 等行为差异 |
| kube-proxy **IPVS** | IPVS 虚拟服务和连接调度，部分功能仍需其他规则 | 维护状态及 Service 语义兼容性，不能仅凭查表复杂度认定更优 |
| **eBPF Service 实现** | 由 Cilium 等网络组件实现，可替换 kube-proxy | 不是 kube-proxy 的一个模式；评估功能、可观测性与运维能力 |

> **ClusterIP 是服务虚拟地址，但实现不唯一**：iptables 模式通常不把它绑定到接口，IPVS 模式可能绑定到虚拟接口。Service 面向配置的传输层端口，`ping` 的 ICMP 结果不能判定 Service 是否正常；抓包能看到什么取决于抓取位置与数据平面。应通过目标协议和端口验证，不以固定 Service 数量作为换方案的唯一阈值。

### 一次集群内 HTTP 请求经过哪些层？

1. 客户端解析 Service 名称，普通 ClusterIP Service 返回虚拟 IP；Headless 通常返回后端地址，选择与重试更多由客户端承担。
2. 建立连接时，节点的数据平面选择后端，将流量送到 `targetPort`。EndpointSlice 和 API Server 不在每个请求的数据转发路径上。
3. 后端在其他节点时，由网络插件配置的路由或隧道完成跨节点传输。Overlay 需要考虑封装后的 MTU；大包失败而小包成功时应检查 PMTU。
4. TCP 连接建立后通常保持同一后端。HTTP keep-alive、HTTP/2 与 gRPC 的长连接可能造成负载倾斜，增加 Pod 不等于存量连接自动再平衡。
5. 外部流量还涉及云 LB、Ingress/Gateway、源地址转换与连接排空。`externalTrafficPolicy: Local` 可限制为节点本地后端，但要配合 LB 健康检查，考虑节点间流量不均。

**排查顺序**：域名解析 → Pod IP 与端口 → Service IP 与端口 → Ingress/Gateway。Pod IP 可达而 Service 不通，优先检查 selector、EndpointSlice、端口和数据平面规则；只有域名不通，优先检查 CoreDNS、DNS 出站策略和客户端 DNS 缓存。

### Ingress：七层入口

Service 提供 TCP/UDP/SCTP 等传输层服务抽象，**Ingress 提供 HTTP/HTTPS 路由规则**，必须配合具体 Ingress Controller 才生效。Gateway API 通过 GatewayClass、Gateway 和不同 Route 资源区分基础设施与应用职责；各 Route 类型的成熟度和控制器支持范围并不相同，不能把“Gateway API 核心资源 GA”理解成所有协议、功能都可用。

### NetworkPolicy：网络隔离

默认没有网络策略隔离时，Pod 间通常可以互通。`NetworkPolicy` 的方向并集规则、默认拒绝出站与 DNS 53 放行及 CNI 执行前提，详见下篇 [安全与网络隔离](./kubernetes-operations#_4-3-networkpolicy-东西向网络隔离)。

## 2.5 存储（Volume / PV / PVC）

### 为什么要 PV/PVC 分离？（设计内核）

容器的文件系统是临时的，重建即丢。K8s 存储体系用**三层抽象**解耦"用存储的人"和"提供存储的人"：

| 对象 | 角色 | 类比 |
|------|------|------|
| **PV（PersistentVolume）** | 集群里一块**实际存储**（云盘、NFS…），由管理员/StorageClass 提供 | "仓库里的货" |
| **PVC（PersistentVolumeClaim）** | 用户对存储的**申请**（要 10Gi、ReadWriteOnce） | "领货单" |
| **StorageClass** | **动态制备**模板，PVC 来了自动创建对应 PV | "自动发货规则" |

> **设计意义**：应用只声明"我要一块 10Gi 的读写盘"（PVC），不关心底层是 AWS EBS 还是 Ceph——PV/StorageClass 屏蔽了存储实现，实现**关注点分离 + 可移植**。StatefulSet 的 `volumeClaimTemplates` 就是给每个 Pod 自动生成独立 PVC，保证 `app-0` 重建后仍绑原来的数据盘。

**访问模式**：`ReadWriteOnce`（单节点读写，块存储如云盘）、`ReadOnlyMany`（多节点只读）、`ReadWriteMany`（多节点读写，需 NFS/CephFS）。

### 从 PVC 到挂载：调度和存储为什么会互相等待？

```text
PVC 申请容量与 StorageClass
  -> 动态制备/绑定 PV
  -> 为 Pod 选择满足卷拓扑的节点
  -> CSI 控制器 attach（如果驱动需要）
  -> 节点侧 stage/publish，容器获得挂载点
```

`volumeBindingMode: WaitForFirstConsumer` 会把制备/绑定延后到有 Pod 需要该卷、调度器能综合节点约束时，避免先把云盘建在可用区 A，Pod 却只能去 B。因此 PVC Pending 不一定是故障，要看是否仍在等待使用者，以及 StorageClass、CSI 和节点拓扑事件。

| 容易混淆的保证 | 实际边界 |
|----------------|----------|
| RWO 等于只能一个 Pod 写 | RWO 是单节点访问约束，同节点多个 Pod 可能共享；支持该能力的 CSI 卷可用 `ReadWriteOncePod` 限制为一个 Pod |
| StatefulSet 等于数据库高可用 | 它管理身份和 Pod/PVC，不实现数据库选主、复制一致性和数据修复 |
| 删除 Pod 等于删除数据 | PVC 通常独立保留；还要检查 StatefulSet PVC 保留策略、PV `reclaimPolicy` 和驱动行为 |
| `Retain` 等于备份 | 保留原卷不防误写、误删、勒索和可用区级故障；仍需独立备份及恢复演练 |
| 强删失联 Pod 能马上恢复单写 | API 对象消失不证明旧进程已停；有状态服务需要 fencing，避免旧实例继续写共享资源 |

**恢复时间要分段测量**：节点故障检测 + Pod 重建 + 卷 detach/attach + 数据库恢复/追日志 + readiness。仅看到新 Pod Running，不能宣称业务已经恢复。

## 2.6 调度机制

```
新 Pod → Scheduler 两阶段:
  Filter（过滤/预选）→ 找"能放"的节点（资源够/端口不冲突/nodeSelector 匹配/污点容忍）
  Score（打分/优选） → 给可行节点打分（亲和性/资源均衡/镜像本地化）
  Bind → 选最高分节点，写回 Pod.spec.nodeName
```

**四种调度控制**：

| 机制 | 谁主动 | 一句话 |
|------|-------|-----------|
| **nodeSelector** | Pod 选节点 | "只去打了 X 标签的节点" |
| **Node Affinity** | Pod 选节点 | "尽量去 SSD 节点，没有也凑合"（软/硬约束） |
| **Pod Affinity/AntiAffinity** | Pod 选 Pod | "和 Redis 同节点 / 副本分散到不同节点" |
| **Taints + Tolerations** | 节点选 Pod | "我有污点，只有能容忍的 Pod 才能来" |

> 硬约束 `requiredDuringScheduling` 不满足会 Pending；软约束 `preferredDuringScheduling` 只是带权偏好。容忍污点表示“可以来”，不保证被调度到该节点。生产可结合反亲和与 `topologySpreadConstraints` 分散节点/可用区；硬性“一节点一个副本”也可能让滚动发布的额外副本无处可放。

**跨故障域拓扑分散（`topologySpreadConstraints`）**：

```yaml
spec:
  template:
    spec:
      topologySpreadConstraints:
      - maxSkew: 1
        topologyKey: topology.kubernetes.io/zone
        whenUnsatisfiable: DoNotSchedule
        labelSelector:
          matchLabels:
            app: my-app
```

它依赖节点的可用区标签与可调度容量，不会凭空产生三个可用区；只剩部分故障域时，硬约束可能阻止恢复副本，需提前权衡“严格分散”与“降级集中部署”（配套 PDB 与维护容量协同见下篇 [中断预算（PDB）](./kubernetes-operations#_2-4-中断预算-pdb-与发布容量协同)）。

> 资源 `requests`/`limits`、QoS、OOM、CFS 节流、自动伸缩（HPA/VPA/CA/KEDA）、优雅终止与安全（RBAC/PSS）详见下篇 [Kubernetes 弹性治理、发布与排障](./kubernetes-operations)。

## 2.7 扩展：Operator 模式

### CRD + Controller = Operator（设计内核）

K8s 允许用 **CRD（自定义资源定义）** 定义自己的资源类型，再写一个 **Controller** 跑 reconcile loop 管理它——两者结合就是 Operator，把"运维专家的知识"编码进控制器。

```
apiVersion: mysql.example.com/v1
kind: MySQLCluster            # ← 你自定义的资源类型（CRD）
spec:
  replicas: 3                 # 主 + 2 从
  backup: { schedule: "0 2 * * *" }
→ Operator Controller 自动: 建 StatefulSet + 配主从 + 定时备份 + 主挂 failover + 滚动升级
```

**Operator vs Helm**：Helm 只做模板渲染 + 一次性部署；Operator 还管 **Day 2 运维**（备份/故障恢复/扩容/升级）。Prometheus、TiDB、Kafka（Strimzi）在 K8s 上的事实标准都是 Operator。

---

# 三、基础部署示例

## 场景 1：无状态应用部署

Deployment 管 3 副本 + ClusterIP Service + 资源限制 + 健康探针。以下使用占位镜像；应用需提供对应健康端点。Spring Boot 应启用 Actuator 的 probes 分组，并确认端口与安全规则允许 kubelet 访问：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: my-app
spec:
  replicas: 3
  selector:
    matchLabels: { app: my-app }
  template:
    metadata:
      labels: { app: my-app }
    spec:
      containers:
      - name: my-app
        image: my-app:1.0.0
        ports:
        - containerPort: 8080
        resources:
          requests: { cpu: "100m", memory: "128Mi" }
          limits:   { cpu: "500m", memory: "512Mi" }
        startupProbe:
          httpGet: { path: /actuator/health/liveness, port: 8080 }
          periodSeconds: 5
          timeoutSeconds: 2
          failureThreshold: 30
        livenessProbe:
          httpGet: { path: /actuator/health/liveness, port: 8080 }
          periodSeconds: 10
          timeoutSeconds: 2
          failureThreshold: 3
        readinessProbe:
          httpGet: { path: /actuator/health/readiness, port: 8080 }
          periodSeconds: 5
          timeoutSeconds: 2
          failureThreshold: 2
---
apiVersion: v1
kind: Service
metadata:
  name: my-app-svc
spec:
  selector: { app: my-app }
  ports:
  - { port: 80, targetPort: 8080 }
  type: ClusterIP
```

::: tip 💡 requests vs limits 的设计意义

> 上例是 Burstable，数值仅示意，不代表 Java 服务的生产推荐规格。startupProbe 约提供 `30 × 5 = 150` 秒的启动探测预算；readiness 成功还应意味着初始化和必要预热已完成。资源参数要由压测、启动峰值与故障冗余要求确定。

:::

## 场景 2：配置管理

```yaml
apiVersion: v1
kind: ConfigMap
metadata: { name: app-config }
data:
  APP_ENV: "production"
  application.yaml: |
    server: { port: 8080 }
---
apiVersion: v1
kind: Secret
metadata: { name: app-secret }
type: Opaque
data:
  DB_PASSWORD: cGFzc3dvcmQxMjM=   # base64（非加密！）
---
# Deployment 片段：两种注入方式
spec:
  containers:
  - name: my-app
    image: my-app:1.0.0
    env:                              # 方式一：环境变量
    - name: APP_ENV
      valueFrom: { configMapKeyRef: { name: app-config, key: APP_ENV } }
    - name: DB_PASSWORD
      valueFrom: { secretKeyRef: { name: app-secret, key: DB_PASSWORD } }
    volumeMounts:                     # 方式二：文件挂载
    - { name: config-volume, mountPath: /app/config }
  volumes:
  - name: config-volume
    configMap:
      name: app-config
      items:
      - { key: application.yaml, path: application.yaml }
```

---

# 四、面试常见问题（架构与调度篇）

**Q1：K8s 的声明式 API 和控制循环是什么？为什么这样设计？**

声明式 API 指用户只描述**期望状态**（如 `replicas: 3`），而非一步步操作。K8s 通过**控制循环**不断做三件事：观察实际 → 对比期望 → 消除差异，把实际状态持续收敛到期望。好处：① 幂等（反复 apply 结果一致）；② 自愈（Pod 挂了控制器发现“实际≠期望”自动重建）；③ 可版本化（YAML 进 Git = GitOps）。滚动更新、HPA、Operator 本质都是控制循环。

**Q2：K8s 核心组件有哪些？一次 `kubectl apply` 后发生了什么？**

控制平面：API Server、Scheduler、Controller Manager、etcd。数据平面：kubelet、Service 网络实现、容器运行时。apply 后通过 API 资源依次驱动 Deployment、ReplicaSet、调度与 kubelet 的调谐；kubelet 通过 CRI 启动容器并上报状态。控制器监听 API Server，不直接监听 etcd；Running 与 Ready/Available 要分别判断。

**Q3：为什么 Pod 是最小调度单位而不是容器？**

Pod 是一组“必须部署在一起、共享资源”的容器的原子单元。同 Pod 容器共享网络命名空间（同 IP、localhost 互访）和存储卷，作为整体调度伸缩重建。既保持“一容器一进程”单一职责，又支持主容器 + Sidecar 这类紧耦合、需生死与共的场景。

**Q4：Deployment 和 StatefulSet 的区别？为什么中间要夹 ReplicaSet？**

Deployment 管可替换的无状态副本；StatefulSet 提供稳定身份、卷关联及可配置的顺序语义，不替代数据库复制与选主。ReplicaSet 维持副本数，Deployment 协调不同版本；回滚恢复旧模板，仍需要创建并就绪相应 Pod，不保证秒级，也不自动回滚数据库。

**Q5：Service 有哪几种类型？为什么 ClusterIP ping 不通？**

`spec.type` 有 ClusterIP、NodePort、LoadBalancer、ExternalName；Headless 通过 `clusterIP: None` 配置。虚拟 IP 的实现随数据平面而异，Service 只定义配置的传输层协议和端口，所以应检查 TCP/UDP 等实际服务，而不是通过 ICMP 判断健康。

**Q6：liveness 和 readiness 探针的区别？启动慢的应用怎么配？**

liveness 检测是否还活着，失败重启容器（检测死锁）；readiness 检测是否能接流量，失败从 EndpointSlice 摘除但不重启（启动预热/依赖检查）。切忌两者用同一个查外部依赖的端点，否则依赖抖动引发重启雪崩。启动慢的应用用 `startupProbe` 保护启动阶段（大 `failureThreshold × periodSeconds`），通过前 liveness/readiness 都不生效。

**Q7：K8s 网络模型？CNI 是什么？大集群 kube-proxy 怎么选？**

Kubernetes 定义 Pod 网络模型，运行时通常通过 CNI 配置网络。选型要分开讨论 Pod 连通、NetworkPolicy 和 Service 转发：iptables、nftables、IPVS 属于 kube-proxy 的实现选项，Cilium 等可以用 eBPF 替代 Service 代理。依据内核兼容性、规则同步、连接规模和运维能力压测，不用固定服务数量或未经测量的性能排名做决定。

**Q8：什么是 Operator？和 Helm 的区别？**

Operator = CRD（自定义资源）+ Controller（reconcile loop），把运维专家知识编码进控制器，让用户声明式描述有状态服务（如“3 节点带备份的 MySQL”），自动建 StatefulSet、配主从、备份、failover。与 Helm 区别：Helm 只做模板渲染和一次性部署，Operator 还管 Day 2 运维（备份/恢复/扩容/升级）。Prometheus、TiDB、Kafka 都用 Operator。

---

> **继续阅读**：下一篇进入生产弹性治理、发布与排障实战——[Kubernetes 弹性治理、发布与排障](./kubernetes-operations)（覆盖 QoS/OOM/CFS 节流、HPA/VPA/KEDA/PDB、滚动/金丝雀/蓝绿与优雅终止竞态、RBAC/PSS/NetworkPolicy、Pod 故障 5 大模式与 P99 排查命令集）。
