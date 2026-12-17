---
title: 操作系统
---

# 操作系统

本章覆盖操作系统核心原理，按 **进程与并发 / 内存与存储 / I/O 与系统调用 / 虚拟化与容器** 四大板块组织，系统梳理后端与基础架构面试高频问题。

## 知识地图 {#分类地图}

### 进程与并发

| 主题 | 概念 | 核心知识点 |
|------|------|------|
| [进程与线程](./process-and-thread) | 操作系统的执行单元与并发模型 | 进程状态、进程 vs 线程、上下文切换、IPC、死锁 |
| [CPU 调度](./cpu-scheduling) | 进程调度算法与 Linux 实现 | FCFS/SJF/RR/MLFQ、Linux CFS/EEVDF、优先级反转 |
| [🔥 同步与锁原理](./synchronization) | 锁的底层实现与无锁编程 | CAS、内存屏障、自旋锁、futex、读写锁、RCU、信号量 |

### 内存与存储

| 主题 | 概念 | 核心知识点 |
|------|------|------|
| [内存管理](./memory-management) | 虚拟内存与物理内存的映射管理 | 虚拟内存、分页/分段、TLB、页面置换、mmap、malloc、NUMA、HugePage、OOM |
| [文件系统](./file-system) | 磁盘数据组织与文件管理 | inode、硬链接/软链接、文件描述符、磁盘调度、Page Cache |

### I/O 与系统调用

| 主题 | 概念 | 核心知识点 |
|------|------|------|
| [I/O 模型](./io-model) | 五种 I/O 模型与高性能网络编程 | 阻塞/非阻塞、select/poll/epoll、零拷贝、Reactor、io_uring、Netty |
| [系统调用与中断](./syscall-interrupt) | 用户态/内核态切换与中断机制 | Ring 0/3、syscall、vDSO、硬中断/软中断、上下半部、NAPI |
| [eBPF 与现代 Linux 观测加速](./ebpf-observability) | 内核沙箱可编程与无侵入观测 | Verifier / JIT / BPF Maps / CO-RE、kprobe/tracepoint/XDP、On/Off-CPU 火焰图 |

### 虚拟化与容器

| 主题 | 概念 | 核心知识点 |
|------|------|------|
| [🔥 容器隔离原理](./containers-and-isolation) | 容器的内核实现机制 | Namespace、cgroup v2、Capabilities、seccomp、OverlayFS |

## 推荐阅读顺序 {#建议顺序}

1. **建立并发执行模型**：先读 [进程与线程](./process-and-thread) 与 [CPU 调度](./cpu-scheduling)，厘清上下文切换、IPC、死锁与 CFS/EEVDF 调度。
2. **打通底层同步基石**：接着读 [同步与锁原理](./synchronization)，把 CAS、内存屏障、futex 与 RCU 串到语言级锁实现上。
3. **攻克最高频考点**：随后精读 [内存管理](./memory-management) 与 [I/O 模型](./io-model)，吃透虚拟内存/OOM 与 epoll/零拷贝/io_uring。
4. **补全内核边界与生产形态**：最后看 [系统调用与中断](./syscall-interrupt)、[文件系统](./file-system) 与 [容器隔离原理](./containers-and-isolation)，把单机内核机制映射到容器与线上排障。

## 反例自测入口

读完任意专题后，试着脱离正文回答下面 6 个线上反例——答不上来的地方直接点进对应页面精读：

- **高核数自旋反而更慢**：为什么把互斥锁全换成自旋锁后，CPU 100% 但系统吞吐反而骤降？ → [同步与锁原理](./synchronization)
- **还有空余内存却被 OOM Killer 干掉**：为什么宿主机还有可用内存，容器内进程却突然退出（Exit 137）？ → [内存管理](./memory-management) · [容器隔离原理](./containers-and-isolation)
- **CPU 利用率不高但 P99 飙升**：为什么容器 CPU 均值只有 40%，业务接口却频繁出现百毫秒长尾（CFS Throttling）？ → [CPU 调度](./cpu-scheduling) · [容器隔离原理](./containers-and-isolation)
- **换了 `epoll` ET 或零拷贝却踩坑**：`epoll` 边缘触发（ET）漏读或饿死怎么发生的？`sendfile` 在什么场景下根本“零”不了？ → [I/O 模型](./io-model)
- **删了 50GB 日志磁盘却没释放**：为什么 `rm` 掉大日志文件后 `df -h` 使用率依然 100%？ → [文件系统](./file-system)
- **同样像“系统调用”开销差十倍**：为什么高频调用 `gettimeofday`/`clock_gettime` 几乎不陷入内核，而 `read`/`write` 却有明显上下文切换代价？ → [系统调用与中断](./syscall-interrupt)
