---
title: Java 并发工具、线程池与虚拟线程
---

# Java 并发工具、线程池与虚拟线程

<span class="dig-tag dig-tag--category">编程语言</span>
<span class="dig-tag dig-tag--hard">高级</span>
<span class="dig-tag dig-tag--hot">高频</span>

> **系列导航**：本页为 Java 并发下篇，聚焦线程池、并发容器、协作同步器、异步编排、虚拟线程与高并发限流实战。底层 JMM、`volatile`、`synchronized` 锁升级、CAS/ABA、AQS/`StampedLock` 与 `ThreadLocal` 原理请先阅读上篇 [Java 并发原理（JMM、锁与 AQS）](./java-concurrency)。

::: tip 💡 核心要点
生产并发系统的稳定性取决于**资源边界与背压设计**：理解 `ThreadPoolExecutor` 的任务调度路径与有界队列、`ForkJoinPool` 的工作窃取与 `commonPool` 隔离、并发容器与协作同步器的适用边界、虚拟线程下的 `Semaphore` 限流与 Pinning 避坑，以及 Disruptor / Caffeine / 分布式令牌桶的工程选型。
:::

## ThreadPoolExecutor 任务调度总览

```mermaid
flowchart TD
    S["提交任务 submit / execute"] --> C1{"当前线程数小于 corePoolSize?"}
    C1 -->|"是"| A1["创建核心线程直接执行"]
    C1 -->|"否"| C2{"workQueue 未满?"}
    C2 -->|"是"| A2["任务进入阻塞队列等待"]
    C2 -->|"否"| C3{"当前线程数小于 maximumPoolSize?"}
    C3 -->|"是"| A3["创建非核心线程执行<br/>空闲超时 keepAliveTime 后回收"]
    C3 -->|"否"| A4["触发 RejectedExecutionHandler<br/>Abort / CallerRuns / Discard / DiscardOldest"]
```

---

## 线程池（ThreadPoolExecutor）

### 7 个核心参数

```java
new ThreadPoolExecutor(
    int corePoolSize,         // 1. 核心线程数，默认即使空闲也不销毁
    int maximumPoolSize,      // 2. 最大线程数（核心线程 + 非核心线程上限）
    long keepAliveTime,       // 3. 非核心线程空闲存活时间
    TimeUnit unit,            // 4. keepAliveTime 的时间单位
    BlockingQueue<Runnable> workQueue,    // 5. 任务等待队列
    ThreadFactory threadFactory,         // 6. 创建线程的工厂（建议命名便于排查）
    RejectedExecutionHandler handler     // 7. 拒绝策略（队列满且线程数已达最大时触发）
);
```

### 4 种拒绝策略

| 策略 | 行为 | 适用场景 |
|------|------|---------|
| `AbortPolicy`（默认） | 抛出 `RejectedExecutionException` | 需要感知拒绝并做熔断/告警的场景 |
| `CallerRunsPolicy` | 由提交任务的线程自己执行 | 减缓提交速度、提供自然背压（注意勿用于 Netty EventLoop 等 I/O 线程） |
| `DiscardPolicy` | 静默丢弃新任务 | 允许丢任务、不关心结果（如非关键埋点） |
| `DiscardOldestPolicy` | 丢弃队列中最老的任务，再尝试提交 | 希望优先保留最新状态 |

### 为什么不推荐 Executors 工厂方法？

```java
// 危险！workQueue 是无界的 LinkedBlockingQueue（容量 Integer.MAX_VALUE）
// 大量任务堆积 → 堆 OOM，且 maximumPoolSize 形同虚设
ExecutorService pool1 = Executors.newFixedThreadPool(10);

// 危险！maximumPoolSize 是 Integer.MAX_VALUE
// 瞬间创建大量线程 → 栈内存/系统线程数耗尽 OOM
ExecutorService pool2 = Executors.newCachedThreadPool();

// 推荐：手动创建，明确有界队列、可识别线程名与拒绝策略
ExecutorService pool = new ThreadPoolExecutor(
    4, 8,
    60L, TimeUnit.SECONDS,
    new ArrayBlockingQueue<>(200),  // 有界队列
    new ThreadFactoryBuilder().setNameFormat("biz-pool-%d").build(),
    new ThreadPoolExecutor.CallerRunsPolicy()
);
```

### 参数调优与低延迟变体

- **CPU 密集型**：线程数接近 `CPU 核数 + 1`，减少上下文切换。
- **I/O 密集型**：可按 `CPU 核数 × (1 + 等待时间 / 计算时间)` 作为起点，再通过压测结合下游 DB/RPC 承载能力微调。
- **动态调参与 Tomcat `TaskQueue`**：标准 `ThreadPoolExecutor` 是“核心满 → 入队 → 队列满才扩非核心线程”，在低延迟 I/O 场景中可能导致请求在长队列里排队拖高 P99；Tomcat 通过定制 `TaskQueue` 改写为“未达 `maximumPoolSize` 时优先扩容线程，达到上限后再入队”。

---

### ForkJoinPool：CPU 密集型并行计算

`ForkJoinPool` 是 JDK 7 引入的分治并行线程池，**`parallelStream()` 和 `CompletableFuture` 的默认线程池**都是全局共享的 `ForkJoinPool.commonPool()`。

#### 工作窃取（Work-Stealing）核心思想

```
线程 1 的双端队列: [T1, T2, T3, T4]    （本线程从队尾 push/pop，LIFO）
线程 2 的双端队列: [T5, T6]             （处理完了）
                        ↓
线程 2 从线程 1 的队头偷一个: 偷走 T1（FIFO，减少竞争）
                        ↓
减少线程闲置，比单全局队列利用率更高
```

#### vs ThreadPoolExecutor

| 维度 | `ThreadPoolExecutor` | `ForkJoinPool` |
|------|---------------------|---------------|
| **任务队列** | 一个全局队列 | **每个线程独立双端队列 + 工作窃取** |
| **适用任务** | I/O 密集、独立任务 | **CPU 密集、可递归分治的任务** |
| **任务粒度** | 中等 | 越细越好（递归拆分） |
| **典型场景** | Web 请求处理、异步 RPC | 大数组计算、归并排序、本地批量计算 |

#### parallelStream 的陷阱

```java
// ❌ 错误：用 commonPool 跑慢 I/O，会拖累整个 JVM 的异步与并行任务
list.parallelStream().forEach(this::callRemoteApi);

// ✅ 正确：传入独立 ForkJoinPool（或对 I/O 任务直接改用虚拟线程/自定义业务线程池）
ForkJoinPool customPool = new ForkJoinPool(20);
customPool.submit(() -> list.parallelStream().forEach(this::callRemoteApi)).get();
```

`commonPool` 是**全 JVM 共享**的，被阻塞 I/O 占满后，其他依赖它的代码（包括 `CompletableFuture`、`parallelStream`）都会受牵连。

---

## 并发容器与线程协作工具

### 并发容器

- **`ConcurrentHashMap`（JDK 8+）**：空桶 CAS 写入、非空桶 `synchronized` 锁桶首节点，不允许 `null` 键值，`size()` 基于 `baseCount + CounterCell[]` 返回弱一致近似值（详见 [Java 集合框架](./java-collections)）。
- **`CopyOnWriteArrayList`**：读完全无锁，写时加锁复制整份底层数组，适合**读极多、写极少**的监听器/配置白名单列表，读视图为弱一致快照。
- **`BlockingQueue` 家族选型**：

| 实现 | 特点 | 适用场景 |
|------|------|---------|
| `ArrayBlockingQueue` | 数组、有界、单锁、可选公平 | **生产首选**（线程池 `workQueue`、背压限流） |
| `LinkedBlockingQueue` | 链表、读写双锁、**默认无界（`Integer.MAX_VALUE`）** | 吞吐高，**容量必须显式传入**防 OOM |
| `SynchronousQueue` | 容量 0，生产消费直接交接 | `newCachedThreadPool` 底层 |
| `LinkedTransferQueue` | `transfer()` 等消费者拿走才返回 | 极致低延迟交接 |
| `PriorityBlockingQueue` | 堆排序、**无界** | 按优先级调度任务 |
| `DelayQueue` | 元素到期才能取出 | 定时任务、本地缓存过期 |

### 线程协作同步器（CountDownLatch / CyclicBarrier / Semaphore）

三者底层均与 AQS 相关（`CountDownLatch` 与 `Semaphore` 直接基于 AQS 共享模式，`CyclicBarrier` 基于 `ReentrantLock` + `Condition`）：

| 工具 | 核心语义 | 是否可复用 | 典型场景 |
|------|---------|-----------|---------|
| **`CountDownLatch`** | 1 个或多个线程等待 N 个事件完成（`countDown()` 归零后放行） | 不可重置（一次性） | 服务启动等待多组件初始化、压测发令枪、并行任务汇总 |
| **`CyclicBarrier`** | N 个线程到达同一栅栏点互相等待，到齐后一起继续（可带汇总回调） | **可循环重置**（`reset()` / 自动翻代） | 多阶段并行计算（如每阶段同步后再进入下一轮） |
| **`Semaphore`** | 控制同时访问某资源的最大许可数（`acquire()` / `release()`） | 许可归还即可复用 | **下游 DB/RPC 并发限流**（尤其是虚拟线程场景）、连接池许可控制 |

---

## 生产者-消费者模式（Producer-Consumer）

最经典的**并发解耦模式**：生产者只造数据、消费者只处理数据，中间通过**有界队列**隔开，两边速度不一致由队列吸收。Java 线程池、Reactor 事件循环、Kafka 消费者本质都是该模式的不同形态。

### 模型与三要素

```
┌──────────┐   put()    ┌─────────────┐   take()   ┌──────────┐
│ Producer │ ────────▶ │  Buffer     │ ────────▶ │ Consumer │
│  (N 个)  │  满则阻塞  │ (有界队列)  │  空则阻塞  │  (M 个)  │
└──────────┘            └─────────────┘            └──────────┘
```

- **生产者**：生成任务放进队列；队列满时阻塞、超时丢弃或触发降级。
- **有界缓冲区**：线程安全的有界容器。**无界队列 = 没有背压**，生产者一旦快于消费者就会堆积到 OOM。
- **消费者**：从队列取任务处理；队列空时阻塞等待。

### Java 实现：BlockingQueue 与手写 Lock + Condition

**① BlockingQueue（首选）**

```java
BlockingQueue<Task> queue = new ArrayBlockingQueue<>(1000);

// 生产者
Runnable producer = () -> {
    while (running) {
        Task t = produce();
        queue.put(t);                                // 满则阻塞
        // 或 queue.offer(t, 100, MILLISECONDS);     // 带超时背压
    }
};

// 消费者
Runnable consumer = () -> {
    while (running) {
        try {
            Task t = queue.take();                   // 空则阻塞
            consume(t);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            break;
        }
    }
};
```

**② Lock + Condition（手写面试题原型）**

```java
public class BoundedBuffer<T> {
    private final Object[] items;
    private int putIdx, takeIdx, count;
    private final ReentrantLock lock = new ReentrantLock();
    private final Condition notFull  = lock.newCondition();
    private final Condition notEmpty = lock.newCondition();

    public BoundedBuffer(int cap) { items = new Object[cap]; }

    public void put(T x) throws InterruptedException {
        lock.lock();
        try {
            while (count == items.length) notFull.await();   // while 防虚假唤醒
            items[putIdx] = x;
            putIdx = (putIdx + 1) % items.length;
            count++;
            notEmpty.signal();                                // 只唤醒消费者
        } finally { lock.unlock(); }
    }

    @SuppressWarnings("unchecked")
    public T take() throws InterruptedException {
        lock.lock();
        try {
            while (count == 0) notEmpty.await();
            T x = (T) items[takeIdx];
            items[takeIdx] = null;
            takeIdx = (takeIdx + 1) % items.length;
            count--;
            notFull.signal();
            return x;
        } finally { lock.unlock(); }
    }
}
```

::: warning 手写题 4 大易错点
1. `await()` 必须用 **`while` 而不是 `if`** —— 防虚假唤醒（spurious wakeup）
2. 用**两个独立 Condition**（`notFull` / `notEmpty`）—— 单个 Condition + `signalAll()` 会导致惊群
3. **业务处理放在锁外** —— 临界区只保留入队/出队，缩短持锁时间
4. 释放锁必须放 `finally` —— 否则异常时永久占锁
:::

### 工程化关键点与端到端示例

| 维度 | 方案 |
|------|------|
| **优雅关闭** | 毒丸（Poison Pill）/ `interrupt()` + 状态标志 / `ExecutorService.shutdown()` |
| **背压策略** | `offer(timeout)` 或线程池 4 种拒绝策略（Abort / CallerRuns / Discard / DiscardOldest） |
| **批量消费** | `queue.drainTo(buffer, 100)` 一次取多条，**减少锁竞争 10×+** |
| **监控指标** | 队列长度、入队/出队 TPS、阻塞/拒绝次数、平均等待时间 |
| **持久化版本** | Kafka / RocketMQ —— 跨进程、跨机器的分布式生产者-消费者 |

::: tip 一句话本质
**Java 线程池就是生产者-消费者**：`submit()` 是生产，Worker 线程是消费者，`workQueue` 是缓冲区，拒绝策略就是队列满的降级方案。
:::

下面是一个完整可运行的示例，涵盖多生产者多消费者、毒丸停机、监控线程与批量消费：

```java
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.LongAdder;

public class ProducerConsumerDemo {

    record Task(long id, String payload) {}

    /** 毒丸：消费者收到后退出，避免硬中断丢任务 */
    private static final Task POISON_PILL = new Task(-1L, "POISON");

    public static void main(String[] args) throws InterruptedException {
        final int PRODUCERS = 3;
        final int CONSUMERS = 4;
        final int QUEUE_CAP = 1000;
        final int RUN_SECONDS = 10;

        BlockingQueue<Task> queue = new ArrayBlockingQueue<>(QUEUE_CAP);

        LongAdder produced = new LongAdder();
        LongAdder consumed = new LongAdder();
        LongAdder rejected = new LongAdder();
        var running = new java.util.concurrent.atomic.AtomicBoolean(true);

        ScheduledExecutorService monitor = Executors.newSingleThreadScheduledExecutor(
            r -> { Thread t = new Thread(r, "monitor"); t.setDaemon(true); return t; });
        monitor.scheduleAtFixedRate(() -> System.out.printf(
            "[mon] qsize=%4d  produced=%d  consumed=%d  rejected=%d%n",
            queue.size(), produced.sum(), consumed.sum(), rejected.sum()),
            1, 1, TimeUnit.SECONDS);

        ExecutorService producerPool = Executors.newFixedThreadPool(PRODUCERS,
            namedThread("producer"));
        for (int i = 0; i < PRODUCERS; i++) {
            final int pid = i;
            producerPool.submit(() -> {
                long seq = 0;
                while (running.get()) {
                    Task t = new Task(seq++, "p" + pid + "-" + seq);
                    try {
                        if (queue.offer(t, 100, TimeUnit.MILLISECONDS)) {
                            produced.increment();
                        } else {
                            rejected.increment();    // 背压：可改丢弃 / 降级 / 持久化
                        }
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
            });
        }

        ExecutorService consumerPool = Executors.newFixedThreadPool(CONSUMERS,
            namedThread("consumer"));
        for (int i = 0; i < CONSUMERS; i++) {
            consumerPool.submit(() -> {
                List<Task> batch = new ArrayList<>(64);
                try {
                    while (true) {
                        Task first = queue.take();
                        if (first == POISON_PILL) return;
                        batch.add(first);

                        // 顺手批量取，减少队列锁竞争
                        queue.drainTo(batch, 63);

                        for (Task t : batch) {
                            if (t == POISON_PILL) return;
                            handle(t);
                            consumed.increment();
                        }
                        batch.clear();
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });
        }

        Thread.sleep(Duration.ofSeconds(RUN_SECONDS).toMillis());
        System.out.println("[main] stop signal sent");

        running.set(false);
        producerPool.shutdown();
        producerPool.awaitTermination(5, TimeUnit.SECONDS);

        for (int i = 0; i < CONSUMERS; i++) queue.put(POISON_PILL);

        consumerPool.shutdown();
        consumerPool.awaitTermination(10, TimeUnit.SECONDS);
        monitor.shutdownNow();

        System.out.printf("[main] DONE  produced=%d  consumed=%d  rejected=%d  remain=%d%n",
            produced.sum(), consumed.sum(), rejected.sum(), queue.size());
    }

    private static void handle(Task t) {
        try { Thread.sleep(1); } catch (InterruptedException ignored) {}
    }

    private static ThreadFactory namedThread(String prefix) {
        var counter = new java.util.concurrent.atomic.AtomicInteger();
        return r -> new Thread(r, prefix + "-" + counter.incrementAndGet());
    }
}
```

> **工程细节**：`offer(t, 100ms)` 提供有界背压与拒绝计数；`drainTo` 批量消费降低队列锁竞争；毒丸确保剩余消息消费完再退出；若提交者是 Netty EventLoop 等 I/O 线程，切忌使用 `CallerRunsPolicy` 以免阻塞事件循环。

---

## 异步编排与虚拟线程（Project Loom）

### CompletableFuture 核心编排

`CompletableFuture`（JDK 8+）用于声明式异步编排：
- 串行转换用 `thenApply`（同步函数）或 `thenCompose`（扁平化嵌套 `CompletableFuture`）；
- 并行聚合用 `thenCombine`（两个任务）或 `allOf`（多任务）；
- 异常处理用 `exceptionally`（仅失败降级）或 `handle`（成功/失败均回调）。

```java
CompletableFuture<Integer> priceF = CompletableFuture.supplyAsync(() -> getPrice(), bizPool);
CompletableFuture<Integer> stockF = CompletableFuture.supplyAsync(() -> getStock(), bizPool);
CompletableFuture<String> summary = priceF
    .thenCombine(stockF, (price, stock) -> "价格: " + price + ", 库存: " + stock)
    .orTimeout(2, TimeUnit.SECONDS)
    .exceptionally(ex -> "降级结果: " + ex.getMessage());
```

**注意：** 未传自定义线程池时默认使用全局共享的 `ForkJoinPool.commonPool()`，在其中执行阻塞 I/O 会拖累整个 JVM 的异步任务。

#### 已知数量任务 fan-out / fan-in 示例

```java
public class CompletableFutureDemo {

    public static void main(String[] args) {
        ExecutorService pool = Executors.newFixedThreadPool(16);
        List<Long> userIds = List.of(1L, 2L, 3L, 4L, 5L);

        // fan-out: 先提交全部异步任务，收集所有 Future
        List<CompletableFuture<User>> futures = userIds.stream()
            .map(id -> CompletableFuture.supplyAsync(() -> fetchUser(id), pool)
                .orTimeout(3, TimeUnit.SECONDS)
                .exceptionally(ex -> User.empty(id)))
            .toList();

        // fan-in: 再统一等待聚合
        List<User> users = futures.stream()
            .map(CompletableFuture::join)
            .filter(u -> !u.isEmpty())
            .toList();

        System.out.println("got " + users.size() + " users");
        pool.shutdown();
    }

    record User(Long id, String name, boolean isEmpty) {
        static User empty(Long id) { return new User(id, null, true); }
    }

    static User fetchUser(Long id) {
        try { Thread.sleep(200); } catch (InterruptedException ignored) {}
        return new User(id, "user-" + id, false);
    }
}
```

### 虚拟线程（JDK 21+）与 Pinning 陷阱

虚拟线程由 JVM 调度在少量载体线程（Carrier Thread，默认 `ForkJoinPool`）上，阻塞 I/O 时自动卸载（unmount）栈帧释放载体线程，让传统阻塞式代码也能承载数十万并发。生产落地必须避开三大陷阱：

1. **守护线程退出陷阱**：虚拟线程天然是 daemon 线程，裸调 `Thread.startVirtualThread` 后主线程退出会直接终止未完成任务；应使用 `try (var executor = Executors.newVirtualThreadPerTaskExecutor())` 统一管理生命周期。
2. **Stream 惰性求值串行化陷阱**：不要把 `submit` 和 `get` 链在同一个 Stream 中；必须先 `.toList()` 收集全部 `Future`，再统一 `get()`。
3. **下游并发打爆与 Pinning 陷阱**：
   - 虚拟线程移除了线程池隐式并发上限，必须用 **`Semaphore`** 限制对 DB/RPC 的并发访问；
   - 在 **JDK 21–23** 中，在 `synchronized` 块或 JNI 原生帧内执行阻塞 I/O 会将虚拟线程**钉死（Pinning）**在载体线程上，导致载体池耗尽；应把临界区内的阻塞操作移出锁外或改用 `ReentrantLock`（可通过 `-Djdk.tracePinnedThreads=full` 诊断）。**JDK 24（JEP 491）**已解决 `synchronized` 导致的 Pinning 问题；
   - 百万虚拟线程不宜广泛使用 `ThreadLocal` 存大对象，应优先迁移到 `ScopedValue`（见上篇 [ThreadLocal 与 ScopedValue](./java-concurrency#threadlocal-与-scopedvalue)）。

```java
public class VirtualThreadDemo {

    public static void main(String[] args) throws InterruptedException {
        BlockingQueue<Task> queue = new ArrayBlockingQueue<>(1024); // 有界队列做背压
        Semaphore downstreamLimit = new Semaphore(64);              // 限制下游并发，防止打垮依赖

        // try-with-resources 会等待所有已提交的虚拟工作线程全部结束才退出
        try (var workerExec = Executors.newVirtualThreadPerTaskExecutor()) {
            Thread producer = Thread.ofVirtual().name("vt-producer").start(() -> {
                try {
                    for (long i = 0; i < 10_000; i++) {
                        queue.put(new Task(i, "p-" + i));
                    }
                    queue.put(POISON_PILL);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });

            while (true) {
                Task t = queue.take();
                if (t == POISON_PILL) break;
                workerExec.submit(() -> {
                    try {
                        downstreamLimit.acquire();
                        try {
                            handle(t);
                        } finally {
                            downstreamLimit.release();
                        }
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                });
            }
            producer.join();
        } // 离开作用域自动 shutdown + awaitTermination
    }

    /** 批量任务并行：必须分两步（先收集 Future 再统一 get），并用 Semaphore 保护下游 */
    public static List<User> batchFetch(List<Long> ids, int maxConcurrency) {
        Semaphore limit = new Semaphore(maxConcurrency);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            // 第一步：先收集全部 Future，触发所有任务并发提交
            // 切勿写成 ids.stream().map(executor::submit).map(Future::get).toList()，否则会退化为串行！
            List<Future<User>> futures = ids.stream()
                .map(id -> executor.submit(() -> {
                    limit.acquire();
                    try {
                        return fetchUser(id);
                    } finally {
                        limit.release();
                    }
                }))
                .toList();

            // 第二步：全部提交后再统一获取结果
            List<User> results = new ArrayList<>(futures.size());
            for (Future<User> f : futures) {
                try {
                    results.add(f.get());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    results.add(User.empty());
                } catch (ExecutionException e) {
                    results.add(User.empty());
                }
            }
            return results;
        }
    }

    record Task(long id, String payload) {}
    record User(Long id, String name) { static User empty() { return new User(-1L, null); } }
    private static final Task POISON_PILL = new Task(-1L, "POISON");

    static void handle(Task t) { try { Thread.sleep(10); } catch (InterruptedException ignored) {} }
    static User fetchUser(Long id) { try { Thread.sleep(50); } catch (InterruptedException ignored) {} return new User(id, "u-" + id); }
}
```

### 异步与并发方案决策表

| 场景 | 推荐方案 |
|------|---------|
| **持续无界事件流**（监控、日志、Kafka 消费） | **BlockingQueue + 线程池**（资源可控）或 **虚拟线程 + Semaphore**（JDK 21+） |
| **已知数量批量任务 fan-out**（聚合 N 个 RPC） | **CompletableFuture + 自定义线程池** 或 **`newVirtualThreadPerTaskExecutor()`** |
| **高并发 I/O 业务（API 处理）** | **虚拟线程**（如 Spring Boot 开启 `spring.threads.virtual.enabled=true`） |
| **CPU 密集型并行** | `ForkJoinPool`（独立实例）/ `parallelStream` |
| **百万级 TPS 单机内存队列** | **Disruptor** |
| **跨进程跨机器** | Kafka / RocketMQ / RabbitMQ |

::: tip 💡 「虚拟线程让 BlockingQueue 过时了吗？」标准回答
**没有**，定位变了：
- **队列依然是“背压 + 削峰”工具**——虚拟线程能轻松创建 100 万个，但不代表下游能承受 100 万 QPS；队列和 `Semaphore` 是显式的系统消化能力边界。
- **虚拟线程让传统“消费者线程池”大幅简化**——不再反复纠结 I/O 线程池大小公式。
- **CompletableFuture 仍然有用**——它是**异步编排表达式**，虚拟线程是**廉价执行载体**，两者正交。
:::

---

## 高性能组件与限流

### Disruptor：单机百万 TPS 的无锁队列

LMAX Disruptor 是高性能内存环形队列，吞吐远高于传统 `BlockingQueue`，Log4j 2、Apache Storm 等底层广泛采用。

#### 为什么比 BlockingQueue 快

| 痛点（BlockingQueue） | Disruptor 怎么解 |
|-----------------|--------------|
| `ReentrantLock` 锁竞争 | **CAS + 内存屏障**，无锁推进 |
| 链表节点频繁分配/GC | **预分配环形数组（Ring Buffer）**，零 GC 压力 |
| 多线程访问共享变量导致 **伪共享（False Sharing）** | **Cache Line Padding** 强制对齐 64 字节缓存行 |
| head/tail 双指针导致缓存乒乓 | **Sequence 单调递增**，独立缓存行 |

#### Ring Buffer 核心结构

```
       producer
          ↓
   ┌───┬───┬───┬───┬───┬───┬───┬───┐
   │ 0 │ 1 │ 2 │ 3 │ 4 │ 5 │ 6 │ 7 │  ← 预分配固定大小数组（2^n）
   └───┴───┴───┴───┴───┴───┴───┴───┘
                ↑              ↑
            consumer 1     consumer 2
```

- **数组替代链表**：顺序访问对 CPU 缓存友好。
- **2 的幂次取模**：`index = sequence & (size - 1)`，位运算替代取模。
- **多消费者依赖图**：Consumer B 可声明等待 Consumer A 处理完同一序号后再处理。

#### 最小示例

```java
// 1. 定义事件
public static class LongEvent { private long value; /* ... */ }

// 2. 创建 Disruptor
Disruptor<LongEvent> disruptor = new Disruptor<>(
    LongEvent::new, 1024,           // 工厂 + 环形大小（2 的幂）
    DaemonThreadFactory.INSTANCE,
    ProducerType.SINGLE,            // 单/多生产者
    new BusySpinWaitStrategy()      // 等待策略
);

// 3. 注册消费者
disruptor.handleEventsWith((event, sequence, endOfBatch) -> {
    System.out.println("Received: " + event.getValue());
});

// 4. 启动 + 生产
disruptor.start();
RingBuffer<LongEvent> ringBuffer = disruptor.getRingBuffer();
long seq = ringBuffer.next();
try {
    ringBuffer.get(seq).setValue(123L);
} finally {
    ringBuffer.publish(seq);
}
```

#### 何时选 Disruptor

| 场景 | 推荐 |
|------|------|
| **单 JVM 内、极致低延迟** | Disruptor（金融撮合、异步日志、游戏主循环） |
| **跨进程 / 跨机器** | Kafka / RocketMQ（持久化 + 网络传输） |
| **常规线程间通信** | `ArrayBlockingQueue`（实现简单、运维成本低） |
| **响应式异步流** | Reactor / RxJava |

---

### Caffeine：现代 JVM 缓存事实标准

Caffeine（JDK 8+，Spring Boot 2 起默认本地缓存）已全面替代 Guava Cache。核心改进是 **W-TinyLFU 淘汰算法**，命中率比传统 LRU 更高。

#### W-TinyLFU 一句话原理

```
传统 LRU: 只看"最近用过"
  → 偶发的批量扫描会冲掉热点

W-TinyLFU: 看"最近 + 频率"
  ├── Window LRU（1%）：保护新进来的潜在热点
  └── Main Cache（99%）：基于近似计数（Count-Min Sketch）的 LFU
  → 抗扫描污染、命中率显著提升
```

#### 关键能力对比

| 维度 | Guava Cache | **Caffeine** |
|------|------------|------------|
| **淘汰算法** | LRU | **W-TinyLFU**（抗扫描、高命中率） |
| **异步加载** | ❌ | ✅（`asyncLoadAll`） |
| **刷新策略** | `refreshAfterWrite` | **`refreshAfterWrite` + 后台异步刷新** |
| **统计** | 简单 | 完整 + 低开销 |
| **基准吞吐** | 1× | **3-5×** |
| **生产推荐** | 已不推荐 | **首选** |

#### Spring Boot 一键接入

```java
@Configuration
@EnableCaching
public class CacheConfig {
    @Bean
    public CacheManager cacheManager() {
        CaffeineCacheManager mgr = new CaffeineCacheManager("users");
        mgr.setCaffeine(Caffeine.newBuilder()
            .maximumSize(10_000)
            .expireAfterWrite(Duration.ofMinutes(10))
            .refreshAfterWrite(Duration.ofMinutes(5))   // 5 分钟后后台刷新
            .recordStats());
        return mgr;
    }
}

@Service
public class UserService {
    @Cacheable(value = "users", key = "#id")
    public User findUser(Long id) {
        return userRepository.findById(id);
    }
}
```

#### Caffeine + Redis 二级缓存（生产黄金组合）

```
请求 → Caffeine（本地，纳秒级）
        ↓ miss
       Redis（中心，毫秒级，跨节点共享）
        ↓ miss
       DB
```

详见 [缓存策略 — L1/L2 分层缓存](../system-design/caching-strategies)。

---

### 限流器：从 Guava RateLimiter 到分布式令牌桶

限流是高并发系统的标配防线。单机方案常用 Guava `RateLimiter`（令牌桶），多实例部署必须升级到 **Redis + Lua 分布式令牌桶** 才能跨节点共享额度。

#### 四大算法心智模型

| 算法 | 一句话 | 突发流量 | 平滑度 | 实现复杂度 |
|------|--------|---------|--------|-----------|
| **计数器（固定窗口）** | 每秒清零计数 | 容许 | ❌ 边界双倍流量 | 低 |
| **滑动窗口** | 用环形数组细分小窗口 | 部分 | ✅ | 中 |
| **漏桶（Leaky Bucket）** | 出口恒定速率，超量溢出 | ❌ 严格匀速 | ✅ 极高 | 中 |
| **令牌桶（Token Bucket）** | 桶里攒令牌，请求扣令牌 | ✅ 允许突发 | ✅ | 中 |

**业务首选令牌桶** —— 既能控制长期平均速率，又允许合理短时突发。

#### 单机：Guava RateLimiter（令牌桶）

```java
// 每秒 100 个令牌，允许预热 1 秒（SmoothWarmingUp 慢启动防冷启动雪崩）
RateLimiter limiter = RateLimiter.create(100, 1, TimeUnit.SECONDS);

if (limiter.tryAcquire(1, 50, TimeUnit.MILLISECONDS)) {
    handleRequest();              // 50ms 内拿到令牌 → 放行
} else {
    rejectFastFail();             // 拿不到 → 立即拒绝
}
```

- `SmoothBursty`（默认）：允许突发，桶最多攒 `permitsPerSecond` 个令牌。
- `SmoothWarmingUp`：慢启动，冷却后速率从低到高线性爬坡，防数据库或冷缓存刚启动被打垮。

::: warning Guava RateLimiter 的硬伤
1. **仅单机生效**：8 个实例 × 100 QPS = 实际 800 QPS，无法按集群总量限流
2. **不能动态调整阈值**：改配置需额外封装或重启
3. **不支持分布式协同**：节点间互相不感知
:::

#### 分布式：Redis + Lua 手写令牌桶

**核心思路**：把“桶状态（剩余令牌数 + 上次补令牌时间戳）”存到 Redis Hash，每次请求用 **Lua 脚本** 原子完成“统一时间源惰性补令牌 + 扣减 + 动态续期写回”。

**两个常见 Bug 必须避免**：
1. **不能依赖各应用节点本地时钟**：不同机器时钟偏移或 NTP 回拨，会导致 `now - lastTs` 异常甚至把 `ts` 写回更早时间，引起**重复补发令牌**。应统一使用 Redis 服务端 `TIME` 命令，并在回拨时保证时间戳单调不减（`effectiveNow = math.max(now, lastTs)`）。
2. **不能硬编码 `PEXPIRE 60000`**：若满桶恢复时间 `ceil(capacity / rate)` 超过 60 秒，键提前过期会直接把空桶重置为满桶，导致限流被击穿；应按 `ceil(capacity / rate)` 动态计算安全 TTL（如取 2 倍满桶时间，且设置合理下限）。

```lua
-- KEYS[1] = bucket:{userId}
-- ARGV    = capacity, rate(每秒令牌数，> 0), requested
local capacity  = tonumber(ARGV[1])
local rate      = tonumber(ARGV[2])
local requested = tonumber(ARGV[3])

-- 统一使用 Redis 服务端时间（毫秒），消除多应用节点时钟漂移
-- Redis 5+ 默认按效果复制（effects replication），在 Lua 中调用 TIME 再写入是安全的
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local data   = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(data[1]) or capacity
local lastTs = tonumber(data[2]) or now

-- 防时钟回拨：绝不把 ts 往回写，避免后续请求重复补发令牌
local effectiveNow = now
if effectiveNow < lastTs then
    effectiveNow = lastTs
end

-- 惰性补令牌（不开后台线程）
local delta = (effectiveNow - lastTs) * rate / 1000.0
tokens = math.min(capacity, tokens + delta)

local allowed = 0
if tokens >= requested then
    tokens = tokens - requested
    allowed = 1
end

-- 动态计算安全 TTL：至少覆盖满桶恢复时间 ceil(capacity / rate) 的 2 倍（最小 1 秒）
local fillSeconds = math.ceil(capacity / rate)
local ttlMs = math.max(1000, fillSeconds * 2 * 1000)

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', effectiveNow)
redis.call('PEXPIRE', KEYS[1], ttlMs)
return allowed
```

**Java 调用端**：

```java
@Component
public class DistributedRateLimiter {
    private final StringRedisTemplate redis;
    private final DefaultRedisScript<Long> script; // 加载上面的 Lua

    public boolean tryAcquire(String key, int capacity, double rate, int permits) {
        Long ok = redis.execute(script,
            List.of("bucket:{" + key + "}"),       // Cluster 模式下加 hash tag
            String.valueOf(capacity),
            String.valueOf(rate),
            String.valueOf(permits));
        return ok != null && ok == 1L;
    }
}
```

**工程落地要点**：Redis 故障时回退本地 Guava `RateLimiter` 做双层降级；热点 Key 可结合本地令牌预批（batch fetch）减少网络 RTT；生产环境优先直接采用 **Bucket4j / Redisson `RRateLimiter` / Sentinel 集群流控**。

---

## 选型速查（生产黄金一张表）

| 场景 | 选什么 |
|------|------|
| 高并发计数 | **`LongAdder`**（高并发） / `AtomicLong`（强一致或低并发） |
| 读极多 + 短写（配置/路由表） | **`StampedLock`** + 乐观读 |
| 读多写少（缓存等） | `ReentrantReadWriteLock` |
| 线程间通信 / 生产者-消费者 | **`ArrayBlockingQueue`**（有界、生产首选） |
| 极致单机消息队列 | **Disruptor** |
| 本地缓存 | **Caffeine**（替代 Guava Cache） |
| CPU 密集分治计算 | **`ForkJoinPool`** + 独立实例 |
| 库级原子字段 + 内存屏障 | **`VarHandle`**（替代 `Unsafe`） |
| 单机 / 分布式限流 | **Guava / Bucket4j**、**Redis + Lua / Sentinel / Redisson** |
| 异步编排 / 虚拟线程 | `CompletableFuture` / `Executors.newVirtualThreadPerTaskExecutor()` + `Semaphore` |

---

## 面试高频追问 & 排查清单

### 1. 线程池：为什么“核心线程先满 → 队列满 → 才扩非核心线程”？如果队列无界会发生什么？

- **机制**：`ThreadPoolExecutor` 优先用队列缓冲突发请求，只有队列放不下才创建额外线程。
- **反例与追问**：如果像 `Executors.newFixedThreadPool` 那样使用无界 `LinkedBlockingQueue`，`maximumPoolSize` 形同虚设，任务无限堆积导致堆 OOM；反过来，在**低延迟 I/O 场景**（如 Tomcat / Dubbo 业务池），标准策略会先把任务塞进长队列导致 P99 飙升，因此 Tomcat 定制了 `TaskQueue`（线程未达最大数时优先扩容线程，而不是死等队列满）。

### 2. 虚拟线程：把固定线程池换成虚拟线程后，为什么下游数据库反而被打挂了？

- **机制**：虚拟线程将并发承载能力从数百提升到数十万，移除了“线程池大小”这层隐式并发上限。
- **反例与追问**：线程池过去顺带起到了限流作用；改用 `newVirtualThreadPerTaskExecutor()` 后必须用 **`Semaphore`** 显式限制对 DB/下游 RPC 的并发数，同时避免 Stream `.map(submit).map(get)` 写成串行，并在 JDK 21–23 中避开 `synchronized` 内阻塞 I/O（改用 `ReentrantLock`；JDK 24 JEP 491 已解决 Pinning）。

### 看到什么就先想到这类

| 见到这个关键词 | 先想到 |
|-------------|------|
| 线程池、任务队列、拒绝、OOM | `ThreadPoolExecutor` 7 参数 + 有界队列 + 明确拒绝策略 |
| 公平锁、可重入、条件变量 | `ReentrantLock` → AQS `state` + CLH 队列（详见 [并发原理篇](./java-concurrency)） |
| 并发计数、许可、倒计时、栅栏 | `Semaphore` / `CountDownLatch` / `CyclicBarrier` |
| 无锁、高并发计数、ABA | CAS → `AtomicXxx` / `AtomicStampedReference` / `LongAdder` |
| 线程上下文、线程池串数据 | `ThreadLocal`（`finally` 中 `remove`） / JDK 21+ `ScopedValue` |
| 高并发 Map / 读多写少 | `ConcurrentHashMap` / `CopyOnWriteArrayList` / `StampedLock` |
| 批量异步编排 / 虚拟线程限流 | `CompletableFuture` / `newVirtualThreadPerTaskExecutor` + `Semaphore` |
| 分布式限流、时钟偏移、TTL | Redis + Lua（`TIME` 防漂移/回拨 + 按 `ceil(capacity / rate)` 动态续期） |

---

> **继续阅读**：如需回顾 JMM、happens-before、`volatile`、`synchronized` 锁升级、CAS/ABA、AQS、`StampedLock` 与 `ThreadLocal` 泄漏机理，请返回上篇 [Java 并发原理（JMM、锁与 AQS）](./java-concurrency)。
