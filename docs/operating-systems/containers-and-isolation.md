---
title: 容器隔离原理（Namespace + cgroup）
---

# 容器隔离原理（Namespace + cgroup + Capabilities + seccomp）

<span class="dig-tag dig-tag--category">操作系统</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 中等</span> <span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点
**"容器不是虚拟机"**——容器就是**带了 Namespace + cgroup + chroot 的普通 Linux 进程**。Docker / Containerd / K8s 都基于这套 Linux 内核机制。2026 面试**必问**："Docker 怎么实现隔离？" 能讲清 **6 种 Namespace + cgroup v2 + Capabilities + seccomp** 四件套，立刻区分初/中/高级工程师。
:::

## 容器 vs 虚拟机

```text
┌──────────────────────────┐  ┌──────────────────────────┐
│       虚拟机              │  │        容器               │
│ ┌──────┐ ┌──────┐         │  │ ┌──────┐ ┌──────┐         │
│ │ App  │ │ App  │         │  │ │ App  │ │ App  │         │
│ │ Libs │ │ Libs │         │  │ │ Libs │ │ Libs │         │
│ ├──────┤ ├──────┤         │  │ └──────┘ └──────┘         │
│ │ Guest│ │ Guest│         │  │   ↑ Namespace + cgroup    │
│ │  OS  │ │  OS  │         │  │ ┌─────────────────────────┐│
│ ├──────┤ ├──────┤         │  │ │   共享 Host OS Kernel   ││
│ │Hyper-│ │Hyper-│         │  │ └─────────────────────────┘│
│ │visor │ │visor │         │  │     Host OS               │
│ ├──────┴─┴──────┤         │  │ ┌─────────────────────────┐│
│ │  Host OS      │         │  │ │     Hardware             ││
│ ├───────────────┤         │  │ └─────────────────────────┘│
│ │   Hardware    │         │  │                            │
│ └───────────────┘         │  │                            │
└──────────────────────────┘  └──────────────────────────┘

虚拟机: 隔离强（独立内核）、启动较慢、内存开销大
容器:   共享宿主机内核、启动快（毫秒~秒级）、内存开销小、单机部署密度高
```

**容器的本质**：

| 维度 | 实现机制 |
|------|---------|
| **进程隔离** | PID Namespace |
| **网络隔离** | Network Namespace |
| **文件系统隔离** | Mount Namespace + chroot/pivot_root |
| **资源限制** | cgroup v2 |
| **能力隔离** | Capabilities + seccomp + SELinux/AppArmor |
| **镜像** | Overlay FS（分层只读 + 可写层）|

---

## 6 种 Linux Namespace（必背）

```bash
# 查看进程所属的 namespace
ls -l /proc/$$/ns/
# lrwxrwxrwx ... cgroup -> 'cgroup:[4026531835]'
# lrwxrwxrwx ... ipc    -> 'ipc:[4026531839]'
# lrwxrwxrwx ... mnt    -> 'mnt:[4026531840]'
# lrwxrwxrwx ... net    -> 'net:[4026531992]'
# lrwxrwxrwx ... pid    -> 'pid:[4026531836]'
# lrwxrwxrwx ... user   -> 'user:[4026531837]'
# lrwxrwxrwx ... uts    -> 'uts:[4026531838]'
```

### Namespace 6 种类型

| Namespace | 隔离什么 | 创建系统调用 | 容器中的表现 |
|-----------|---------|------------|-----------|
| **PID** | 进程 ID | `CLONE_NEWPID` | 容器内 `ps` 只能看自己的进程，PID 1 是容器主进程 |
| **NET** | 网络栈（IP、路由、防火墙、Socket） | `CLONE_NEWNET` | 容器有独立的 eth0、loopback、iptables |
| **MNT** | 挂载点 | `CLONE_NEWNS` | 容器有独立的 `/`、`/proc`、`/dev` |
| **UTS** | hostname + domainname | `CLONE_NEWUTS` | 容器可以 `hostname my-container` 不影响宿主机 |
| **IPC** | System V IPC / POSIX 消息队列 | `CLONE_NEWIPC` | 容器间无法用 `shmget` / msqid 通信 |
| **USER** | UID / GID | `CLONE_NEWUSER` | 容器内 root（UID 0）= 宿主机非特权用户（UID 1000）|
| **CGROUP**（Linux 4.6+）| cgroup 视图 | `CLONE_NEWCGROUP` | 容器看到的 cgroup 路径就是 `/` |
| **TIME**（Linux 5.6+）| 系统时间偏移 | `CLONE_NEWTIME` | 容器可有不同的时间（少用）|

### 实战：手工创建一个"迷你容器"

```bash
# ① 用 unshare 创建多个 namespace 同时隔离
# ⚠️ 必须加上 --mount-proc，否则新 PID namespace 里的 /proc 仍然挂载着宿主机的 procfs，ps 依然会看到宿主机所有进程
sudo unshare --fork --pid --net --mount --uts --ipc --mount-proc /bin/bash

# 进入新 namespace 后
hostname my-container       # ★ 不影响宿主机
ps -ef                      # 重新挂载 /proc 后，只看到本 namespace 内的 bash（PID 1）与 ps
ip link                     # 只有 lo 设备（没有 eth0）

# ② 模拟 chroot 改根目录
mkdir /tmp/rootfs && debootstrap stable /tmp/rootfs
chroot /tmp/rootfs /bin/bash   # 现在 / 就是 /tmp/rootfs

# 这就是一个最简单的"容器"
```

### User Namespace —— 容器安全的重要纵深

**容易被忽略但很关键的 Namespace**：

```text
没有 user namespace 时:
   容器内 root (UID 0)  =  宿主机 root (UID 0)
   → 一旦发生容器逃逸或误挂载敏感宿主路径，直接拥有宿主机 root 权限

有 user namespace 时:
   容器内 UID 0  →  宿主机非特权 UID（如 100000 映射段）
   → 显著降权并缩小逃逸后的爆炸半径
```

> **安全边界提醒**：User Namespace 能显著降低逃逸后的宿主机权限，但**绝不等于“逃逸也只是无害用户”**——容器依然与宿主机共享内核，内核提权漏洞、不当挂载的宿主机路径/设备、以及宿主机上普通用户可访问的本地资源或资源耗尽攻击（DoS）仍存在风险；同时在部分老内核或未收紧策略的环境中，开放非特权 User Namespace 本身也可能扩大内核攻击面。因此仍需与最小 Capabilities、seccomp、只读根文件系统及 LSM（AppArmor/SELinux）配合使用。
>
> **Kubernetes 版本状态**：Pod User Namespaces 在 **Kubernetes 1.30 仅为 Beta**（默认关闭，需启用特性门控；后续较新版本逐步推进至默认开启/GA，生产启用前请以目标集群版本和官方发布说明为准，并与支持 ID-mapped mounts 的容器运行时/内核配合）。

---

## cgroup v2（资源限制核心）

### cgroup v1 vs v2 区别

| 维度 | **cgroup v1**（老）| **cgroup v2**（2017+ GA，2024+ 主流）|
|------|------------------|--------------------------------|
| **层级结构** | **每个子系统独立树**（cpu / memory / blkio 各自）| **统一树**（一个目录管所有）|
| **进程归属** | 同一进程在不同子系统可能在不同 cgroup | 统一归属 |
| **API 一致性** | 每个子系统接口不同 | 统一接口 |
| **K8s 支持** | 默认 | **K8s 1.25+ 默认开启** |
| **Linux 内核** | 2.6.24+ | 4.5+，**5.x 主流** |

### cgroup v2 实战

> **前置条件**：在 cgroup v2 中，子目录能否写入 `cpu.max`、`memory.max`、`pids.max` 等控制器文件，取决于**父目录的 `cgroup.subtree_control` 已显式启用对应控制器**；如果由非 root 用户（如 rootless 容器）操作，还需先完成目录属主与 `cgroup.procs`/`cgroup.subtree_control` 的**权限委派（delegation）**。此外，遵循“无内部进程规则（no internal processes）”，非根父目录在向子树开启控制器前不能直接挂载普通进程。

```bash
# ① 先在父 cgroup 启用需要下发给子 cgroup 的控制器（若尚未启用）
echo "+cpu +memory +pids" | sudo tee /sys/fs/cgroup/cgroup.subtree_control

# ② 创建子 cgroup
sudo mkdir /sys/fs/cgroup/my-group

# ③ 限制 CPU（每 100ms 最多使用 50ms，即 0.5 核）
echo "50000 100000" | sudo tee /sys/fs/cgroup/my-group/cpu.max

# ④ 限制内存（最多 256MB）
echo "256M" | sudo tee /sys/fs/cgroup/my-group/memory.max

# ⑤ 限制 PID 数（防 fork 炸弹）
echo "100" | sudo tee /sys/fs/cgroup/my-group/pids.max

# ⑥ 把进程加入 cgroup
echo $$ | sudo tee /sys/fs/cgroup/my-group/cgroup.procs
```

### cgroup 关键控制器

| 控制器 | 控制 |
|--------|------|
| **cpu** | CPU 时间份额（weights / quota）|
| **memory** | 内存上限（含 swap）|
| **io** | 块设备 IO 带宽 + IOPS |
| **pids** | 进程数 |
| **cpuset** | 绑定 CPU 核心 + NUMA 节点 |
| **hugetlb** | HugePage 限额 |
| **rdma** | InfiniBand 资源 |
| **misc** | GPU 等其他设备 |

::: warning ⚠️ K8s CFS Throttling 经典坑

> K8s 设 `cpu: 500m`（半核）→ 翻译成 cgroup `cpu.cfs_quota_us=50000` + `cpu.cfs_period_us=100000`（每 100ms 给 50ms）。**问题**：100ms 内只要用满 50ms 就被 throttle，**即使后面 90ms 空闲也不能用**。
>
> **现象**：CPU 利用率才 30%，但 P99 延迟暴涨，`nr_throttled` 指标飙升。
>
> **修复**：① 调大 `cpu.cfs_period_us` 至 300-500ms；② 用 `cpu.weight` 弹性分配；③ 不设 limits 只设 requests（生产很多人这么做）。

:::

详见 [CPU 调度 — Linux Container 调度真实困境](./cpu-scheduling)。

---

## Capabilities（细粒度权限）

**Linux 把 root 权限拆分成 40+ 个能力**，容器只授必需的：

| Capability | 含义 |
|-----------|------|
| `CAP_NET_ADMIN` | 修改网络（iptables / 路由）|
| `CAP_NET_BIND_SERVICE` | 绑定 < 1024 端口 |
| `CAP_SYS_ADMIN` | "**新 root**"（最危险，能挂载、改 namespace）|
| `CAP_SYS_PTRACE` | 调试其他进程 |
| `CAP_DAC_OVERRIDE` | 跳过文件权限检查 |
| `CAP_SETUID` / `CAP_SETGID` | 改 UID/GID |
| `CAP_CHOWN` | 改文件所有者 |
| `CAP_KILL` | 杀其他用户进程 |

### Docker / K8s 实战

```yaml
# Docker
docker run --cap-drop=ALL --cap-add=NET_BIND_SERVICE nginx

# K8s Pod Security Standard "restricted" 必需
securityContext:
  runAsNonRoot: true
  allowPrivilegeEscalation: false
  capabilities:
    drop: ["ALL"]                # ★ 先全部 drop
    add: ["NET_BIND_SERVICE"]    # ★ 只 add 必需
  readOnlyRootFilesystem: true
  seccompProfile:
    type: RuntimeDefault
```

详见 [K8s — Pod Security Standards](../engineering-practice/kubernetes-operations#pod-安全标准-pss-——-psp-的继任者)。

---

## seccomp（系统调用过滤）

**最后一道防线**：限制容器能调用哪些 syscall。

**为什么需要**：即使 capabilities 收紧了，root 容器仍能调用 400+ 系统调用，攻击面巨大。**seccomp 把 400 个砍到 50 个**：

```json
// Docker 默认 seccomp profile 片段
{
  "defaultAction": "SCMP_ACT_ERRNO",   // ★ 默认拒绝
  "syscalls": [
    {
      "names": ["read", "write", "open", "close", ...],
      "action": "SCMP_ACT_ALLOW"        // 白名单允许
    },
    {
      "names": ["mount", "umount", "reboot", "kexec_load"],
      "action": "SCMP_ACT_ERRNO"        // 危险的拒绝
    }
  ]
}
```

**Docker 默认 profile** 已经禁用了 ~40 个危险 syscall（包括 `mount` / `reboot` / `keyctl`）。

**生产建议**：
- ① **K8s 必开** `seccompProfile: RuntimeDefault`
- ② 严格场景用 [bane](https://github.com/genuinetools/bane) 或 [oci-seccomp-bpf-hook](https://github.com/containers/oci-seccomp-bpf-hook) 生成业务最小化 profile

---

## SELinux vs AppArmor vs seccomp（三层防御对比）

| 维度 | **seccomp** | **AppArmor** | **SELinux** |
|------|------------|-------------|-------------|
| **粒度** | syscall 级 | 路径级 | 标签级（最细）|
| **配置** | JSON 简单 | profile 简单 | 复杂（学习曲线陡）|
| **默认发行版** | 所有 Linux | **Ubuntu / Debian** | **RHEL / Fedora / CentOS** |
| **容器友好度** | 高 | 中 | 中（K8s 有 SELinux annotations）|

**生产建议**：**三层一起开**——seccomp（syscall）+ AppArmor/SELinux（资源访问）+ Capabilities（权限），防御纵深。

---

## OverlayFS — 容器镜像的分层秘密

```text
┌────────────────────────────┐
│  Container Writable Layer   │ ← 容器写时复制层（COW）
├────────────────────────────┤
│  Image Layer N (App code)   │ ← 上层
├────────────────────────────┤
│  Image Layer 2 (npm install)│
├────────────────────────────┤
│  Image Layer 1 (Node 18)    │
├────────────────────────────┤
│  Image Layer 0 (Alpine OS)  │ ← 下层（base image）
└────────────────────────────┘

读: 从上往下找，找到立即返回
写: COW 复制到 Writable Layer 再修改
```

**OverlayFS 核心**：

```bash
# 手工挂载 overlay
mkdir lower upper work merged
echo "from lower" > lower/file.txt

sudo mount -t overlay overlay \
  -o lowerdir=lower,upperdir=upper,workdir=work \
  merged

cat merged/file.txt          # "from lower"
echo "modified" > merged/file.txt  # ★ COW，写到 upper/
cat lower/file.txt           # 原文件未变："from lower"
cat upper/file.txt           # "modified"
```

**实战价值**：
- ✅ 多个容器**共享同一镜像**（base 层只占一份磁盘）
- ✅ 镜像分发只传**差异层**（K8s 拉镜像快）
- ⚠️ 容器内写大量数据会膨胀 Writable Layer——**生产用 Volume 而非容器内写**

---

## Docker / Containerd / runc / Kata 关系（必懂）

```text
┌──────────────────────────────────┐
│         Docker CLI / Compose     │  ← 用户界面
└────────────┬─────────────────────┘
             │ Docker API
┌────────────▼─────────────────────┐
│         dockerd (Docker Daemon)  │
└────────────┬─────────────────────┘
             │ gRPC (CRI)
┌────────────▼─────────────────────┐
│         containerd               │  ← K8s 直连这层（不用 dockershim）
│  - 镜像管理                       │
│  - 容器生命周期                   │
└────────────┬─────────────────────┘
             │ shim
┌────────────▼─────────────────────┐
│         runc (OCI 运行时)         │  ← 真正调用 clone/unshare
│   或 runsc(gVisor) / kata        │
└──────────────────────────────────┘
```

**关键事实**：
- ① **K8s 1.24+ 移除 dockershim**——直接用 containerd 或 CRI-O
- ② **Docker 镜像 ≡ OCI 镜像**（标准化）
- ③ **runc 是事实标准**（runtime-spec）
- ④ **替代品**：
  - **gVisor**：用户态内核拦截 syscall，**隔离显著强于常规容器**，但密集系统调用/I/O 场景有明显额外开销
  - **Kata Containers**：用轻量 VM 跑容器，**独立内核强隔离**，启动与内存开销高于 runc
  - **Firecracker**（AWS Lambda）：面向 Serverless 的极轻量 microVM，毫秒级启动

---

## Java / Go 容器感知（生产必踩坑）

### Java 容器陷阱

**JDK 10 之前**：Java 看 **宿主机** 的 CPU 和内存——容器限 512MB 内存，JVM 默认堆 1/4 宿主机内存 = 32GB → OOMKilled。

**JDK 10+ 修复**（`-XX:+UseContainerSupport` 默认开）：

```bash
# 标准 Java 容器配置（2026 必备）
java \
  -XX:+UseContainerSupport \              # 默认开
  -XX:MaxRAMPercentage=75.0 \             # ★ 用容器内存的 75%
  -XX:InitialRAMPercentage=50.0 \
  -XX:+UseG1GC \
  -XX:+ExitOnOutOfMemoryError \           # OOM 立即退出，由 K8s 重启
  -jar app.jar
```

详见 [K8s — Pod 故障 5 大模式 OOMKilled](../engineering-practice/kubernetes-operations#pod-故障-5-大模式速查)。

### Go 容器感知演进

```go
// Go 1.25 起：运行时已默认支持容器感知 GOMAXPROCS！
// 在 Linux 上会自动读取 cgroup CPU 带宽限额并动态适配（除非显式设置了 GOMAXPROCS 环境变量或通过 GODEBUG 关闭）

// Go 1.25 之前的版本：默认按宿主机逻辑核数设置 GOMAXPROCS，
// 容器限 500m 但 GOMAXPROCS 仍是宿主机核数时容易引发过多调度与 CFS throttling
// ✅ 旧版本修复：引入 automaxprocs 库
import _ "go.uber.org/automaxprocs"
```

---

## 核心隔离机制归纳与条件变化追问

容器的本质是带隔离与资源边界的 Linux 进程，核心由四层机制协同构成：**Namespace**（视图隔离）、**cgroup v2**（资源配额与计费）、**Capabilities + LSM（AppArmor/SELinux）**（最小权限）以及 **seccomp**（系统调用白名单）；镜像分层则依赖 **OverlayFS**，运行时链路为 `K8s → containerd → runc`（强隔离需求可换 gVisor / Kata）。

**条件变化追问：**
- **为什么只执行 `unshare --fork --pid /bin/bash` 后，在里面跑 `ps` 还能看到宿主机进程？** `ps` 读取的是 `/proc` 目录；如果不加 `--mount-proc` 重新挂载新 PID namespace 的 procfs，看到的就是沿用自宿主机的 `/proc`。
- **开启 User Namespace 之后，是不是就能放心运行不可信代码了？** 不能。User Namespace 只是把容器内 UID 0 映射为宿主机非特权用户以降低权限，仍共享宿主机内核，无法免疫内核漏洞、危险挂载或宿主资源耗尽，强多租户不可信负载仍应评估 gVisor / Kata / microVM。
- **为什么容器平均 CPU 利用率只有 30%，业务 P99 延迟却突然飙升？** 往往触发了 cgroup CPU 带宽限流（CFS throttling）：在 100ms 周期内突发用完 quota 后，剩余周期会被强制冻结，需检查 `cpu.stat` 中的 `nr_throttled` / `throttled_usec` 并评估是否放宽或取消 `limits.cpu`。
- **升级到 Go 1.25+ 后，容器里还需要 `go.uber.org/automaxprocs` 吗？** 一般不再必须。Go 1.25 运行时已默认根据 Linux cgroup CPU 限额自动调整 `GOMAXPROCS`（并支持动态感知限额变化）；仅旧版 Go 或特殊手工覆盖场景才需额外处理。

---

## 看到什么就先想到这类

- **"Docker 怎么隔离"** → Namespace + cgroup + Capabilities + seccomp
- **"K8s 怎么限 CPU"** → cgroup v2 `cpu.max`
- **"Pod CPU 才 30% 但慢"** → CFS Throttling
- **"容器内 root 是否安全"** → User Namespace 降权映射 + seccomp / LSM 纵深防御
- **"Java OOMKilled"** → `-XX:+UseContainerSupport` + `MaxRAMPercentage`
- **"Go 容器性能抖动"** → 核对 Go 版本（Go 1.25+ 默认容器感知 `GOMAXPROCS`；旧版用 `automaxprocs`）
- **"K8s 安全合规"** → PSS restricted + seccomp RuntimeDefault + drop ALL caps
- **"容器逃逸"** → User Namespace + AppArmor/SELinux + seccomp 三层防御（不可信租户上 gVisor/Kata）
- **"K8s 为什么移除 dockershim"** → 1.24+ 直连 containerd（CRI 标准）
- **"想要 VM 级隔离的容器"** → gVisor / Kata Containers / Firecracker
- **"为什么镜像分层"** → OverlayFS COW + base 层共享省磁盘
