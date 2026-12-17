---
title: Kubernetes 弹性治理、发布与排障
---

# Kubernetes 弹性治理、发布与排障

<span class="dig-tag dig-tag--category">工程实践</span> <span class="dig-tag dig-tag--advanced">进阶</span> <span class="dig-tag dig-tag--hot">高频</span>

> **系列导航**：本页为 Kubernetes 下篇，聚焦资源治理（QoS/OOM/CFS 节流）、自动伸缩（HPA/VPA/CA/KEDA）与 PDB、滚动/金丝雀/蓝绿发布与优雅终止、RBAC/PSS/NetworkPolicy 安全隔离，以及生产 Pod/Node 排障手册。核心架构、控制循环、工作负载、调度、CNI 网络与存储请先阅读上篇 [Kubernetes 核心架构与调度](./kubernetes)。

::: tip 💡 核心要点
生产集群的线上事故大多发生在**资源边界、异步摘流与安全隔离**三处：没有压测过的 `requests`/`limits` 会诱发 CFS 节流或 OOMKilled；不理解 `EndpointSlice` 异步传播与 `preStop` 宽限期预算会在发布时产生 502；排障必须遵循“先留现场、再分层查事件与日志”的证据链。
:::

## 优雅终止与 Pod 排障流程总览

```mermaid
flowchart TD
    subgraph G["Pod 优雅终止与摘流竞态"]
        DEL["触发删除 Pod / 滚动更新"] --> TERM["API 标记 DeletionTimestamp<br/>启动 terminationGracePeriodSeconds 计时"]
        TERM --> EP["异步摘流: EndpointSlice 标记 terminating<br/>通知 kube-proxy / Ingress / 云 LB"]
        TERM --> PRE["同步执行 preStop Hook<br/>等待摘流传播并停止接收新连接"]
        PRE --> SIG["向 PID 1 发送 SIGTERM<br/>应用排空在途请求并清理资源"]
        SIG --> CHECK{"宽限期内是否退出?"}
        CHECK -->|"是"| OK["优雅退出（Exit 0）"]
        CHECK -->|"否"| KILL["到期发送 SIGKILL（Exit 137）"]
    end
    subgraph T["Pod 异常快速分流"]
        ST["kubectl get pod 异常"] --> P1{"状态类型"}
        P1 -->|"Pending / ImagePullBackOff"| D1["describe pod 看 Events<br/>查资源 / 污点 / PVC / 镜像"]
        P1 -->|"CrashLoopBackOff / OOMKilled"| D2["logs --previous + Last State<br/>区分 Exit 137 OOM 与探针强杀"]
        P1 -->|"Running 但不通"| D3["查 EndpointSlice / Selector<br/>端口 / CoreDNS / NetworkPolicy"]
    end
```

---

# 一、资源治理、QoS、OOM 与 CFS 节流

## 1.1 requests、limits、QoS 与驱逐：四层机制不能混为一谈

| 机制 | 作用时间 | 具体影响 |
|------|----------|----------|
| `requests` | 调度与资源竞争 | 按 Node Allocatable 和已请求资源判断能否放入，不是看 `kubectl top` 此刻是否空闲 |
| CPU `limit` | 容器运行时 | 常见 Linux 实现通过 CFS CPU 配额节流；可能分钟平均 CPU 不高但短时耗尽配额，导致 P99 上升 |
| memory `limit` | 容器运行时 | 触及 cgroup 内存约束会触发 OOMKiller 终止进程；不会像 CPU 一样限速等待 |
| QoS 与节点压力驱逐 | 节点资源不足时 | 与是否超出 `request`、Pod Priority、资源用量有关，不能只按 QoS 名称断言固定驱逐顺序 |

按常见容器级资源配置：
- **Guaranteed**：Pod 中所有相关容器的 CPU、内存 `request` 和 `limit` 都设置且分别相等。注意：**Guaranteed 也不能防止容器超过自己的内存 limit 被 OOMKilled**。
- **Burstable**：不满足 Guaranteed，但至少有一个容器设置了 CPU 或内存的 `request` 或 `limit`。
- **BestEffort**：完全没有设置任何 CPU/内存 `request` 和 `limit`（节点内存紧张时最容易先被驱逐）。

## 1.2 Java 容器内存分解与 CPU limit 取舍

- **Java 服务内存**：容器内存 `limit` 为 `1Gi` 时，不应直接给 `-Xmx1g`。进程 RSS 除堆外还包括 Metaspace、线程栈、Direct Memory、JIT CodeCache 和 native 分配；`emptyDir.medium: Memory` 的 tmpfs 也会占用容器内存预算。应先分解内存再设堆上限（JDK 10+ 常用 `-XX:+UseContainerSupport -XX:MaxRAMPercentage=75` 作起点），并结合 working set、RSS、GC 与 OOM 事件压测验证。
- **CPU `limit` 是否必须设置？** 多租户共享集群通常要求严格配额以防邻居干扰；对延迟极度敏感、隔离条件良好的业务，也可保留合理 `request` 而放宽或取消过紧的 CPU `limit`，避免突发毛刺被 CFS 周期性节流。应依据平台隔离策略与 `nr_throttled` 节流指标做决策，而不是把“所有资源一律设相同 request/limit”当作万能模板。

---

# 二、自动伸缩与可用性预算

## 2.1 HPA / VPA / CA / KEDA 对比

| 伸缩器 | 调整对象 | 方向 | 适用场景 |
|--------|----------|------|----------|
| **HPA**（HorizontalPodAutoscaler） | Pod **数量** | 水平加减副本 | 无状态应用应对流量波动（CPU/内存/自定义指标） |
| **VPA**（VerticalPodAutoscaler） | 单 Pod 的 `requests`/`limits` | 垂直调规格 | 难以水平扩展的有状态应用、资源规格持续校准 |
| **CA**（Cluster Autoscaler / Karpenter） | **节点数量** | 加减 Node | Pod 因资源不足 Pending 时扩节点，空闲时缩容 |
| **KEDA** | 事件驱动的 Pod **数量** | 水平扩缩（**支持缩到 0**） | 基于 Kafka/SQS/RabbitMQ 队列积压、Cron 或外部事件源驱动的异步 Worker |

> **典型组合**：HPA/KEDA 扩 Pod → 节点容量不足 Pod Pending → CA 扩节点 → Pod 被调度。CPU/内存资源指标通常由 Metrics Server 提供；自定义/外部指标需要对应 adapter。以资源利用率为目标时必须设置对应的 `requests`；**HPA 与 VPA 不宜未经协调同时修改同一资源的利用率与 `request`**。

## 2.2 HPA 如何从指标算出副本数？

忽略缺失指标、容差和稳定窗口时，基本关系是：

$$
N_{desired} = \left\lceil N_{current} \times \frac{M_{current}}{M_{target}} \right\rceil
$$

例如 4 个 Pod，每个 CPU `request` 为 `500m`，平均用量为 `400m`，利用率是 `80%`；目标 `50%`，建议副本数为 `ceil(4 × 80 / 50) = 7`。注意分母是 **`request` 而不是 `limit`**。若错误地把 `request` 降到 `250m`，同样负载会显示 `160%`，扩容行为随之剧烈变化。

实际控制器还要处理：
- **多个指标**：分别计算，取较大的副本建议；指标获取失败时保守处理，不能把缺失值直接当零缩容。
- **启动阶段**：未就绪 Pod、缺失采样和启动 CPU 峰值需单独处理，避免把预热误判成稳定负载。
- **稳定窗口与速率**：缩容窗口保留近期较高建议，伸缩策略限制单位时间变化量，减少抖动。
- **扩容滞后**：采样、控制循环、节点创建、镜像拉取和应用预热都耗时；秒级突发需要预留容量、定时预扩容和入口限流。
- **错误的扩容信号**：数据库锁等待导致 P99 上升时，增加应用副本反而制造更多 DB 连接；应结合并发、队列年龄和依赖饱和度判断。

> **GitOps 协同**：HPA 接管副本数后，GitOps（如 Argo CD）不应持续把 `spec.replicas` 强行改回固定值；迁移字段所有权时按所用 apply 方式处理，避免直接删字段触发意外缩容。

## 2.3 HPA 实战配置

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata: { name: my-app-hpa }
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: my-app }
  minReplicas: 3
  maxReplicas: 10
  metrics:
  - type: Resource
    resource:
      name: cpu
      target: { type: Utilization, averageUtilization: 50 }
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 300
      policies:
      - type: Percent
        value: 20
        periodSeconds: 60
    scaleUp:
      stabilizationWindowSeconds: 0
      policies:
      - type: Pods
        value: 2
        periodSeconds: 30
```

> 依赖 Metrics Server，且 Pod 必须配置 `requests`。

## 2.4 中断预算（PDB）与发布容量协同

跨可用区放置需在 Pod 模板配置 `topologySpreadConstraints`（见上篇 [调度机制](./kubernetes#_2-6-调度机制)），配合 `PodDisruptionBudget` 保护计划内维护（节点 drain、升级）：

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: my-app-pdb
spec:
  minAvailable: 2
  selector:
    matchLabels:
      app: my-app
```

对于 3 个 Ready 副本，上述 PDB 允许经 Eviction API 一次驱逐 1 个；如果已有 1 个不可用，再次 `kubectl drain` 会被阻塞。

- **PDB 边界**：**PDB 不防节点宕机（非自愿中断），不限制 Deployment 自身的滚动更新，也不拦截直接 `kubectl delete pod`**。故障会消耗预算，但不能被预算“阻止”。
- **容量相容性检查**：发布前核对节点剩余容量、PDB、拓扑约束、ResourceQuota 和 HPA `minReplicas` 是否相容。若 `minAvailable` 等于当前全部副本数，节点维护会长期卡住；正确做法是先恢复健康或补齐冗余副本，再按变更流程调整，切忌习惯性删掉 PDB 绕过保护。

---

# 三、发布策略与优雅终止

## 3.1 滚动更新与回滚（RollingUpdate）

```yaml
spec:
  replicas: 3
  revisionHistoryLimit: 10
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1          # 最多额外起 1 个新 Pod
      maxUnavailable: 0
  minReadySeconds: 10
  progressDeadlineSeconds: 600
  template:
    spec:
      containers:
      - { name: my-app, image: my-app:2.0.0 }   # 修改模板触发滚动更新
```

```bash
kubectl rollout status deployment/my-app                 # 查看发布进度
kubectl rollout history deployment/my-app                # 查看历史版本
kubectl rollout undo deployment/my-app                   # 回滚上一版
kubectl rollout undo deployment/my-app --to-revision=2   # 回滚指定版本
```

::: tip 💡 maxSurge / maxUnavailable 与数据库兼容取舍
- `maxUnavailable: 0` + `maxSurge: 1` 优先保留旧副本，但需要集群具备额外调度容量，且**本身不等于请求零失败**（还取决于就绪探针与优雅摘流）。
- `minReadySeconds` 要求新副本持续 Ready 一段时间才计为 Available；`progressDeadlineSeconds` 超时只标记进度停滞，**不会自动回滚**。
- 百分比配置下 `maxSurge` 向上取整、`maxUnavailable` 向下取整；正在 Terminating 的 Pod 仍可能占用节点资源。
- `Recreate` 会先停全部旧副本再启新副本，有明确停机窗口。涉及数据库 Schema 变更时优先采用 **expand-contract**（先加兼容字段 → 双写/兼容读 → 回填核对 → 再删旧字段），保留应用随时回滚的能力。
:::

## 3.2 滚动、金丝雀（Canary）与蓝绿（Blue-Green）对比

| 策略 | 核心机制 | 优点 | 代价与适用 |
|------|---------|------|-----------|
| **RollingUpdate** | K8s 原生逐步用新副本替换旧副本 | 零额外控制器、资源开销小 | 新旧版本共存期间需协议/Schema 兼容；按副本粒度控流较粗 |
| **Canary（金丝雀）** | 先导入少量真实流量（如 1%/5%）到新版本，按错误率/P99 渐进放量 | 爆炸半径最小，可按 Header/权重精细控流 | 需配合 Ingress/Gateway API、Service Mesh 或 Argo Rollouts |
| **Blue-Green（蓝绿）** | 并行拉起整套新版本（绿），验证通过后瞬间切换 Service/入口流量 | 切换与回滚极快，无新旧混跑 | 瞬时需 **2× 计算资源**；有状态/长连接仍需处理排空 |

## 3.3 Pod 优雅终止（preStop + 异步摘流竞态）

```text
kubectl delete pod / 滚动更新缩容 →
1. API 标记删除；kubelet 观察后启动本地终止流程与宽限期计时
2. 并发: EndpointSlice 标记 terminating/非就绪  +  执行 preStop Hook
3. preStop 执行完 → 向容器 PID 1 发送 SIGTERM
4. 在宽限期剩余时间内完成在途请求、排空连接并退出
5. 到期仍未退出 → 发送 SIGKILL 强杀
```

```yaml
spec:
  terminationGracePeriodSeconds: 60
  containers:
  - name: my-app
    image: my-app:1.0.0
    lifecycle:
      preStop:
        exec:
          command: ["sh", "-c", "sleep 5"]
```

::: warning ⚠️ 优雅终止两大坑
1. **发布 502（摘流竞态）**：EndpointSlice 变更传播到各节点 kube-proxy / Ingress Controller / 云 LB 是**异步**的，且已有 HTTP keep-alive / gRPC 长连接可能继续发请求。`preStop` 短暂等待只能缓解传播竞态，`sleep 5` 不是万能值，且镜像必须包含对应命令（distroless 可改用应用内置 `httpGet` preStop 端点）。需要实测摘流延迟，并配合应用停止接收新请求、排空在途请求与客户端安全重试。
2. **PID 1 信号吞噬**：用 `sh -c "java ..."` 启动时 shell 是 PID 1，不转发 SIGTERM 给 Java → 优雅终止完全失效，宽限期到期直接被 SIGKILL 硬杀。解决：Dockerfile 用 exec 形式或 `exec java ...`，或引入 `tini`。
:::

> **宽限期预算**：`terminationGracePeriodSeconds` **包含 `preStop` 执行耗时**，不是在 `preStop` 结束后才重新计时。总预算应覆盖：`摘流等待 + 最长允许在途请求 + 清理耗时 + 余量`；WebSocket / gRPC 长流还需客户端重连与最大连接寿命策略。

## 3.4 一次发布的验收与回退清单

| 阶段 | 必须确认 | 失败时动作 |
|------|----------|------------|
| **发布前** | 镜像可拉取、配置版本、Schema 兼容、surge 容量、回退版本 | 暂停发布，补齐前置条件 |
| **发布中** | 新副本 Ready/Available、5xx、P99、依赖错误、CPU 节流 | 停止放量；区分应用故障、容量不足与基础设施故障 |
| **发布后** | 业务成功率、队列年龄、旧版本连接排空、资源回落 | 在回退兼容窗口内恢复旧模板或执行预定修复 |
| **故障演练** | 单 Pod/单节点故障、依赖超时、镜像仓库不可用 | 实测恢复时间与错误预算消耗，不只看副本数 |

---

# 四、安全与网络隔离

## 4.1 RBAC：谁能操作什么

| 对象 | 作用 | 作用域 |
|------|------|--------|
| **Role / ClusterRole** | 定义权限（对哪些资源允许哪些 verbs） | Namespace / 全集群 |
| **RoleBinding / ClusterRoleBinding** | 把权限绑定给用户、组或 ServiceAccount | Namespace / 全集群 |

- 遵循最小权限原则：应用 ServiceAccount 只授予必需资源与动作，杜绝滥用 `cluster-admin`。
- 无需访问 Kubernetes API 的普通业务 Pod，应设置 `automountServiceAccountToken: false`，减少凭据暴露面。

## 4.2 Pod 安全标准（PSS）与 SecurityContext

### Pod 安全标准（PSS）—— PSP 的继任者

**PodSecurityPolicy（PSP）已于 Kubernetes 1.25 完全移除**（因授权复杂、默认放行、难以灰度），由 **Pod Security Standards（PSS）+ 内置 Pod Security Admission** 取代，分为三个级别：

| Profile | 限制 | 适用 |
|---------|------|------|
| **privileged** | 完全不限制 | 系统组件（kube-proxy、CNI、存储驱动） |
| **baseline** | 防已知提权（禁止 `hostNetwork` / `hostPID` / `privileged`） | 应用默认底线 |
| **restricted** | 严格隔离（强制 `runAsNonRoot`、drop 全部 capabilities、启用 seccomp） | 生产业务应用 |

用法：给 Namespace 打标签 `pod-security.kubernetes.io/enforce: restricted`（可先用 `audit` / `warn` 灰度验证）。更复杂的自定义准入策略（如禁止 `:latest` 镜像、强制配置 `limits`、校验镜像签名）使用 **OPA Gatekeeper / Kyverno**。

**生产最小 `securityContext` 基线**：

```yaml
securityContext:
  runAsNonRoot: true
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: ["ALL"]
  seccompProfile:
    type: RuntimeDefault
```

## 4.3 NetworkPolicy：东西向网络隔离

默认未配置 NetworkPolicy 时，同集群内 Pod 间通常互通。配置 NetworkPolicy 时必须牢记四条规则：

1. **按方向独立生效**：隔离按 `Ingress` / `Egress` 分别生效；Pod 被某方向的策略选中后，该方向变为“默认拒绝，仅放行命中规则的流量”。
2. **规则取并集**：同一方向多条 NetworkPolicy 之间是白名单**并集**，不存在“后写规则覆盖前规则”。
3. **双向同时放行**：一次连接必须同时满足源 Pod 的 `Egress` 规则和目标 Pod 的 `Ingress` 规则。
4. **出站放行 DNS 与 CNI 前提**：默认拒绝出站后，务必显式放行 **CoreDNS（UDP/TCP 53）** 以及数据库/外部依赖；创建 NetworkPolicy 对象成功**不代表底层 CNI 已支持并实际执行策略**（如单独 Flannel 通常不执行，需 Calico / Cilium 等支持策略的数据平面）。

---

# 五、生产常见陷阱与排障手册

## 5.1 常见陷阱速查

| 陷阱 | 现象 | 正确做法 |
|------|------|----------|
| 资源预算未经压测 | 调度超卖、CPU 节流或 OOMKilled | 压测确定 `requests` 与内存 `limit`；CPU `limit` 按隔离与延迟指标取舍 |
| `liveness`/`readiness` 同配且查外部依赖 | DB 抖动导致所有副本被 liveness 反复重启雪崩 | liveness 只探进程自身；readiness 判断服务能力；启动慢配 `startupProbe` |
| 以为 Secret 是加密的 | 仅 Base64，有读权限即可还原明文 | 开 etcd 静态加密 / External Secrets + Vault / 严控 RBAC |
| 业务进程不是 PID 1 | SIGTERM 不被转发，优雅终止失效，到期硬杀 | `exec` 启动主进程或引入 `tini` |
| 环境变量注入 ConfigMap 后热改 | Pod 内环境变量不变 | 环境变量需滚动重建 Pod；热更新用文件挂载（避免 `subPath`）或版本化配置名 |
| 混淆工作节点数与 etcd 成员数 | 误以为所有 K8s 节点都必须奇数 | etcd 常用 3/5 个投票成员（4 成员与 3 成员同样仅容忍 1 故障），工作节点不受此限制 |
| JVM 未识别容器内存 | 早期 JDK 看宿主机内存 → OOMKilled | `-XX:+UseContainerSupport -XX:MaxRAMPercentage=75`（JDK 10+）并核算非堆内存 |
| 不测量就更换网络数据平面 | 规则同步、conntrack 与带宽瓶颈混淆 | 先抓指标定位瓶颈，再评估 nftables / eBPF 的内核与运维成本 |
| 有状态应用误用 Deployment | 重建后 IP 变化、身份丢失、共享卷损坏 | 改用 StatefulSet 或专用 Operator |

## Pod 故障 5 大模式速查

| 状态 | 本质 | 首要排查命令 |
|------|------|-------------|
| **Pending** | 调度失败（资源不足 / 亲和性 / 污点 / PVC 未绑定） | `kubectl describe pod` 看 Events |
| **ImagePullBackOff** | 镜像拉不下来（名错 / 私有仓库凭据 / 网络不通） | `kubectl describe pod` 看 Events |
| **CrashLoopBackOff** | 容器启动即退被反复重启 | `kubectl logs --previous` 看崩溃堆栈 |
| **OOMKilled** | 容器触及内存 limit 或节点内存压力触发终止 | `kubectl describe pod` 看 Last State，结合节点事件与 `dmesg` |
| **Running 但不通** | 后端未就绪 / selector 或端口不匹配 / 网络策略拦截 | `kubectl get endpointslices -l kubernetes.io/service-name=my-app-svc` |

::: tip 💡 排查口诀与退出码语义
**先保留现场，再改配置**：看状态 → `describe` 事件 → `logs --previous` → 必要时临时调试。
- **Exit 137**（`128 + SIGKILL(9)`）：只代表被强杀，**不一定等于 OOM**——也可能是 `livenessProbe`/`startupProbe` 失败、优雅终止超时或外部强杀，必须核对 `lastState.terminated.reason` 与节点日志。
- **Exit 143**（`128 + SIGTERM(15)`）：表示进程因 SIGTERM 退出，不等于优雅终止超时。
:::

### 实战排障：应用 CPU 不高，为什么 P99 突然升高？

1. **先分层定位耗时**：用请求 Trace 拆解入口等待、应用计算、DB/Redis 调用与响应写回。
2. **检查 CFS CPU 节流**：查看容器 `cpu_cfs_throttled` 指标与 `request`/`limit`——分钟级平均 CPU 很低，不排除 100ms 周期内短时打满配额被节流；切勿误判空闲而缩容。
3. **核对资源与网络侧瓶颈**：排查连接池等待、GC 暂停、节点 Memory/Disk Pressure、CoreDNS 延迟与 conntrack 表满。
4. **按维度分组收敛**：仅新版本异常优先暂停发布；同节点多个服务异常优先查节点/内核；所有副本访问同一依赖变慢则查下游。
5. **单变量金丝雀验证**：在单个金丝雀副本调整一个参数，确认 P99 与错误率改善后再推广。

**只读排查起点命令集**（将 namespace 与 Pod 名替换为实际值；导出日志前注意脱敏）：

```bash
kubectl -n app get pods -l app=my-app -o wide
kubectl -n app describe pod my-app-pod
kubectl -n app logs my-app-pod -c my-app --previous --tail=100
kubectl -n app get events --sort-by=.metadata.creationTimestamp
kubectl -n app get endpointslices -l kubernetes.io/service-name=my-app-svc -o yaml
kubectl -n app describe hpa my-app-hpa
kubectl -n app get pdb
kubectl -n app top pod --containers
```

> `kubectl top` 依赖 Metrics Server，不提供历史时序；无上一轮退出容器时 `logs --previous` 不适用；`CrashLoopBackOff` / `Terminating` 是状态展示，不是独立的 Pod `phase`。

---

# 六、运维与排障高频面试题

**Q1：`kubectl delete pod` 或滚动发布时，如何尽量避免 502 实现零停机？**

不能仅靠滚动更新参数或单个 `sleep 5` 保证零失败。需要完整链路配合：① 足够冗余副本与 `readinessProbe` 保证新副本就绪后再切流；② `preStop` 留出实测的 EndpointSlice / 代理 / LB 异步摘流窗口；③ 主进程作为 PID 1（`exec` 或 `tini`）正确接收 SIGTERM，停止接新请求并排空在途请求；④ `terminationGracePeriodSeconds` 覆盖 `preStop + 最长在途请求 + 清理余量`；⑤ 长连接（HTTP/2、gRPC、WebSocket）配合客户端安全重试与最大连接寿命；⑥ 维护驱逐配合 PDB 限制同时不可用副本数。

**Q2：线上 Pod 起不来或反复重启，排查顺序是什么？**

先用 `kubectl describe pod` 的 Events 区分阶段：Pending 查调度资源/亲和/污点/PVC；ImagePullBackOff 查镜像与 PullSecret；CrashLoopBackOff 用 `logs --previous` 看堆栈，结合 `lastState.terminated.reason`、探针配置和节点压力定位（Exit 137 仅提示 SIGKILL，不可直接断定 OOM）。Running 但不可达则查 EndpointSlice 的 `ready`/`serving`/`terminating` 条件、selector、端口、NetworkPolicy，再沿 Pod IP → Service IP → CoreDNS 分层测试。

**Q3：为什么设置了 HPA 后，突发流量来了还是来不及扩容，甚至越扩越慢？**

① 指标采集周期、HPA 控制循环、节点扩容（CA）、镜像拉取与应用预热存在叠加滞后，秒级尖峰需靠预留基线容量、定时预扩容与限流吸收；② 若分母 `requests` 设置不合理，会导致利用率失真；③ 若瓶颈在下游数据库锁等待，盲目扩应用副本只会打满数据库连接池，应先识别真实瓶颈指标。

---

## 看到什么就先想到这类（全量速查）

| 关键词 / 场景 | 优先想到 |
|--------------|---------|
| 容器编排 / 声明式 / 自愈 | Kubernetes + 控制循环（Reconcile Loop） |
| 唯一事实来源 / 集群状态 | etcd（Raft 强一致，快照不含 PVC 业务数据） |
| 无状态多副本 / 滚动更新 | Deployment（→ ReplicaSet → Pod） |
| 有状态 / 数据库 / 固定身份 | StatefulSet + Headless Service + 专用 Operator |
| 每节点一个（日志/监控/CNI） | DaemonSet |
| 一次性 / 定时批处理 | Job / CronJob |
| 服务发现 / 负载均衡 | Service + EndpointSlice + CoreDNS |
| 七层路由 / TLS | Ingress（+ Controller）/ Gateway API |
| 配置 / 密钥 | ConfigMap / Secret（+ etcd 加密 / Vault） |
| 持久化存储 | PV / PVC / StorageClass（`WaitForFirstConsumer`） |
| 自动伸缩 | HPA（Pod）/ VPA（规格）/ CA（节点）/ KEDA（事件/零副本） |
| 副本分散 / 维护保护 | `podAntiAffinity` / `topologySpreadConstraints` + PDB |
| 专用节点排斥普通 Pod | Taints + Tolerations |
| 启动慢反复重启 | `startupProbe` |
| 发布出现 502 | 异步摘流竞态、`preStop` + SIGTERM 连接排空、PID 1 信号转发 |
| 平均 CPU 低但 P99 飙升 | CFS CPU limit 节流（`nr_throttled`） |
| Pod 间网络隔离 | NetworkPolicy（按方向并集，放行 DNS 53，需 Calico/Cilium） |
| 安全准入与最小权限 | RBAC + Pod Security Standards（PSS `restricted`）+ Gatekeeper/Kyverno |

## 延伸阅读

- [Kubernetes：Pod 生命周期与终止](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
- [Kubernetes：Service 与 EndpointSlice](https://kubernetes.io/docs/concepts/services-networking/service/)
- [Kubernetes：HPA 算法与伸缩行为](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)
- [Kubernetes：中断与 PDB](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)
- [高可用架构](../system-design/high-availability)：把副本、容量和故障域放回业务 SLO 中讨论。

---

> **继续阅读**：如需回顾 Control Plane 架构、List-Watch / Informer 控制循环、Pod 与探针、Workload 控制器、调度两阶段、CNI/Service/Gateway API 与 CSI 存储原理，请返回上篇 [Kubernetes 核心架构与调度](./kubernetes)。
