---
title: I/O 模型
---

# I/O 模型

## 概念

I/O 模型描述了应用程序与操作系统之间进行数据读写时的交互方式。核心问题是：**当数据还没准备好时，调用者该怎么办？数据准备好后，谁来完成从内核到用户空间的拷贝？**

一次 I/O 操作分两个阶段：
1. **数据准备阶段**：等待数据到达内核缓冲区（如网卡收到数据包）
2. **数据拷贝阶段**：将内核缓冲区的数据拷贝到用户空间

不同 I/O 模型的本质区别，就在于这两个阶段是否阻塞调用线程。

---

## 核心原理

### 1. 五种 I/O 模型（Unix 网络编程经典分类）

#### 阻塞 I/O（Blocking I/O）

调用 `read()` 后，线程挂起，直到数据准备好且拷贝完成才返回。两个阶段都阻塞。

#### 非阻塞 I/O（Non-blocking I/O）

调用 `read()` 后立即返回。若数据未就绪返回 `EAGAIN`，应用需轮询（busy-loop）不断重试。数据拷贝阶段仍阻塞。

#### I/O 多路复用（I/O Multiplexing）

用 `select` / `poll` / `epoll` 同时监听多个文件描述符。等待阶段阻塞在 `select/epoll_wait`，有描述符就绪后再调用 `read()`（拷贝阶段阻塞）。本质仍是同步 I/O，但一个线程可处理大量连接。

#### 信号驱动 I/O（Signal-driven I/O）

注册 `SIGIO` 信号处理函数，数据就绪时内核发信号通知应用，应用在信号处理函数中调用 `read()`。准备阶段非阻塞，拷贝阶段仍阻塞。实践中较少使用。

#### 异步 I/O（Asynchronous I/O，AIO）

调用 `aio_read()` 后立即返回，内核负责等待数据并完成拷贝，全部完成后通知应用。**两个阶段都不阻塞**。Linux 的 `io_uring`（5.1+）是目前最成熟的实现。

#### 五种模型对比

```mermaid
flowchart LR
    subgraph Sync["同步 I/O（数据拷贝阶段均由调用线程阻塞完成）"]
        BIO["阻塞 I/O (BIO)<br/>准备: 阻塞等待 → 拷贝: 阻塞拷贝"]
        NIO["非阻塞 I/O (NIO)<br/>准备: 轮询 EAGAIN → 拷贝: 阻塞拷贝"]
        MUX["I/O 多路复用 (select/poll/epoll)<br/>准备: 阻塞在 epoll_wait (O(k) 就绪链表) → 拷贝: 阻塞拷贝"]
        SIG["信号驱动 I/O (SIGIO)<br/>准备: 非阻塞信号通知 → 拷贝: 阻塞拷贝"]
    end

    subgraph Async["真正异步 I/O（两阶段均由内核完成，调用线程不阻塞）"]
        AIO["异步 I/O (io_uring / AIO)<br/>准备: 内核异步等待 → 拷贝: 内核完成并写入 CQE"]
    end
```

#### 同步 vs 异步的本质区别

- **同步 I/O**：数据拷贝阶段由调用线程完成（阻塞）。前四种模型均属同步 I/O。
- **异步 I/O**：数据拷贝阶段由内核完成，完成后通知应用，调用线程全程不阻塞。

> 阻塞/非阻塞描述的是**等待数据准备时**调用者的状态；同步/异步描述的是**数据拷贝**由谁完成。

---

### 2. I/O 多路复用详解

#### select

```c
int select(int nfds, fd_set *readfds, fd_set *writefds,
           fd_set *exceptfds, struct timeval *timeout);
```

- 用 `fd_set` 位图表示文件描述符集合，最大支持 **1024** 个 fd（`FD_SETSIZE`）
- 每次调用前需重新设置 `fd_set`，返回后需遍历所有 fd 判断哪个就绪
- 时间复杂度 **O(n)**，每次都把 fd 集合从用户态拷贝到内核态

#### poll

```c
int poll(struct pollfd *fds, nfds_t nfds, int timeout);
```

- 用 `pollfd` 数组替代位图，**没有 1024 上限**（受系统 `ulimit` 限制）
- 仍需遍历全部 fd，时间复杂度 **O(n)**
- 解决了 select 的 fd 上限问题，但大量连接时性能仍差

#### epoll

```c
int epoll_create(int size);                            // 创建 epoll 实例
int epoll_ctl(int epfd, int op, int fd,
              struct epoll_event *event);              // 注册/修改/删除 fd
int epoll_wait(int epfd, struct epoll_event *events,
               int maxevents, int timeout);            // 等待就绪事件
```

- 内核用**红黑树**维护监听的 fd，用**双向链表（就绪链表）**维护就绪事件
- `epoll_wait` 只遍历并返回就绪链表中的 fd，时间复杂度为 **$O(k)$**（$k$ 为本次就绪事件数，与总连接数 $n$ 无关，而非严格 $O(1)$）
- fd 信息常驻内核，无需每次重新拷贝

#### 三者对比表

| 特性 | select | poll | epoll |
|------|--------|------|-------|
| 最大连接数 | 1024（`FD_SETSIZE`） | 无硬限制 | 无硬限制（受内存限制） |
| 数据结构 | fd_set 位图 | pollfd 数组 | 红黑树 + 就绪链表 |
| 遍历效率 | O(n) | O(n) | $O(k)$（$k$ 为就绪数，与总连接数 $n$ 无关） |
| fd 拷贝 | 每次调用全量拷贝 | 每次调用全量拷贝 | 仅 epoll_ctl 时拷贝一次 |
| 触发模式 | 水平触发（LT） | 水平触发（LT） | LT 和 ET 均支持 |
| 跨平台 | 是 | 是 | 仅 Linux |

---

### 3. epoll 深入

#### 工作流程（三步）

```
epoll_create()  →  在内核创建 epoll 对象（红黑树 + 就绪链表）
      ↓
epoll_ctl()     →  向红黑树中增/删/改监听的 fd 及其事件
      ↓
epoll_wait()    →  阻塞等待；有 fd 就绪时内核将其加入就绪链表并唤醒
```

#### 水平触发（LT，Level Triggered） vs 边缘触发（ET，Edge Triggered）

| | LT（默认） | ET |
|--|------------|-----|
| 触发时机 | 只要缓冲区有数据就持续通知 | 仅在状态变化（新数据到达）时通知一次 |
| 未读完 | 下次 `epoll_wait` 继续通知 | 不再通知，必须一次性读完（循环到 `EAGAIN`） |
| 编程复杂度 | 低 | 高（需配合非阻塞 fd） |
| 适用场景 | 通用场景 | 高性能场景（Nginx） |

#### 为什么 Nginx / Redis 用 epoll

- **连接数多**：Web 服务器/缓存同时维护数万连接，select/poll 的 O(n) 遍历无法承受
- **活跃连接少**：大多数连接在某一时刻并不活跃，epoll 只返回就绪的 fd，避免无效遍历
- **零拷贝开销**：fd 注册一次后常驻内核，无需每次系统调用重新拷贝

#### 为什么 epoll 比 select/poll 快？（**资深面试 Top 1**）

::: tip 💡 「epoll 为什么快？」必须答 **3 个根本原因**，不只是"O(1) 比 O(n)"
:::

##### 原因 1：**减少 fd 集合的内核 / 用户态拷贝（最大优化）**

```
select/poll：
  ┌──────────────────────────┐
  │  用户态：fd_set[10000]     │
  │  → 每次 select() 全量拷贝 → │  ← 10000 个 fd 每次都拷贝
  │  内核态：检查每个 fd        │
  │  ← 拷贝就绪结果回用户态 ←   │
  └──────────────────────────┘

epoll：
  epoll_create() → 内核创建红黑树（一次性）
  epoll_ctl()    → 向红黑树注册 fd（只在 add/del 时拷贝单个 fd）
  epoll_wait()   → 内核**只**拷贝就绪的 fd 给用户（最多 maxevents 个）
```

**当连接总数 $n$ 很大而活跃就绪数 $k \ll n$ 时**，拷贝量差距会非常悬殊。

##### 原因 2：**$O(k)$ 事件通知 vs $O(n)$ 全量轮询**

```
select/poll：
  内核需要遍历所有 fd 检查谁就绪 → O(n)
  即使 10000 个 fd 只有 1 个就绪，也要扫 10000 次

epoll：
  内核为每个 fd 注册回调函数 → 数据到达时自动加入就绪链表
  epoll_wait 只需取出就绪链表中的事件 → O(k)（k 为就绪数）
  扫描开销与总连接数 n 解耦
```

**典型优势场景**：万级以上长连接且同时活跃比例较低（绝大多数连接处于等待态）时，epoll 相对 select/poll 优势最明显。

##### 原因 3：**事件驱动 + 红黑树 vs 线性扫描**

| 数据结构 | select | poll | **epoll** |
|---------|--------|------|-----------|
| fd 存储 | `fd_set`（**位图，1024 上限**）| `pollfd[]` 数组 | **红黑树**（O(log n) 增删改） |
| 就绪追踪 | 无（每次扫全部）| 无 | **就绪链表**（双向链表） |
| 监听数量上限 | 1024 | 无（系统限制） | **无硬限制**（受内存） |

##### 核心机制归纳与条件变化追问

epoll 的核心优势建立在**“连接多、活跃少、fd 集合相对稳定”**三个前提上（内核态持久化红黑树省去全量拷贝、回调机制把 `epoll_wait` 从 $O(n)$ 降到 $O(k)$、突破 1024 上限并支持 ET）。

**条件变化追问：**
- **如果 1 万个连接几乎同时全部活跃（$k \approx n$），epoll 还一定大幅领先 poll 吗？** 优势会显著收窄。此时 `epoll_wait` 的 $O(k)$ 趋近于 $O(n)$，且如果连接极短、频繁建立和关闭，反复执行 `epoll_ctl` 的红黑树增删与系统调用开销反而可能抵消一部分收益。
- **为什么 ET（边缘触发）必须配合非阻塞 fd 并循环读到 `EAGAIN`？** 因为 ET 只在缓冲区状态变化时通知一次，若一次没读完且不再来新数据，剩余字节会一直滞留内核缓冲区；而若用阻塞 fd 循环读，读空后会直接卡死整个事件循环线程。

#### 附：epoll 还不够时——io_uring（Linux 5.1+）

详见 [io_uring 深度](#io-uring-深度解析) —— 比 epoll 又快一档（零拷贝 + 批量提交 + 异步真正完成）。

---

### 4. 零拷贝（Zero-Copy）

```mermaid
flowchart LR
    subgraph Trad["传统 read + write（4 次拷贝: 2 DMA + 2 CPU，4 次切换）"]
        T1["磁盘"] -->|"DMA"| T2["内核 Page Cache"]
        T2 -->|"CPU 拷贝 (read)"| T3["用户缓冲区"]
        T3 -->|"CPU 拷贝 (write)"| T4["Socket 发送缓冲"]
        T4 -->|"DMA"| T5["网卡 NIC"]
    end

    subgraph Mmap["mmap + write（3 次拷贝: 2 DMA + 1 CPU，4 次切换）"]
        M1["磁盘"] -->|"DMA"| M2["Page Cache ↔ 用户态共享映射"]
        M2 -->|"CPU 拷贝 (write)"| M3["Socket 发送缓冲"]
        M3 -->|"DMA"| M4["网卡 NIC"]
    end

    subgraph Sendfile["sendfile + DMA Gather（2 次拷贝: 2 DMA + 0 CPU，2 次切换）"]
        S1["磁盘"] -->|"DMA"| S2["内核 Page Cache"]
        S2 -->|"仅传描述符(地址+长度)给 Socket"| S3["DMA Gather 直传网卡 NIC"]
    end

    subgraph Uring["io_uring 异步环（批量提交 + 内核异步完成）"]
        U1["用户态写 SQE / 读 CQE"] <-->|"mmap 无锁共享 SQ/CQ 双环"| U2["内核异步执行 (可选 SQPOLL / SEND_ZC)"]
    end
```

#### 传统 I/O vs mmap vs sendfile 核心调用

```c
// mmap + write：内核读缓冲区映射到用户空间（省去一次 CPU 拷贝）
void *buf = mmap(fd, ...);
write(socket_fd, buf, len);

// sendfile（Linux 2.4+ 配合网卡 DMA scatter-gather，0 次 CPU 拷贝）
sendfile(socket_fd, file_fd, offset, count);
```

#### 零拷贝对比表

| 方式 | CPU 拷贝 | DMA 拷贝 | 上下文切换 | 说明 |
|------|---------|---------|-----------|------|
| 传统 read+write | 2 | 2 | 4 | 基线 |
| mmap+write | 1 | 2 | 4 | 减少一次 CPU 拷贝 |
| sendfile（旧） | 1 | 2 | 2 | 无用户态参与 |
| sendfile（Linux 2.4+） | 0 | 2 | 2 | DMA gather，真正零 CPU 拷贝 |

#### 应用场景

- **Kafka**：消费者拉取消息时用 `sendfile` 将日志文件数据直接发到网络，吞吐量极高
- **Nginx**：静态文件服务启用 `sendfile on`，大文件传输零 CPU 拷贝
- **Java NIO**：`FileChannel.transferTo()` 底层调用 `sendfile`

---

### 5. Reactor 模式

Reactor 是基于 I/O 多路复用的事件驱动设计模式：用一个或多个线程监听事件，将就绪的 I/O 事件分发给对应的 Handler 处理。

#### 单 Reactor 单线程（Redis 6.0 之前）

```
                  ┌─────────────────────────────┐
客户端连接 ──────→ │  Reactor（select/epoll）     │
                  │  ├─ Acceptor（新连接）        │
                  │  └─ Handler（读/业务/写）     │
                  └─────────────────────────────┘
                        （单线程处理一切）
```

- 优点：无锁，模型简单
- 缺点：Handler 阻塞会拖慢整个服务；无法利用多核
- 适用：Redis（业务逻辑本身是纯内存操作，极快）

#### 单 Reactor 多线程

```
                  ┌─────────────────────────────────────────┐
客户端连接 ──────→ │  Reactor（主线程）                       │
                  │  ├─ Acceptor                            │
                  │  └─ Handler（读/写）                    │
                  │       ↕ 分发业务                        │
                  │  Thread Pool（业务逻辑多线程处理）        │
                  └─────────────────────────────────────────┘
```

- 优点：业务逻辑并行，利用多核
- 缺点：单 Reactor 仍是瓶颈（accept + I/O 在同一线程）

#### 主从 Reactor 多线程（Netty、Nginx worker 进程）

```
                  ┌──────────────────────────────────────────────────┐
客户端连接 ──────→ │  Main Reactor（主线程）                           │
                  │  └─ Acceptor（只负责 accept 新连接）              │
                  │         ↓ 注册到 Sub Reactor                     │
                  │  Sub Reactor 1  Sub Reactor 2  Sub Reactor N     │
                  │  （各自的 epoll，负责 I/O 读写）                   │
                  │         ↓                                        │
                  │  Thread Pool（业务逻辑处理）                      │
                  └──────────────────────────────────────────────────┘
```

- 优点：接受连接和 I/O 处理分离，充分利用多核，性能最佳
- 缺点：实现复杂
- 代表：Netty（Boss Group + Worker Group）、Nginx（master + worker）

---

## Netty 实战深度 — 必背追问

**面试必考"**为什么用 Netty 而不直接用 NIO**"**——能答出 4 大底层优势 + 经典坑，直接证明实战经验。

### Netty 核心组件 5 件套

```java
EventLoopGroup boss = new NioEventLoopGroup(1);        // ① Main Reactor
EventLoopGroup worker = new NioEventLoopGroup();        // ② Sub Reactor（默认 CPU*2）

ServerBootstrap b = new ServerBootstrap();
b.group(boss, worker)
 .channel(NioServerSocketChannel.class)                 // ③ Channel 抽象
 .childHandler(new ChannelInitializer<SocketChannel>() {
     protected void initChannel(SocketChannel ch) {
         ChannelPipeline p = ch.pipeline();              // ④ Pipeline 责任链
         p.addLast(new LengthFieldBasedFrameDecoder(...)); // ⑤ Codec
         p.addLast(new BusinessHandler());
     }
 });
```

| 组件 | 角色 | 关键设计 |
|------|------|---------|
| **EventLoop** | 单线程绑定 Channel | **同一 Channel 的所有事件由同一线程处理 → 无锁** |
| **Channel** | 网络连接抽象 | NioSocketChannel / EpollSocketChannel / KQueueChannel |
| **Pipeline** | 责任链 | 双向链表，入站从 head→tail，出站从 tail→head |
| **ChannelHandler** | 事件处理器 | Inbound / Outbound 分离 |
| **ByteBuf** | 字节缓冲 | **读写双指针 + 引用计数 + 池化** |

### Netty 4 大底层优势

#### 优势 1：零拷贝（Zero-Copy）— 5 个层面

| 层面 | 实现 | 节省 |
|------|------|------|
| **OS 层：sendfile / mmap** | `FileRegion` 用 `transferTo` | 用户态↔内核态拷贝 |
| **ByteBuf 切片** | `slice()` / `duplicate()` 共享底层数组 | 数据拷贝 |
| **CompositeByteBuf** | 逻辑合并多个 Buf，不真复制 | 合包拷贝 |
| **DirectByteBuf** | 直接内存，绕过 JVM 堆 | JVM→Native 拷贝 |
| **池化 PooledByteBufAllocator** | jemalloc 风格的内存池 | 频繁分配/GC |

```java
// CompositeByteBuf 合并 header + body 不复制
CompositeByteBuf composite = Unpooled.compositeBuffer();
composite.addComponents(true, header, body);   // ★ 逻辑合并

// FileRegion 用零拷贝发送大文件
ctx.write(new DefaultFileRegion(file.getChannel(), 0, file.length()));
```

#### 优势 2：内存池（PooledByteBufAllocator）

**问题**：每次 New ByteBuf → 频繁 GC，DirectBuffer 还要进系统调用申请直接内存。

**Netty 4.1+ 默认池化**：基于 jemalloc 的 PoolArena → PoolChunk(16MB) → PoolPage(8KB) → PoolSubpage 四级管理，分配 O(1)。

```java
// 默认配置（4.1+）
-Dio.netty.allocator.type=pooled

// 申请池化 ByteBuf
ByteBuf buf = ctx.alloc().directBuffer(1024);
try {
    // ... 使用
} finally {
    buf.release();   // ★ 必须释放，否则内存泄漏！
}
```

::: warning ⚠️ ByteBuf 引用计数释放责任（取决于 Handler 类型与传递链）

> Netty `ByteBuf` 是**引用计数**对象（`ReferenceCounted`），核心原则是**“谁最后持有/消费，谁负责释放”**，不能笼统理解为“统一由最后一个 handler 释放”：
> - **入站（Inbound）消息**：如果自定义 handler 继承 `ChannelInboundHandlerAdapter` 且**没有**通过 `ctx.fireChannelRead(msg)` 继续向后传递，则必须自行调用 `ReferenceCountUtil.release(msg)`；如果继承 `SimpleChannelInboundHandler<T>`（默认 `autoRelease=true`），框架会在 `channelRead0` 返回后自动释放（若需异步传递到业务线程池，须先 `retain()` 或关闭 `autoRelease`）；若一直透传到 `TailContext` 未被消费，则由 `TailContext` 兜底释放并告警。
> - **出站（Outbound）消息**：调用 `ctx.write(msg)` 会把缓冲所有权移交出站链路，正常由 `HeadContext` 写出后释放；如果中途某个出站 handler 拦截转换或丢弃了原消息而未继续 `ctx.write`，则需自行释放原 `ByteBuf`。
>
> **排查**：测试/压测环境加 `-Dio.netty.leakDetection.level=PARANOID` 打开泄漏检测。

:::

#### 优势 3：高效线程模型（无锁串行化）

**核心设计**：**同一 Channel 的所有事件保证由同一个 EventLoop 线程处理**，业务 handler 内部**无需加锁**。

```
Channel-1 ──绑定──→ EventLoop-1 ──┐
Channel-2 ──绑定──→ EventLoop-2  ├─→ NioEventLoopGroup(Worker)
Channel-3 ──绑定──→ EventLoop-1 ──┘  (一个 EventLoop 可处理多个 Channel)
```

| Group | 推荐线程数 |
|-------|---------|
| **boss**（Main Reactor）| `1`（HTTP 单端口监听够用）|
| **worker**（Sub Reactor）| `CPU * 2`（默认）|
| **业务 EventExecutor**（耗时业务）| 独立 `DefaultEventExecutorGroup` |

::: tip 💡 业务为什么要拆出独立线程池

> 耗时业务（DB / RPC）放在 worker EventLoop 里执行 → **阻塞 I/O 线程** → 其他 Channel 全部卡住。必须 `pipeline.addLast(businessExecutor, handler)` 把业务下沉到独立线程池。

:::

#### 优势 4：编解码框架 — 解决拆包粘包

**面试 Top 题**："TCP 拆包粘包怎么解决？"——Netty 提供 5 个 Decoder 解决：

| Decoder | 用途 | 适用协议 |
|---------|------|---------|
| **FixedLengthFrameDecoder** | 固定长度切包 | 定长协议（如登录消息）|
| **LineBasedFrameDecoder** | 按 `\n` 切包 | 文本协议（HTTP、Redis）|
| **DelimiterBasedFrameDecoder** | 自定义分隔符 | 自定义文本协议 |
| **LengthFieldBasedFrameDecoder** | **长度字段 + 消息体**（★ 最常用）| TLV 二进制协议（Dubbo、RocketMQ）|
| **HttpRequestDecoder** | HTTP 报文解码 | HTTP 服务 |

```java
// 自定义协议: [4 字节长度][消息体]
pipeline.addLast(new LengthFieldBasedFrameDecoder(
    1024 * 1024,  // maxFrameLength
    0,            // lengthFieldOffset
    4,            // lengthFieldLength
    0,            // lengthAdjustment
    4             // initialBytesToStrip（跳过长度头）
));
pipeline.addLast(new ProtobufDecoder(MyMessage.getDefaultInstance()));
```

### Netty 实战 5 大坑（必背）

| 坑 | 后果 | 解决 |
|----|------|------|
| **ByteBuf 没 release** | DirectMemory OOM | finally 释放 + leakDetection=PARANOID |
| **业务在 EventLoop 跑** | 卡住 I/O 线程 | `addLast(businessExecutor, handler)` |
| **没处理拆包粘包** | 消息错位 | 用 LengthFieldBasedFrameDecoder |
| **boss 线程数过多** | 浪费（单端口只有 1 个监听 socket）| boss=1 |
| **writeAndFlush 不加 future 监听** | 写失败不知道 | 加 `ChannelFutureListener` |

### Netty vs 原生 NIO 对比速查

| 维度 | 原生 Java NIO | Netty |
|------|-------------|-------|
| **epoll bug**（CPU 100%）| 需手动重建 Selector | **自动重建** |
| **零拷贝** | 仅 transferTo | **5 层零拷贝** |
| **内存管理** | 手动管理 ByteBuffer | **池化 + 引用计数** |
| **拆包粘包** | 自己写 | **5 种 Decoder 开箱即用** |
| **协议支持** | 都自己写 | **HTTP/HTTPS/WebSocket/SMTP/MQTT/Redis** 全有 |
| **API 易用度** | 复杂 | 责任链 + Future/Promise |

### 核心取舍与条件变化追问

相比手写原生 Java NIO，Netty 的工程价值集中在四个方面：规避 Linux 旧版 NIO Selector 空轮询 Bug、多层次内存/缓冲优化（池化 `PooledByteBufAllocator`、`CompositeByteBuf`/`slice`、`FileRegion`）、`Channel` 绑定单 `EventLoop` 的无锁串行事件模型，以及内置编解码器与协议栈。

**条件变化追问：**
- **如果在 `SimpleChannelInboundHandler.channelRead0()` 里直接把 `ByteBuf` 丢给异步业务线程池，会发生什么？** `SimpleChannelInboundHandler` 默认在 `channelRead0()` 返回后立即 `release()`，业务线程拿到时可能触发 `IllegalReferenceCountException` 或读到已被复用污染的内存；应在提交前完成反序列化，或显式 `retain()` 并在业务线程 `finally` 中 `release()`。
- **为什么不能在 Netty 的 worker `EventLoop` 里直接同步调用 JDBC 或慢 RPC？** 一个 worker `EventLoop` 通常承载成百上千个 `Channel`，一旦阻塞，该 `EventLoop` 上所有其他连接的读写都会停滞；耗时阻塞操作应下沉到独立业务线程池或改为异步非阻塞客户端。

---

## io_uring 深度解析

`io_uring` 是 Linux 5.1（2019）引入的**异步 I/O 框架**，在数据库、存储引擎与高性能网络网关中被广泛讨论。

### 为什么需要 io_uring？epoll 还不够吗？

| 痛点（epoll）| 解决（io_uring）|
|-----------|-------------|
| 每次 I/O 操作都要系统调用 | **批量提交**，N 次操作合并为一次 syscall |
| 是 I/O 多路复用（**等待**就绪），不是真异步 | **真正异步**——内核完成读写后写入完成队列 |
| 常规磁盘文件 I/O 不适用 epoll | **统一覆盖**网络 + 磁盘 + 文件 |
| 常规 read/write 每次需锁定用户页并拷贝 | 配合 **Registered Buffers** 减少每 I/O 映射开销；真正零拷贝需显式使用 `SEND_ZC` 等零拷贝操作 |
| 高频提交频繁陷入内核 | **SQPOLL 模式**：内核线程轮询 SQ，在持续有负载且轮询线程未休眠时可大幅减少提交 syscall |

### SQ/CQ 双环形队列架构

io_uring 的核心数据结构是**共享内存中的两个无锁环形队列**：

```
┌─────────────────────────────────────────────────┐
│              用户态应用程序                       │
│  写入 SQE             读取 CQE                   │
│    ↓                    ↑                       │
│  ┌──────┐  共享 mmap   ┌──────┐                 │
│  │  SQ  │ ←──────────→ │  CQ  │                 │
│  │ 提交 │              │ 完成 │                 │
│  │ 队列 │              │ 队列 │                 │
│  └──────┘              └──────┘                 │
│    ↓                    ↑                       │
└─────────────────────────────────────────────────┘
       ↓                    ↑
┌─────────────────────────────────────────────────┐
│             Linux 内核                          │
│  消费 SQE → 异步执行 I/O → 写入 CQE             │
└─────────────────────────────────────────────────┘
```

- **SQE（Submission Queue Entry）**：应用提交的 I/O 请求（读 / 写 / accept / send 等多种异步操作）
- **CQE（Completion Queue Entry）**：内核完成后的结果
- **共享内存**：减少用户态与内核态传递请求描述符的拷贝
- **无锁设计**：通过 head/tail 索引实现单生产者-单消费者环形队列

### 三大核心特性与真实边界

#### ① Batched Submission：N 操作 1 次 syscall

```c
// 传统 epoll：100 个 read 需要 100 次系统调用
for (int i = 0; i < 100; i++) read(fds[i], bufs[i], size);

// io_uring：100 个 read 准备好后，1 次 io_uring_enter() 全部提交
for (int i = 0; i < 100; i++) {
    sqe = io_uring_get_sqe(ring);
    io_uring_prep_read(sqe, fds[i], bufs[i], size, 0);
}
io_uring_submit(ring);   // 一次系统调用批量提交
```

**收益与前提**：显著摊薄系统调用开销；对高频小 I/O 或大量短连接场景收益明显，而若业务本身瓶颈在后端计算或慢网络往返，提升会相对有限。

#### ② SQPOLL：内核轮询模式（并非任何场景“绝对零 syscall”）

启用 `IORING_SETUP_SQPOLL` 后，内核会启动专用线程轮询 SQ 队列：

```
持续高负载时：应用写 SQE → 内核线程直接轮询消费（提交侧免 syscall）
空闲超时后：内核线程进入休眠并置 IORING_SQ_NEED_WAKEUP → 应用必须调用 io_uring_enter() 唤醒！
```

- **并非任何场景零 syscall**：空闲超过 `sq_thread_idle` 后内核轮询线程会休眠，再次提交或需要等待完成事件时仍会触发 `io_uring_enter()`；
- **代价**：持续高负载下需要占用独立 CPU 核空转，且早期内核版本曾有较高权限要求（现代内核虽放宽了非特权限制，但在容器环境中常受 seccomp 策略限制）。

#### ③ Registered Buffers / Files：消除重复映射开销（不等于自动零拷贝）

- `IORING_REGISTER_BUFFERS` 预先将用户态缓冲区映射并固定（pin）到内核，避免每次读写都重复执行 `get_user_pages()` 与地址查表；`IORING_REGISTER_FILES` 预先注册 fd 表以跳过每次 I/O 的文件表引用计数开销。
- **重要澄清**：**Registered Buffers 并不等价于自动零拷贝**——内核与设备或页缓存之间仍可能存在数据拷贝。真正减少网络发送拷贝需要使用专门的零拷贝操作（如 Linux 6.0+ 的 `IORING_OP_SEND_ZC` / `IORING_OP_SENDMSG_ZC`），且应用必须等待额外的通知 CQE 确认 NIC 发送完毕后才能复用缓冲区。

### io_uring vs epoll 决策表

| 场景 | 推荐 | 原因 |
|------|------|------|
| **常规 Web / RPC 服务** | epoll 即可 | 成熟稳定、容器 seccomp 默认放行、跨内核兼容好 |
| **高 IOPS 存储 / 数据库引擎** | **io_uring 优势显著** | 真正异步文件/磁盘 I/O，弥补 epoll 不能处理普通磁盘文件的短板 |
| **系统调用成为瓶颈的高吞吐网络网关** | 评估 io_uring（批量提交，按需评估 SQPOLL） | 摊薄高频 syscall 开销 |
| **受限容器环境 / 旧内核 / 跨平台** | epoll / kqueue / IOCP | 部分云容器默认禁用 `io_uring` syscall，旧内核不支持 |

### 生产应用举例

| 项目 | 用法 | 主要动机 |
|------|------|------|
| **Cloudflare** | 边缘服务/存储探索 io_uring | 减少高频 I/O 的系统调用与上下文切换开销 |
| **ScyllaDB** | 异步存储 I/O（搭配 Seastar） | 统一高效驱动 NVMe 异步磁盘 I/O |
| **PostgreSQL 18+** | 引入原生异步 I/O 框架（支持 `io_method = io_uring`） | 提升顺序读/预读等磁盘 I/O 并发能力 |
| **Tokio**（Rust）| `tokio-uring` 运行时 | 提供原生异步文件与网络 I/O |
| **Netty** | `io_uring` transport 传输层 | 作为 epoll 之外的新传输选项 |

### Linux 6.x 关键演进

- **6.0**：支持 multishot（一次提交持续接收多个完成事件，如 `accept`/`recv`）与零拷贝发送 `SEND_ZC`
- **6.5+**：持续优化网络零拷贝与调度开销
- **安全治理**：由于历史内核漏洞多集中在 `io_uring` 子系统，许多云厂商与 Docker 默认 seccomp profile 对 `io_uring` 保持谨慎或默认禁用，生产开启需核对内核补丁级别与安全策略

### epoll vs io_uring 条件变化追问

- **同样是高并发网络服务，什么情况下把 epoll 换成 io_uring 收益最大，什么情况下几乎没收益？** 当单核每秒处理海量短小收发请求、profile 显示 `sy`（内核态系统调用占比）很高，或者需要同时做高并发异步磁盘文件 I/O（数据库、缓存落盘）时，io_uring 收益明显；如果瓶颈在 TLS 计算、JSON 序列化、锁竞争或下游 RPC 等待，换 io_uring 几乎不会改善端到端延迟。
- **开启 `IORING_REGISTER_BUFFERS` 之后，还需要关心零拷贝吗？** 需要区分。前者只省去了每次 I/O 重复固定用户态内存页的开销，不自动消除内核数据拷贝；若需要发送路径零拷贝，需显式采用 `SEND_ZC` 并正确管理缓冲区生命周期直到通知 CQE 返回。

---

## 面试常问 & 怎么答

**Q1：select、poll、epoll 的区别？**

> 三点抓住：fd 上限、数据结构、遍历效率。
>
> select 用位图，最多 1024 个 fd，每次调用需重置并全量拷贝到内核，O(n) 遍历。poll 用数组解决了上限问题，但仍是 O(n) 遍历。epoll 用红黑树维护监听 fd、就绪链表存就绪事件，fd 只注册一次，`epoll_wait` 直接返回就绪 fd，复杂度为 $O(k)$（$k$ 为就绪事件数，与总连接数 $n$ 无关），且支持边缘触发（ET）。大量长连接且活跃比例不高时，epoll 优势非常明显。

**Q2：什么是零拷贝？Kafka 为什么用 sendfile？**

> 零拷贝是指减少或消除数据在内核/用户空间之间的 CPU 拷贝。传统 read+write 需要 2 次 CPU 拷贝和 4 次上下文切换。`sendfile` 让内核直接将文件数据通过 DMA 发到网卡，Linux 2.4+（配合网卡 scatter-gather）实现了 0 次 CPU 拷贝、2 次上下文切换。
>
> Kafka 的消费者拉取消息本质是读磁盘日志文件直接写到网络 socket（无需在用户态修改消息体），正好契合 `sendfile`；它大幅降低了 CPU 拷贝开销和上下文切换，是 Kafka 高吞吐文件传输的重要底层机制之一（注：若开启 broker 端 TLS 加密等需要内核/用户态改写数据的路径，则无法走经典明文 `sendfile`，需依赖 kTLS 或回退拷贝路径）。

**Q3：阻塞/非阻塞 和 同步/异步 有什么区别？**

> 两组概念描述的维度不同。
>
> - **阻塞/非阻塞**：描述调用者在**等待数据准备**时是否挂起线程。阻塞就是傻等，非阻塞就是立刻返回 EAGAIN 自己轮询。
> - **同步/异步**：描述**数据拷贝**（从内核到用户空间）由谁完成。同步 I/O 中调用者必须亲自完成拷贝（会阻塞在拷贝阶段）；异步 I/O 中内核完成拷贝后再通知调用者，调用者全程不阻塞。
>
> 因此，非阻塞 I/O 仍是同步的（拷贝阶段阻塞），只有 AIO（如 io_uring）才是真正的异步 I/O。

---

## 看到什么就先想到这类

| 关键词 | 联想方向 |
|--------|---------|
| C10K 问题、高并发连接 | epoll + 非阻塞 I/O + Reactor 模式 |
| Nginx/Redis 为什么快 | epoll（$O(k)$ 就绪事件通知）+ Reactor / 零拷贝 |
| Kafka 高吞吐 | sendfile 零拷贝 + 顺序写磁盘 |
| ET 模式、边缘触发 | 必须一次读完（循环到 EAGAIN），需配合非阻塞 fd |
| Java NIO / Netty | I/O 多路复用 + 主从 Reactor 多线程模型 |
| io_uring | Linux 5.1+，真正的异步 I/O，两阶段均不阻塞 |
| mmap | 用户态直接访问内核缓冲区映射，减少一次 CPU 拷贝，也用于共享内存 IPC |
| DMA | 硬件直接内存访问，不占用 CPU，I/O 拷贝的底层机制 |
