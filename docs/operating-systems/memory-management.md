---
title: 内存管理
---

# 内存管理

## 概念

内存管理是操作系统的核心职责之一，负责协调进程对物理内存的使用。其目标是：让多个进程安全隔离地共享有限的物理内存，同时提供比物理内存更大的地址空间幻觉。

关键术语速览：

| 术语 | 含义 |
|------|------|
| 虚拟地址 | 进程看到的地址，由 OS 映射到物理地址 |
| 物理地址 | 实际内存芯片上的地址 |
| 页（Page） | 虚拟地址空间的固定大小块（通常 4KB） |
| 页框（Frame） | 物理内存的固定大小块，大小与页相同 |
| MMU | 内存管理单元，硬件完成地址翻译 |
| TLB | 快表，缓存最近使用的页表项 |
| 缺页中断 | 访问未映射到物理内存的虚拟页时触发 |

---

## 核心原理

### 1. 虚拟内存

#### 为什么需要虚拟内存

- **进程隔离**：每个进程拥有独立的虚拟地址空间，无法直接访问其他进程的内存，防止越界破坏。
- **地址空间统一**：每个进程都从地址 `0x0` 开始，编译器和链接器无需关心物理内存布局。
- **按需加载**：程序启动时不必全部装入内存，只在访问时才分配物理页，节省内存。
- **内存超用（Overcommit）**：进程申请的虚拟内存总量可以超过物理内存，配合换页机制使用。

#### 虚拟地址 → 物理地址翻译（MMU + 页表）

```
虚拟地址（VA）
    |
    v
+-------+--------+--------+
| VPN2  |  VPN1  | Offset |   （多级页表示例，VPN = 虚拟页号）
+-------+--------+--------+
    |        |
    v        v
  页全局目录 → 页中间目录 → 页表 → 页表项（PTE）
                                        |
                                        v
                                    物理页框号（PFN）
                                        |
                                        v
                               PFN << 12 | Offset = 物理地址（PA）
```

整个翻译由硬件 **MMU** 自动完成，OS 负责维护页表数据结构。

#### 进程虚拟地址空间布局（以 64 位 Linux 为例）

```
高地址
+---------------------------+  0xFFFFFFFFFFFFFFFF
|       内核空间             |  （用户态不可访问）
+---------------------------+  0xFFFF800000000000
|                           |
|       （不可用间隙）        |
|                           |
+---------------------------+  0x00007FFFFFFFFFFF
|         栈（Stack）        |  向低地址增长 ↓
|       (局部变量、返回地址)  |
+---------------------------+
|           ...             |
+---------------------------+
|    内存映射区（mmap 区）    |  动态库、匿名映射
+---------------------------+
|           ...             |
+---------------------------+
|         堆（Heap）         |  向高地址增长 ↑
|       (malloc 分配)        |
+---------------------------+
|      BSS 段（未初始化数据） |
+---------------------------+
|      数据段（已初始化数据） |
+---------------------------+
|      代码段（Text）        |  只读，存放指令
+---------------------------+  0x0000000000400000
低地址
```

---

### 2. 分页（Paging）

#### 页与页框

- 虚拟地址空间被划分为固定大小的**页（Page）**，物理内存被划分为同等大小的**页框（Frame）**。
- 典型大小：**4KB**（$2^{12}$ 字节），地址低 12 位为页内偏移。
- 虚拟地址 = **虚拟页号（VPN）** + **页内偏移（Offset）**。

#### 页表结构

- **一级页表**：一张大表，32 位地址空间需 $2^{20}$ 个表项，占用 4MB（每进程），开销大。
- **多级页表**：将页表拆成树状结构，只为实际使用的地址范围分配页表节点，节省空间。Linux x86-64 默认使用 **4 级页表**（PGD → PUD → PMD → PTE）。
- 每个页表项（PTE）存储：物理页框号 + 标志位（Present / Dirty / Accessed / User/Kernel 等）。

#### TLB（快表）加速地址翻译

多级页表每次翻译需多次内存访问，性能差。**TLB** 是 MMU 内部的硬件缓存，存储最近使用的 VPN → PFN 映射。

```
CPU 发出虚拟地址
       |
       v
   查 TLB ──命中──→ 直接得到物理地址（1 个时钟周期级别）
       |
     未命中（TLB Miss）
       |
       v
   查多级页表（走内存，慢）
       |
       v
   更新 TLB → 返回物理地址
```

- **TLB 刷新**：进程切换时需刷新 TLB（或使用 ASID 标记避免完全刷新）。
- 命中率通常 > 99%，得益于程序的**局部性原理**。

#### 缺页异常（Page Fault）处理流程

缺页异常并不等价于“一定读磁盘”，按是否需要磁盘 I/O 可分为**次缺页（Minor Fault）**、**主缺页（Major Fault）**与**非法访问**：

1. **触发条件**：CPU 访问虚拟地址时，MMU 发现页表项（PTE）的 `Present=0`（尚未建立物理页映射），或虽然 `Present=1` 但**权限不满足**（例如对标记为只读的写时复制 COW 页执行写操作），于是触发缺页异常并陷入内核态。
2. **合法性检查**：内核缺页处理程序检查目标地址是否落在进程的合法虚拟内存区域（VMA）内，且访问权限与 VMA 语义相符。
3. **次缺页（Minor Page Fault，无需读磁盘）**：
   - **匿名页首次触碰（Demand Zeroing）**：`malloc`/`mmap` 仅保留了虚拟地址空间，首次读写时内核直接分配一个清零的空闲物理页框并建立 PTE。
   - **写时复制（COW）**：`fork()` 后父子进程共享只读物理页，任一方写入时触发写保护异常，内核复制一份新的可写物理页并更新该进程 PTE。
   - **Page Cache 命中**：文件页已在内核页缓存中，只需将已有物理页映射到当前进程页表。
4. **主缺页（Major Page Fault，需要磁盘 I/O）**：目标页不在物理内存中，内核分配空闲页框并从磁盘文件或 swap 分区读入数据，再更新 PTE。
5. **返回重试或报错**：映射建立完成后返回用户态，CPU 重新执行刚才触发异常的指令；若地址不在合法 VMA 内或权限违规（如解引用 NULL 或写只读代码段），内核向进程发送 `SIGSEGV`（Segmentation Fault）。

---

### 3. 分段（Segmentation）

#### 段 vs 页

| 对比项 | 分段 | 分页 |
|--------|------|------|
| 划分依据 | 逻辑含义（代码段/数据段/栈段） | 固定大小块 |
| 大小 | 可变 | 固定（4KB） |
| 外碎片 | 有（段间空隙） | 无 |
| 内碎片 | 无 | 有（页内未用空间） |
| 共享与保护 | 按段粒度，直观 | 需要多个页对齐 |

#### 段页式（先分段再分页）

将地址空间先按逻辑划分为段，每段再独立分页。地址翻译：段号 → 段基址 + 页表 → 物理地址。Intel x86 保护模式即采用段页式，但现代 OS（Linux/Windows）将所有段基址设为 0，**实际退化为纯分页**。

#### 现代 OS 为什么主要用分页

- 页大小固定，管理简单，无外碎片。
- 硬件（MMU/TLB）天然为分页设计优化。
- 便于换页（swap）和内存映射。
- 段页式复杂度高，收益有限。

---

### 4. 页面置换算法

当物理内存不足、需要换入新页时，OS 必须选择一个页换出到磁盘。

#### FIFO（先进先出）

按页进入内存的顺序淘汰最早进入的页。实现简单，但性能差。

**Belady 异常**：分配的物理页框增多，缺页次数反而增加。FIFO 是唯一会出现此异常的常见算法。

#### LRU（最近最少使用）

淘汰最长时间未被访问的页，基于**时间局部性**假设。理论上接近最优，但精确实现开销大（需维护访问时间戳或链表）。

实现方式：
- **双向链表 + 哈希表**：每次访问将页移到链表头，淘汰链表尾部。时间复杂度 O(1)。
- **计数器**：每个页记录最后访问时间戳，淘汰时扫描最小值，O(n)。

#### Clock（时钟算法，近似 LRU）

用一个循环链表和一个指针（"时钟指针"）模拟。每个页有一个 **使用位（R bit）**：

1. 访问页时置 R = 1。
2. 需要换出时，时钟指针扫描：R = 1 则清零并跳过，R = 0 则换出该页。

优点：O(1) 近似 LRU，Linux 实际使用的策略基于此思想（active/inactive 链表）。

#### OPT（最优算法）

淘汰**未来最长时间不会被访问**的页。缺页率最低，是理论基准，但因无法预知未来，只用于评估其他算法。

#### 对比总结

| 算法 | 缺页率 | 实现复杂度 | Belady 异常 | 实用性 |
|------|--------|------------|-------------|--------|
| OPT | 最低 | 不可实现 | 无 | 理论基准 |
| LRU | 接近最优 | 中（需链表+哈希） | 无 | 高（近似实现） |
| Clock | 接近 LRU | 低 | 无 | 高（Linux 实际使用） |
| FIFO | 较高 | 最低 | **有** | 低 |

---

### 5. 内存映射（mmap）

`mmap` 系统调用将文件或设备映射到进程的虚拟地址空间。

#### 文件映射 vs 匿名映射

- **文件映射**：虚拟地址区域对应磁盘文件的某个区间，读写内存即读写文件（由 OS 在合适时机同步）。
- **匿名映射**：不对应任何文件，常用于分配大块内存（`malloc` 大对象底层即用此方式）。

#### 共享映射 vs 私有映射（写时复制 COW）

- **共享映射（MAP_SHARED）**：多个进程映射同一物理页，写入对所有进程可见，也写回文件。
- **私有映射（MAP_PRIVATE）**：写时复制（Copy-On-Write）。初始时共享同一物理页，某进程写入时内核为其复制一份私有副本，其他进程不受影响。

`fork()` 就利用 COW：父子进程共享所有物理页，只有在写入时才复制，大幅降低 fork 开销。

#### 主要用途

| 用途 | 说明 |
|------|------|
| 文件 I/O 优化 | 绕过 read/write 系统调用，减少数据拷贝次数 |
| 进程间共享内存 | MAP_SHARED 让多进程共享同一段物理内存 |
| 动态库加载 | `.so` / `.dll` 以文件映射方式加载，多进程共享代码段 |
| 大内存分配 | malloc 对 > 128KB 的请求使用匿名 mmap |

---

### 6. 内存分配

#### malloc 底层：brk vs mmap

glibc 的 `malloc` 有两种向 OS 申请内存的方式：

| 方式 | 触发条件 | 系统调用 | 特点 |
|------|----------|----------|------|
| `brk` | 申请 < 128KB | `brk` / `sbrk` | 移动堆顶指针，适合小对象，不立即归还 OS |
| `mmap` | 申请 ≥ 128KB | `mmap` + `munmap` | 独立映射，`free` 后立即归还 OS |

128KB 阈值（`MMAP_THRESHOLD`）可动态调整。`malloc` 内部维护空闲链表，优先复用已释放的内存块，减少系统调用次数。

#### 内存碎片

- **内碎片（Internal Fragmentation）**：分配的块比请求的大，多余部分浪费。例如请求 10 字节，分配了 16 字节对齐块。
- **外碎片（External Fragmentation）**：空闲块总量足够，但分散成小块，无法满足大的连续分配请求。

#### 伙伴系统（Buddy System）

Linux 内核用于管理**物理页框**的分配算法：

- 内存按 $2^n$ 个页框为单位管理（order 0 = 1 页，order 11 = 2048 页）。
- 分配时找最小满足需求的 order，若无则拆分更大的块（一分为二，两块互为"伙伴"）。
- 释放时检查伙伴是否空闲，若是则合并，反复向上合并，减少外碎片。

#### Slab 分配器

伙伴系统以页为粒度，对内核中大量小对象（如 `task_struct`、`inode`）效率低。**Slab** 在伙伴系统之上增加对象缓存层：

- 为每种固定大小的对象维护一个缓存（slab cache）。
- 预先分配一批对象，分配/释放时直接从缓存取回，避免反复初始化。
- 减少内碎片，提升小对象分配速度。

---

## 用户态内存分配器对比（高性能服务必背）

**面试 Top 题**："你的 Redis / 数据库为什么换 jemalloc？" —— glibc / jemalloc / tcmalloc / mimalloc 是 2026 高性能岗位必背。

### 4 大主流分配器

| 分配器 | 出处 | 强项 | 弱项 |
|--------|------|------|------|
| **glibc ptmalloc**（默认）| GNU | 兼容性最广、零依赖 | **多线程性能差**（早期锁竞争、arena 内碎片大）|
| **jemalloc** | Facebook / FreeBSD | **多线程优秀、内存碎片少**、**Redis / Firefox / Rust 默认** | 内存占用比 glibc 稍高 |
| **tcmalloc** | Google | **吞吐最高**（线程本地缓存）、性能 profiler | 依赖 gperftools |
| **mimalloc** | Microsoft（2019）| **最现代**、内存占用最低、安全设计（mitigates use-after-free） | 较新、生态相对小 |

### 特性与权衡对比（多线程高并发场景）

| 维度 | glibc ptmalloc | jemalloc | tcmalloc | mimalloc |
|------|-------|----------|----------|----------|
| **高并发扩展性** | 较弱（锁竞争与 arena 碎片相对明显） | 优秀（线程缓存 + 分级 size class） | 优秀（线程本地缓存，吞吐突出） | 优秀（轻量自由链表与分片设计） |
| **碎片控制与 RSS** | 长运行易出现碎片滞留 | 碎片控制优秀，常能降低 RSS | 良好，大流量下可控 | 内存开销与碎片控制都很紧凑 |
| **尾延迟（P99）** | 锁竞争下易抖动 | 稳定且较低 | 较低 | 较低 |
| **适用生态** | 系统默认、兼容性最好 | Redis / 数据库 / 通用 C/C++ 服务 | Google 系服务、自带性能剖析 | 现代安全与低内存场景 |

> 具体吞吐与内存收益高度依赖对象的大小分布、线程数及生命周期模式，切换分配器前应结合真实业务压测验证，而非套用固定倍数。

### 切换方法（生产实战）

```bash
# 方法 1: LD_PRELOAD 不改代码切换（最常用）
LD_PRELOAD=/usr/lib/libjemalloc.so.2 ./myapp

# 方法 2: Docker / 镜像层面预装
FROM ubuntu:24.04
RUN apt-get install -y libjemalloc2
ENV LD_PRELOAD=/usr/lib/x86_64-linux-gnu/libjemalloc.so.2
CMD ["./myapp"]

# 方法 3: 代码层面 link
gcc -ljemalloc app.c
```

::: tip 💡 jemalloc 常见工程收益

> ① **Redis** 在 Linux 下默认集成 jemalloc，相比 glibc ptmalloc 能显著抑制频繁小对象分配/释放带来的内存碎片；
> ② **高并发数据库与原生服务**在多线程频繁分配/释放场景下，切换 jemalloc/tcmalloc 常能减少锁竞争并降低常驻内存（RSS）虚高；
> ③ **实际收益需实测验证**，不同对象大小分布和跨线程释放模式下的表现差异较大。

:::

### 监控分配器（生产必备）

```bash
# jemalloc 内置 stats（运行时 dump）
MALLOC_CONF="stats_print:true" ./myapp

# 查看 RSS 真实占用
ps -o pid,rss,vsz,cmd -p <pid>

# 详细分析内存碎片
jemalloc-prof + jeprof  # 火焰图
```

---

## NUMA 架构（多核服务器必懂）

### 什么是 NUMA

**NUMA（Non-Uniform Memory Access）** = 多 CPU socket 服务器上，**每个 CPU socket 有自己的本地内存**，访问跨 socket 内存会慢。

```text
┌──────────────────────────┐      ┌──────────────────────────┐
│      NUMA Node 0          │ ←──→ │      NUMA Node 1          │
│  ┌──────────────────┐    │ QPI/ │  ┌──────────────────┐    │
│  │   CPU 0-15       │    │ UPI  │  │   CPU 16-31      │    │
│  └────────┬─────────┘    │ 互联 │  └────────┬─────────┘    │
│           │              │      │           │              │
│  ┌────────▼─────────┐    │      │  ┌────────▼─────────┐    │
│  │  Local RAM 128GB │    │      │  │  Local RAM 128GB │    │
│  └──────────────────┘    │      │  └──────────────────┘    │
└──────────────────────────┘      └──────────────────────────┘

CPU 0 访问 Node 0 内存: 本地访问延迟较低
CPU 0 访问 Node 1 内存: 需经 QPI/UPI 跨节点互连，延迟明显上升且带宽受限
```

### 实战命令

```bash
# 查看 NUMA 拓扑
numactl --hardware

# 进程绑定到 NUMA 节点
numactl --cpunodebind=0 --membind=0 ./myapp

# 查看进程的 NUMA 内存分布
numastat -p <pid>

# 看 NUMA miss 率（高 = 跨节点访问多）
numastat -m
```

::: warning ⚠️ NUMA 经典坑

> ① **数据库**（MySQL / PostgreSQL / Redis）跨 NUMA 节点访问会抬高延迟，且可能出现某个节点内存耗尽触发 swap（经典的“NUMA swap insanity”）——生产常用 `numactl --interleave=all` 均匀分布或将单实例显式绑定到单个 NUMA 节点。
>
> ② **K8s 1.18+ Topology Manager** 支持 NUMA 感知调度——大模型推理 / 高频交易必开。
>
> ③ **JVM `-XX:+UseNUMA`** 让 G1 GC NUMA 感知，但仅在 Parallel GC 完全启用。

:::

---

## HugePage / Transparent HugePage

### 为什么需要大页

**问题**：标准 page 4KB → 大内存应用页表巨大、TLB miss 率高。

**例子**：100GB 内存数据库
- 4KB 页：**2500 万个页表项**，TLB（512 条）命中率极低
- 2MB 大页：**5 万个页表项**，TLB 命中率 99%+

### 三种使用方式

#### 1. 显式 HugePage（HugeTLB）

```bash
# 预分配 1024 个 2MB 大页（共 2GB）
echo 1024 > /proc/sys/vm/nr_hugepages

# 应用 mmap 时指定 MAP_HUGETLB
mmap(NULL, len, PROT_..., MAP_PRIVATE | MAP_ANONYMOUS | MAP_HUGETLB, -1, 0);
```

#### 2. Transparent HugePage（THP，自动）

```bash
# 三档配置
echo always   > /sys/kernel/mm/transparent_hugepage/enabled    # 总是用
echo madvise  > /sys/kernel/mm/transparent_hugepage/enabled    # ★ 仅 madvise 用（生产推荐）
echo never    > /sys/kernel/mm/transparent_hugepage/enabled    # 禁用
```

::: warning ⚠️ THP 在数据库场景是经典反模式

> **Redis / MongoDB / PostgreSQL 官方都建议关闭 THP** 或设 `madvise`：
> - THP 后台 `khugepaged` 合并小页时会 **抖动 latency**
> - COW 操作放大（合并 2MB → COW 整个 2MB 而非 4KB）
> - Redis fork RDB 时巨大 COW 导致内存翻倍 OOM
>
> 修复：
> ```bash
> echo madvise > /sys/kernel/mm/transparent_hugepage/enabled
> echo never   > /sys/kernel/mm/transparent_hugepage/defrag
> ```

:::

### Linux 6.x 新增 mTHP（multi-size THP）

**Linux 6.1+ 引入 mTHP** —— 不再只有 2MB 一档，支持 16KB / 64KB / 1MB / 2MB / 16MB 多种大页，根据 vma 大小自适应。**减少 THP 抖动 + 保留大页收益**，2026 起主流发行版默认。

---

## OOM Killer（必背）

### 工作原理

**Linux 内存耗尽时杀进程腾内存**，由 **OOM Killer** 决定杀谁。

```text
内存紧张
   ↓
回收 page cache → 不够
回收 anonymous（swap）→ 不够（或没 swap）
   ↓
触发 OOM Killer
   ↓
扫描所有进程，按 oom_score 排序
   ↓
杀分数最高的进程
```

### oom_score 计算

```bash
# 查看进程的 OOM 分数（0-1000）
cat /proc/<pid>/oom_score          # 实际分数
cat /proc/<pid>/oom_score_adj      # 用户调整（-1000 到 1000）

# 保护关键进程不被杀
echo -1000 > /proc/<pid>/oom_score_adj    # 永远不杀

# 让某进程优先被杀
echo 1000 > /proc/<pid>/oom_score_adj
```

**评分因素**：
- **进程总内存（RSS）越大，分越高** ← 主因
- **运行时间长 / 子进程多 / 重要进程**（如 root 进程）会减分

### 容器场景：OOMKilled 排查

```bash
# K8s Pod 突然 Restart，看是不是 OOMKilled
kubectl describe pod my-pod | grep -A 5 "Last State"
# State: Terminated
# Reason: OOMKilled    ← 关键
# Exit Code: 137       ← 137 = 128 + SIGKILL(9)

# 看宿主机内核日志
dmesg | grep -i "killed process"
# Out of memory: Killed process 1234 (java) total-vm:8GB
```

详见 [K8s — Pod 故障 5 大模式](../engineering-practice/kubernetes-operations#pod-故障-5-大模式速查)。

### Linux 性能排障证据链闭环：P99 飙升与容器偶发 OOM 实战

在生产故障中，CPU、I/O 与内存问题往往互为因果——只看单一指标极易被伪因误导。下面以一道经典现场题为例，完整演练从症状到复测验收的证据链闭环。

#### 1. 故障症状

某在线数据聚合服务部署在 Kubernetes（Linux 6.x，cgroup v2，容器配置 `memory.high = 3.5GiB`、`memory.max = 4.0GiB`、`memory.swap.max = 0`）。流量高峰持续约 40 分钟后出现：

- 接口 **P99 延迟从 30ms 飙升至 1.8s**（同期 P50 仅从 8ms 升至 22ms）；
- 每隔 15~20 分钟容器偶发重启，`kubectl describe pod` 显示 `Reason: OOMKilled`，`Exit Code: 137`；
- 登录宿主机执行 `top` 观察，发现**用户态 CPU（`%us`）仅 18%~25%**，总 CPU 利用率也不到 55%，看起来完全不像“计算打满”。

#### 2. 提出 3 个可证伪的候选假设

先不盲目扩容或重启，列出三个互斥且可通过内核指标证伪的假设：

1. **假设 H1（Swap 换页或业务磁盘 I/O 阻塞）**：进程触发 Swap 换入换出，或同步写日志/本地磁盘 I/O 饱和，导致工作线程频繁进入 `D` 状态等待 I/O，拖慢 P99（但单纯磁盘 I/O 慢本身通常不会直接引发 OOMKilled）。
2. **假设 H2（Page Cache 回收抖动，无真实匿名内存泄漏）**：服务大量读写本地文件导致 Page Cache 冲到 cgroup 上限，频繁触发直接内存回收（Direct Reclaim）造成延迟毛刺；因为文件页可回收，通常只抖动而不应持续触发 OOMKilled（除非回收赶不上瞬时分配或存在大量不可回收脏页/tmpfs）。
3. **假设 H3（真实匿名内存泄漏 → cgroup 内存压力 + 页缓存颠簸 + 最终 OOM）**：进程匿名堆内存（`anon`）持续增长逼近 `memory.high` / `memory.max`，先触发 cgroup 节流与直接回收（抬高 `%sy`），同时反复把可执行代码页与文件页踢出 Page Cache 又立刻缺页重读（产生高 `bi` 与 `wa` 的“假 I/O 症状”），最终无页可收触发 cgroup OOM Killer。

#### 3. 按证据链依次采集 4 组关键指标

**证据 1：`vmstat 1`（全局区分 CPU / Swap / 块 I/O）**

```text
$ vmstat 1
procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st
 3  4      0 612480  48120 1842304   0    0 14820   640 9420 18600 21 28 24 27  0
 2  5      0 598120  48120 1810944   0    0 19240   580 10850 21400 19 31 20 30  0
 4  3      0 584640  48120 1779200   0    0 16510   720 10120 19800 22 29 22 27  0
```

- `swpd = 0`、`si = 0`、`so = 0`：**直接排除 Swap 换页**（证伪 H1 的 Swap 分支）。
- `us ≈ 19%~22%` 确实不高，但 **`sy ≈ 28%~31%` 明显偏高**；同时 `b = 3~5`（阻塞在不可中断 I/O 的任务数）、`wa ≈ 27%~30%`、**`bi` 读盘高达 14~19 MiB/s**（`bo` 写盘仅约 600 KiB/s）。
- 疑点浮现：该服务平时几乎不读本地大文件，为何同时出现高 `sy` 与高 `bi` 读盘？继续下钻到进程级。

**证据 2：`pidstat -d -u 1`（把 CPU 内核态与磁盘读归因到具体进程）**

```text
$ pidstat -d -u 1
14:22:01      UID       PID    %usr %system  %guest   %wait    %CPU   CPU  Command
14:22:02     1000     18421   18.00   26.00    0.00    2.00   44.00     2  agg-worker
14:22:02        0        89    0.00    5.00    0.00    0.00    5.00     1  kswapd0

14:22:01      UID       PID   kB_rd/s   kB_wr/s kB_ccwr/s iodelay  Command
14:22:02     1000     18421  15360.00    512.00      0.00     142  agg-worker
```

- 业务进程 `agg-worker`（PID 18421）的 **`%system = 26%` 高于 `%usr = 18%`**，且内核回收线程 `kswapd0` 持续活跃（5% `%system`）——明确指向**内核内存回收路径**。
- `kB_rd/s = 15360`（约 15 MiB/s）、`iodelay = 142`（高 I/O 等待），而 `kB_wr/s` 仅 `512` → 排除了“写日志打爆磁盘”的假设（证伪 H1 的同步写盘分支）。补充执行 `pidstat -r -p 18421 1` 可观测到 `majflt/s`（主缺页次数/秒）同步飙升，说明读盘来自频繁主缺页重读。

**证据 3：`/proc/pressure/memory`（Linux PSI 量化内存导致的任务停顿占比）**

```text
$ cat /proc/pressure/memory
some avg10=46.80 avg60=38.12 avg300=21.45 total=184920315
full avg10=28.40 avg60=22.65 avg300=11.30 total=96341820
```

> 注：在容器内也可读取 `/sys/fs/cgroup/memory.pressure` 获取该 cgroup 隔离维度的 PSI 数据。

- `some avg10=46.80`：过去 10 秒内有 **46.8% 的时间至少有 1 个任务因等待内存回收/缺页重读而停顿**；
- `full avg10=28.40`：有 **28.4% 的时间所有非空闲任务全部卡在内存压力上**（健康节点通常接近 `0.00`）。
- 到这一步，已经将 P99 1.8s 长尾延迟直接锚定到**内存压力停顿**，但还需区分究竟是 H2（Page Cache 冲高）还是 H3（匿名内存泄漏）。

**证据 4：cgroup v2 `memory.current`、`memory.events` 与 `memory.stat`（一锤定音）**

```bash
$ cat /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.high /sys/fs/cgroup/memory.max
4198490112          # ≈ 3.91 GiB（已越过 memory.high，贴近 4.00 GiB 硬上限）
3758096384          # 3.50 GiB（memory.high 软节流阈值）
4294967296          # 4.00 GiB（memory.max 硬上限）

$ cat /sys/fs/cgroup/memory.events
low 0
high 4821           # 4821 次触及 memory.high，内核强制对分配线程节流并同步回收
max 312             # 312 次撞击 memory.max 触发强同步直接回收
oom 1               # 触发 cgroup OOM
oom_kill 1          # 杀死 1 个进程（对应 K8s OOMKilled / Exit 137）

$ grep -E '^(anon|file|inactive_file|active_file|workingset_refault_file|pgscan|pgsteal) ' /sys/fs/cgroup/memory.stat
anon 3892314112              # ≈ 3.63 GiB（匿名内存占已用内存 92% 以上，且无 swap 不可回收）
file 192937984               # ≈ 184 MiB（Page Cache 被挤压至极低水平）
inactive_file 41943040
active_file 150994944
workingset_refault_file 184320   # 刚被驱逐的工作集文件页/代码页反复重新缺页读入（页缓存颠簸）
pgscan 2451800
pgsteal 1984200
```

#### 4. 排除伪因：三类相似症状的鉴别要点

- **为什么不是 H1（Swap / 业务写盘瓶颈）**：`vmstat` 中 `si/so = 0` 且 `bo` 很低；高 `bi` 与高 `wa` 并非业务主动读盘，而是 **`workingset_refault_file` 飙升** 导致的次生现象——`anon` 不断侵占配额，内核被迫把正在使用的共享库/可执行代码页与数据文件页踢出 Page Cache，下毫秒又立刻触发主缺页从磁盘重读（Thrashing）。如果只看 `vmstat` 的 `wa=30%` 就去升级 SSD，问题根本不会消失。
- **为什么不是 H2（单纯 Page Cache 回收抖动）**：若根因是日志/文件读写冲高 Page Cache，`memory.stat` 中应是 `file` 占大头、`anon` 保持平稳，且一般可通过回收文件页避免持续 OOM。本案中 `anon` 单调爬坡到 `3.63 GiB`（超过 `memory.high`）、`file` 仅剩 `184 MiB`，且 `high/max/oom_kill` 持续递增，铁证指向 **H3：真实匿名内存泄漏（或无界缓存）**。

#### 5. 排障决策树

```mermaid
flowchart TD
    Sym["P99 飙升 + 低 %us + 容器偶发 OOMKilled"] --> Vm["1. 采集 vmstat 1"]
    Vm -->|"si/so 持续 > 0"| SwapCase["Swap 换页颠簸<br/>检查 swappiness / 关闭容器 swap / 控内存"]
    Vm -->|"si/so = 0<br/>sy 或 wa 偏高"| PidPsi["2. 采集 pidstat -d -u 1<br/>+ /proc/pressure/memory (PSI)"]
    PidPsi -->|"PSI memory ≈ 0<br/>且 kB_wr/s 或业务 kB_rd/s 高"| IoCase["真实业务磁盘 I/O 饱和<br/>下钻 iostat -xz / 异步日志 / 磁盘队列"]
    PidPsi -->|"PSI memory some/full 飙高<br/>kswapd 活跃 / %system 偏高"| Cg["3. 采集 cgroup v2<br/>memory.current / events / stat"]
    Cg -->|"file 占大头, anon 稳定<br/>无持续 oom_kill"| CacheCase["Page Cache 冲高回收抖动<br/>优化顺序大文件 I/O (O_DIRECT / fadvise)<br/>或调优 memory.high 留足余量"]
    Cg -->|"anon 持续增长逼近 memory.max<br/>workingset_refault_file 飙升<br/>high/max/oom_kill 递增"| LeakCase["真实匿名内存泄漏 + 页缓存颠簸<br/>进入应用层堆剖析 (jmap / pprof / jeprof)<br/>定位泄漏对象并设缓存上限"]
```

#### 6. 变更落地与复测验收

1. **应用层定位与修复**：对 `agg-worker` 采集运行时堆剖析（如 Java 使用 Async-Profiler / `jmap`、Go 使用 `pprof heap`、C/C++ 使用 `jeprof`），定位到按请求维度缓存聚合中间结果的本地 `Map` 缺少容量上限与 TTL 淘汰，高并发下 `anon` 持续膨胀。改造为**有界 LRU 缓存（上限 512 MiB + TTL 过期）**，并补充大对象池复用。
2. **水位告警前置**：在监控中新增 `anon / memory.max > 75%` 与 cgroup PSI `memory.some avg60 > 5%` 预警，避免等到 `OOMKilled` 才感知。
3. **同流量模型压测 2 小时验收对照**：

| 验收维度 | 变更前（故障态） | 变更后（稳态验收） |
|---------|----------------|------------------|
| cgroup `memory.stat` (`anon`) | 单调爬坡至 `3.63 GiB` 直至被杀 | 稳定在 `1.6~1.9 GiB` 平台期，无增长斜率 |
| cgroup `memory.events` (`high/max/oom_kill`) | `4821 / 312 / 1`（持续递增） | 压测全程增量均为 `0` |
| `/proc/pressure/memory` (`some / full avg60`) | `38.12% / 22.65%` | `< 0.5% / 0.00%` |
| `vmstat 1` (`sy / wa / bi`) | `29% / 28% / 16 MiB/s` | `< 5% / < 2% / 正常基线` |
| 接口 P99 与稳定性 | `1.8s`，每 15~20 分钟 OOM 重启 | `28~35ms`，连续运行零 `OOMKilled` |

---

## CPU 缓存与并发底层

理解 CPU 缓存层级、**MESI 协议**、**伪共享**、**内存屏障**是 2025-2026 年中高级面试**区分候选人深度**的硬核话题——尤其在写并发库、做性能优化时是绕不开的基本功。

### CPU 缓存层级

现代 CPU 普遍是 **3 级缓存 + 主存** 的层级结构：

```
┌──────────────────────────────┐
│  寄存器 (Register)            │  延迟 < 1 ns
├──────────────────────────────┤
│  L1 Cache  (32-64 KB / 核)    │  延迟 ~1 ns      ← 每核独占
│  └─ L1d 数据 + L1i 指令       │
├──────────────────────────────┤
│  L2 Cache  (256 KB-1 MB / 核) │  延迟 ~3-5 ns    ← 每核独占
├──────────────────────────────┤
│  L3 Cache  (8-64 MB / CPU)    │  延迟 ~10-20 ns  ← 多核共享
├──────────────────────────────┤
│  主存 DRAM (GB 级)            │  延迟 ~60-100 ns
└──────────────────────────────┘
                    ↓
       L1 与主存存在约两个数量级的延迟差距，
       是优化缓存局部性的根本动机
```

::: tip 💡 核心量级认知

> **L1 命中（约 1ns）与主存访问（约几十到上百 ns）之间存在数量级差距**。这就是为什么“减少 cache miss”是高性能代码的核心目标——往往不是抠算法常数，而是优化**内存访问局部性**。

:::

### Cache Line：缓存的最小单位

CPU 不会一字节一字节读内存，而是**按 cache line（缓存行）整块读写**——**通常是 64 字节**。

```
读 1 字节 a → 实际读了 a 所在的整个 64 字节 cache line
读相邻字节 b → 命中 L1，仅 ~1 ns
读 128 字节后的 c → cache miss，又一次主存访问
```

**核心含义**：
- **连续内存访问极快**（顺序遍历数组 vs 链表的关键区别）
- **不同核心修改同一 cache line 上的不同变量也会冲突** → 伪共享

### MESI 缓存一致性协议

多核 CPU 都有自己的 L1/L2 缓存，如何保证**多个核同时缓存的同一个变量值是一致的**？答案是 MESI 协议（Modified / Exclusive / Shared / Invalid）。

#### 四个状态

| 状态 | 含义 | 何时进入 |
|------|------|---------|
| **M (Modified)** | 数据已被本核修改，主存未同步，**只此一份** | 本核写入 |
| **E (Exclusive)** | 数据未修改，**只此一份**（其他核没缓存）| 本核首次读 |
| **S (Shared)** | 数据未修改，**多核共享**这份缓存 | 其他核也读了同一行 |
| **I (Invalid)** | 数据已失效，必须重新从主存/其他核获取 | 其他核写入了同一行 |

#### 状态转换关键流程

```
核 A 读 x:           Cache A 状态 = E (独占)
核 B 读 x:           Cache A 变 S, Cache B 变 S (共享)
核 A 写 x:           Cache A 变 M, 同时广播 invalidate 给所有共享者
                     → Cache B 变 I (失效)
核 B 再读 x:         Cache B = I → 必须从 Cache A (M) 或主存重新读
                     → 强制 Cache A 把数据写回 → 两个核重新进 S
```

**关键代价**：**核间通信（cache coherence traffic）很贵**——这就是为什么"多线程改同一变量"在物理上就比"各改各的"慢得多。

### 伪共享（False Sharing）：最隐蔽的性能杀手

> **不同线程修改的变量在内存上无关，但因为落在同一个 cache line，导致 MESI 协议反复让对方的 cache 失效**。

#### 经典案例

```java
class Counter {
    long count1;   // 8 字节
    long count2;   // 8 字节
}
// 同一个 Counter 对象的 count1 和 count2 大概率在同一 cache line (64 字节)

// 线程 A 高频写 counter.count1
// 线程 B 高频写 counter.count2
// 表面上无共享 → 实际 MESI 缓存行在核间反复失效与搬迁，吞吐大幅下滑
```

#### 解决：Padding / @Contended

```java
// 方式 1: 手动填充
class PaddedCounter {
    long count1;
    long p1, p2, p3, p4, p5, p6, p7;  // 7 个 long 填满 64 字节
    long count2;
}

// 方式 2: JDK 8+ 的 @Contended (推荐)
import sun.misc.Contended;

class PaddedCounter {
    @Contended long count1;
    @Contended long count2;
}
// 需要 JVM 参数: -XX:-RestrictContended
```

::: warning ⚠️ 哪些场景必须考虑伪共享

1. **高频并发计数器**（监控埋点、统计）—— `LongAdder` 内部就用了 `@Contended` 的 `Cell`
2. **生产者-消费者队列的 head / tail 指针** —— Disruptor 的 Sequence 对象就用 Padding
3. **线程本地数据数组** —— 不要用相邻索引存不同线程的数据

:::

### 内存屏障（Memory Barrier）

CPU 为了性能会**乱序执行**指令；编译器也会做指令重排。**内存屏障是一种特殊 CPU 指令，告诉硬件/编译器"这里不能重排"**。

#### 四种屏障

| 屏障 | 含义 | 何时插入 |
|------|------|---------|
| **LoadLoad** | 屏障前的 Load 必须完成才能执行屏障后的 Load | volatile 读后 |
| **LoadStore** | 屏障前的 Load 必须完成才能执行屏障后的 Store | volatile 读后 |
| **StoreStore** | 屏障前的 Store 必须**对其他核可见**才能执行屏障后的 Store | volatile 写前 |
| **StoreLoad** | **最全能、最贵**：前面的写对其他核可见后才能执行后面的读 | volatile 写后 / `Unsafe.fullFence()` |

#### Java `volatile` 的内存语义与硬件映射

Java 内存模型（JMM）对 `volatile` 定义的是**语言级的 happens-before、可见性与有序性语义**（详见 [同步与锁原理](./synchronization) 与 [JVM 内部原理 — Java 内存模型](../programming-languages/jvm-internals#_2-java-内存模型-jmm)）：
- **happens-before**：对某个 `volatile` 变量的写，happens-before 后续任意线程对同一个 `volatile` 变量的读；因此写入线程在 `volatile` 写之前的所有普通写入，对读到该值的线程也一并可见。
- **有序性**：禁止编译器与处理器把跨越 `volatile` 读/写边界的相关操作做违反 JMM 语义的重排。
- **不要把语义误写成“立刻刷回主存”或绑定某条固定硬件指令**：现代多核 CPU 通过 MESI/MOESI 缓存一致性协议在核间同步缓存行，满足可见性只需要约束 store buffer 排空与指令顺序，**并不要求绕过缓存直接写回主存 DRAM**。具体生成什么机器指令取决于 JVM 与目标架构——例如 x86-64（TSO 强内存模型）上，HotSpot 在 `volatile` 写后通常使用 `lock addl $0, (%rsp)` 等带 `lock` 前缀的指令来实现 StoreLoad 语义，而不是一律生成 `mfence`；ARM64 等弱内存模型架构则常使用 `stlr` / `ldar`（release-store / acquire-load）或 `dmb` 屏障指令。

```java
volatile boolean ready = false;
int payload = 0;

// 线程 A（发布者）：普通写不能重排到 volatile 写之后
payload = 42;
ready = true;   // release 语义（写后结合 StoreLoad 防止后续读越过）

// 线程 B（观察者）：读到 ready == true 后，保证可见 payload == 42
if (ready) {    // acquire 语义（读前/读后约束重排）
    assert payload == 42;
}
```

> 这也是为什么“在 x86 上侥幸没复现的并发代码，迁移到 ARM 服务器后可能立刻暴露可见性或重排 Bug”：x86 的 TSO 模型恰好掩盖了部分缺少同步的读/写重排，而 ARM 的弱内存模型会真实执行这些重排。

### 核心机制归纳与条件变化追问

CPU 缓存围绕 **64 字节 Cache Line** 与 **MESI 一致性协议** 工作；多核并发中需要同时关注**伪共享（False Sharing）**、**编译器/CPU 重排**以及**语言内存模型的同步边界**（如 `volatile` / `std::atomic` 的 acquire-release 与 happens-before 语义）。

**条件变化追问：**
- **既然已有 MESI 缓存一致性协议，为什么还需要内存屏障和 `volatile`？** MESI 保证的是“同一缓存行在各核缓存间的最终一致性”，但现代 CPU 在缓存前还有 **Store Buffer** 和 **Invalidate Queue**，且编译器与 CPU 会乱序执行指令；没有同步原语/内存屏障，写操作可能暂留在 Store Buffer、读操作可能被重排或读到陈旧视图。
- **把结构体加上 `@Contended` 或手工填充到 64 字节一定更快吗？** 不一定。填充会增大对象体积、降低缓存利用率；只有在**多核高频并发写同一缓存行内不同变量**（典型如 `LongAdder.Cell`、环形队列头尾指针）时才有明显收益，读多写少场景盲目填充反而会增加 cache miss。
- **把应用从 x86 迁到 ARM64 后出现偶发并发异常，应该优先排查什么？** 优先排查是否依赖了“普通共享变量无同步发布”或宽松内存序（如 C++ `memory_order_relaxed`）；x86 的 TSO 掩盖了部分缺失的 acquire/release 同步，在 ARM64 弱内存模型下会暴露出来。

---

## 面试常问 & 怎么答

### Q1：什么是虚拟内存？为什么需要它？

**答题思路**：先定义，再说三个核心原因，可提 MMU + 页表机制。

> 虚拟内存是 OS 为每个进程提供的独立地址空间抽象，由 MMU 将虚拟地址动态映射到物理地址。
>
> 需要它的原因：
> 1. **进程隔离**：每个进程有独立的地址空间，无法随意访问其他进程内存，保证安全性。
> 2. **地址空间统一**：程序编译时使用固定的虚拟地址，无需关心实际物理内存位置。
> 3. **按需加载 + 内存超用**：物理内存不足时，将暂时不用的页换到磁盘（swap），进程申请的虚拟空间可超过物理内存总量。

---

### Q2：页面置换算法有哪些？LRU 怎么实现？

**答题思路**：列出四种算法，重点介绍 LRU 的 O(1) 实现，提 Clock 是实际使用的近似方案。

> 常见算法：OPT（理论最优）、LRU（最近最少使用）、Clock（时钟，近似 LRU）、FIFO（先进先出，有 Belady 异常）。
>
> **LRU 精确实现**：双向链表 + 哈希表。
> - 哈希表：页号 → 链表节点，O(1) 查找。
> - 双向链表：维护访问顺序，最近访问的节点移到头部，尾部节点是最久未用的。
> - 访问页：O(1) 查哈希 → 将节点移到头部。
> - 缺页换出：O(1) 移除并返回尾部节点。
>
> **实际系统**：精确 LRU 需要在每次访问时修改链表，代价高。Linux 使用基于 Clock 思想的双链表（active list / inactive list）近似实现。

---

### Q3：malloc 底层是怎么实现的？

**答题思路**：分两层回答——用户态 glibc 的空闲链表复用，以及向 OS 申请内存的两种方式。

> `malloc` 分两层工作：
>
> **用户态（glibc ptmalloc）**：
> - 维护多个空闲链表（bins），按大小分类（fast bins、small bins、large bins 等）。
> - `malloc` 时优先从空闲链表中找合适块复用，避免频繁系统调用。
> - `free` 时将块放回对应链表，相邻空闲块会合并以减少碎片。
>
> **向 OS 申请内存**：
> - 小于 128KB：调用 `brk`/`sbrk` 扩展堆顶，内存释放后不立即归还 OS（留在堆中复用）。
> - 大于等于 128KB：调用 `mmap` 申请独立匿名映射，`free` 后调用 `munmap` 立即归还 OS。
>
> 这样设计是权衡系统调用开销与内存归还及时性的结果。

---

## 看到什么就先想到这类

| 关键词 / 场景 | 联想到 |
|---------------|--------|
| 进程间内存隔离 | 虚拟内存、页表、MMU |
| 地址翻译慢 / TLB miss | TLB、多级页表、页大小 |
| 程序访问 NULL 崩溃 | 缺页中断 → Segmentation Fault |
| 物理内存不足 | 页面置换算法、swap |
| 多进程共享库 | mmap 文件映射、共享页 |
| fork 很快 / 写时复制 | COW（Copy-On-Write）、私有映射 |
| malloc 大对象 vs 小对象 | brk vs mmap，128KB 阈值 |
| 内核分配小对象高效 | Slab 分配器 |
| 物理页框分配 | 伙伴系统（Buddy System） |
| 内存泄漏 / 碎片 | 内碎片 vs 外碎片，堆管理 |
