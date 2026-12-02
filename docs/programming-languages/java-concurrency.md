---
title: Java 并发编程
---

# Java 并发编程

<span class="dig-tag dig-tag--category">编程语言</span>
<span class="dig-tag dig-tag--hard">⭐⭐⭐ 高级</span>
<span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点
本页聚焦 synchronized/volatile 之外的并发进阶：线程池的七个参数与执行流程、AQS 的核心机制、CAS 与原子类、ThreadLocal 的内存泄漏风险，以及并发容器与 CompletableFuture 的使用场景。
:::

## 概念

**并发（Concurrency）vs 并行（Parallelism）：** 并发是多个任务在一段时间内交替执行（单核可实现），并行是多个任务在同一时刻同时执行（需要多核）。

**线程安全的三要素：**
- **原子性：** 操作不可被中断，要么全做，要么不做（`synchronized`、`AtomicInteger`）
- **可见性：** 一个线程的修改对其他线程立即可见（`volatile`、`synchronized`）
- **有序性：** 程序执行顺序与代码顺序一致（`volatile` 禁止指令重排）

**JMM（Java 内存模型）：** 规定所有变量存储在主内存，每个线程有自己的工作内存（缓存），线程只操作工作内存，写回主内存时才对其他线程可见。

**happens-before 原则：** JMM 保证以下操作具有可见性保证：程序顺序规则、监视器锁规则（解锁 happens-before 后续加锁）、volatile 变量规则、线程启动/终止规则。

### 为什么 volatile 不能保证原子性？（**资深面试 Top 5**）

::: tip 💡 高频追问："`volatile int i; i++` 多线程安全吗？" —— **不安全**
:::

`volatile` **只解决两件事**：① **可见性**（修改立即对其他线程可见，强制走主存）；② **有序性**（禁止 JIT / CPU 指令重排）。**它根本不管原子性**。

#### `i++` 的真相 = 3 条字节码

```
i++ 编译后:
  ① getfield  i   ← 从主内存读 i
  ② iconst_1      ← 压栈常数 1
  ③ iadd          ← 栈顶相加
  ④ putfield  i   ← 写回主内存
```

**两个线程交错执行**（即便 i 是 volatile）：

```
线程 A 读 i = 5         ← getfield
                       线程 B 读 i = 5    ← getfield（同样看到 5）
线程 A 算 6, 写回 i = 6  ← putfield
                       线程 B 算 6, 写回 i = 6  ← putfield 覆盖
最终 i = 6，丢了一次 +1
```

**volatile 保证的是"单次读 / 单次写"原子**，**复合操作 `读-改-写` 不原子**。

#### 三种正确做法

| 方案 | 适合 |
|------|------|
| `synchronized` | 通用，但重 |
| **`AtomicInteger.incrementAndGet()`** | **首选**——底层 CAS |
| **`LongAdder.increment()`** | 高并发计数（分段累加，比 `AtomicLong` 快 5-10×） |

#### volatile 的真实价值（不要妖魔化）

它**虽然不能原子**，但解决两个关键问题：

```java
// 场景 1：状态标志（写一次，读多次）
class Worker implements Runnable {
    private volatile boolean running = true;        // ★ 不加 volatile 主线程改了 worker 可能永远看不到
    public void stop() { running = false; }
    public void run() {
        while (running) doWork();
    }
}

// 场景 2：禁止指令重排（双重检查锁单例 DCL 必须）
class Singleton {
    private static volatile Singleton instance;     // ★ 这里必须 volatile
    public static Singleton get() {
        if (instance == null) {
            synchronized (Singleton.class) {
                if (instance == null) {
                    instance = new Singleton();     // new 不是原子：① 分配内存 ② 初始化 ③ 引用赋值
                }                                   // 没有 volatile → CPU 可能重排成 ①③② → 别的线程拿到未初始化对象
            }
        }
        return instance;
    }
}
```

#### 标准答题模板

> **"volatile 只保证可见性和有序性，不保证原子性。`i++` 是'读-改-写'三步操作，volatile 只能让这三步**单独**对其他线程可见，**不能让三步合在一起原子**。要原子用 `AtomicInteger.incrementAndGet()`（CAS 实现）或 `LongAdder`（高并发更快）。**
>
> **volatile 的真实场景是：① 状态标志（boolean flag）—— 写一次读多次；② DCL 双重检查锁的 instance 字段 —— 防止 `new` 操作重排。"**

---

## 核心原理

### 线程池（ThreadPoolExecutor）

#### 7 个核心参数

```java
new ThreadPoolExecutor(
    int corePoolSize,         // 1. 核心线程数，即使空闲也不销毁
    int maximumPoolSize,      // 2. 最大线程数（核心线程 + 非核心线程上限）
    long keepAliveTime,       // 3. 非核心线程空闲存活时间
    TimeUnit unit,            // 4. keepAliveTime 的时间单位
    BlockingQueue<Runnable> workQueue,    // 5. 任务等待队列
    ThreadFactory threadFactory,         // 6. 创建线程的工厂（可自定义线程名）
    RejectedExecutionHandler handler     // 7. 拒绝策略（队列满且线程数已达最大时触发）
);
```

#### 执行流程

```
提交任务
    │
    ▼
当前线程数 < corePoolSize？
    │ YES → 创建核心线程直接执行
    │ NO
    ▼
workQueue 未满？
    │ YES → 任务入队等待
    │ NO
    ▼
当前线程数 < maximumPoolSize？
    │ YES → 创建非核心线程执行
    │ NO
    ▼
执行拒绝策略（RejectedExecutionHandler）
```

#### 4 种拒绝策略

| 策略 | 行为 | 适用场景 |
|------|------|---------|
| `AbortPolicy`（默认） | 抛出 `RejectedExecutionException` | 需要感知拒绝的场景 |
| `CallerRunsPolicy` | 由提交任务的线程自己执行 | 减缓提交速度，不丢任务 |
| `DiscardPolicy` | 静默丢弃新任务 | 允许丢任务、不关心结果 |
| `DiscardOldestPolicy` | 丢弃队列中最老的任务，再尝试提交 | 希望优先保留新任务 |

#### 为什么不推荐 Executors 工厂方法？

```java
// 危险！workQueue 是无界的 LinkedBlockingQueue（容量 Integer.MAX_VALUE）
// 大量任务堆积 → OOM
ExecutorService pool1 = Executors.newFixedThreadPool(10);

// 危险！maximumPoolSize 是 Integer.MAX_VALUE
// 瞬间创建大量线程 → OOM
ExecutorService pool2 = Executors.newCachedThreadPool();

// 推荐：手动创建，明确每个参数
ExecutorService pool = new ThreadPoolExecutor(
    4, 8,
    60L, TimeUnit.SECONDS,
    new ArrayBlockingQueue<>(200),  // 有界队列
    new ThreadFactoryBuilder().setNameFormat("biz-pool-%d").build(),
    new ThreadPoolExecutor.CallerRunsPolicy()
);
```

---

### AQS（AbstractQueuedSynchronizer）

AQS 是 JDK 并发框架的底层基石，`ReentrantLock`、`Semaphore`、`CountDownLatch`、`ReadWriteLock` 均基于它实现。

#### 核心思想

```
AQS 内部维护两个核心结构：

1. int state（volatile）
   - ReentrantLock：0=未锁，>0=重入次数
   - Semaphore：剩余许可数
   - CountDownLatch：剩余计数

2. CLH 等待队列（双向链表）
   HEAD → Node(Thread-A) ↔ Node(Thread-B) ↔ Node(Thread-C) → TAIL
          （持有锁/已出队）     （等待）          （等待）
```

#### 独占模式 vs 共享模式

| 模式 | 代表实现 | 描述 |
|------|---------|------|
| **独占模式** | `ReentrantLock` | 同一时刻只允许一个线程持有 |
| **共享模式** | `Semaphore`、`CountDownLatch` | 允许多个线程同时持有 |

#### ReentrantLock 加锁流程（独占模式）

```java
// 简化示意：非公平锁 lock() 的核心逻辑
protected final boolean tryAcquire(int acquires) {
    final Thread current = Thread.currentThread();
    int c = getState();
    if (c == 0) {
        // CAS 尝试将 state 从 0 改为 1
        if (compareAndSetState(0, acquires)) {
            setExclusiveOwnerThread(current);
            return true;
        }
    } else if (current == getExclusiveOwnerThread()) {
        // 重入：state 累加
        setState(c + acquires);
        return true;
    }
    // 失败 → 进入 CLH 队列挂起等待
    return false;
}
```

---

### CAS（Compare-And-Swap）

#### 原理

CAS 是硬件级别的原子指令（x86 上是 `CMPXCHG`），JDK 通过 `Unsafe` 类暴露给 Java 层。

```java
// 语义等价于（但实际是一条不可分割的 CPU 指令）：
boolean compareAndSwap(Object obj, long offset, int expected, int update) {
    if (obj.field == expected) {  // 读当前值并比较
        obj.field = update;       // 相等则更新
        return true;
    }
    return false;                 // 不等则失败，调用方重试
}
```

#### ABA 问题

线程 1 读到 A，线程 2 将 A → B → A，线程 1 的 CAS 仍然成功，但中间发生了变化。

```java
// 解决方案：AtomicStampedReference（带版本号的引用）
AtomicStampedReference<Integer> ref = new AtomicStampedReference<>(100, 0);

// 获取当前值和版本号
int[] stampHolder = new int[1];
Integer value = ref.get(stampHolder);
int stamp = stampHolder[0];

// CAS 时同时比较值和版本号
ref.compareAndSet(value, 200, stamp, stamp + 1);
```

#### Atomic 类家族

| 类 | 说明 |
|----|------|
| `AtomicInteger` / `AtomicLong` | 单个整数的原子操作 |
| `AtomicReference<V>` | 任意对象的原子引用 |
| `AtomicStampedReference<V>` | 带版本号，解决 ABA |
| `LongAdder` | 高并发计数器，分段累加，最终汇总（比 AtomicLong 减少 CAS 竞争） |

```java
// LongAdder 在高并发下比 AtomicLong 性能更好
LongAdder counter = new LongAdder();
counter.increment();
long total = counter.sum(); // 汇总各分段
```

---

### ThreadLocal

#### 原理

每个 `Thread` 对象内部持有一个 `ThreadLocalMap`，以 `ThreadLocal` 实例为 key，存储线程私有的值。

```
Thread-A
  └── ThreadLocalMap
        ├── WeakRef(threadLocal1) → value1
        └── WeakRef(threadLocal2) → value2

Thread-B
  └── ThreadLocalMap
        └── WeakRef(threadLocal1) → value1（独立的副本）
```

```java
// 基本用法
ThreadLocal<String> userCtx = new ThreadLocal<>();

userCtx.set("user-123");        // 设置当前线程的值
String user = userCtx.get();    // 获取当前线程的值
userCtx.remove();               // 用完必须 remove！
```

#### 内存泄漏风险与 WeakRef/StrongRef 权衡

`ThreadLocalMap` 的 Entry 继承 `WeakReference<ThreadLocal<?>>`，即 **key 是弱引用，value 是强引用**：

- **为什么 key 用弱引用？** 如果外部业务代码不再持有该 `ThreadLocal` 实例（例如局部创建的实例），但线程在线程池中被长期复用，若 key 为强引用，则 `Thread -> ThreadLocalMap -> Entry -> ThreadLocal` 会导致 `ThreadLocal` 实例本身永远无法被 GC。
- **为什么 value 用强引用？** 存入 `ThreadLocal` 的业务对象通常没有其他强引用；若 value 也用弱引用，一次 GC 后 `get()` 就会莫名返回 `null`。
- **遗留代价**：当 key 被 GC 回收后，Entry 变为 `(null, value)`。虽然 JDK 在 `get`/`set`/`remove`/`rehash` 时会顺手启发式清理 `key == null` 的陈旧 Entry，但前提是该线程后续再次操作 `ThreadLocalMap`——**并不可靠**。

**最佳实践：** 在线程池环境中，每次使用完毕必须在 `finally` 中调用 `remove()`，既防内存泄漏，也防线程复用时把上一请求的上下文串到下一请求。

```java
try {
    userCtx.set(currentUser);
    doWork();
} finally {
    userCtx.remove(); // 防止内存泄漏与线程复用数据串用
}
```

**典型使用场景：** 数据库连接/事务上下文、安全认证上下文（如 Spring Security `SecurityContextHolder`）、MDC 日志追踪 ID。

::: warning ⚠️ 虚拟线程时代的替代：ScopedValue
数百万虚拟线程各自维护可变 `ThreadLocalMap` 会带来显著内存开销，且容易出现跨任务污染。JDK 21 起引入、JDK 25 转正的 **`ScopedValue`** 提供不可变、作用域绑定的上下文传递：

```java
private static final ScopedValue<User> USER = ScopedValue.newInstance();

ScopedValue.where(USER, currentUser).run(() -> {
    doWork(); // 作用域内读取 USER.get()，离开 run() 自动解绑，无需手动 remove
});
```
:::

---

### 并发容器

- **`ConcurrentHashMap`（JDK 8+）**：空桶 CAS 写入、非空桶 `synchronized` 锁桶首节点，不允许 `null` 键值，`size()` 基于 `baseCount + CounterCell[]` 返回弱一致近似值（详见 [Java 集合框架](./java-collections)）。
- **`CopyOnWriteArrayList`**：读完全无锁，写时加锁复制整份底层数组，适合**读极多、写极少**的监听器/配置白名单列表，读视图为弱一致快照。
- **`BlockingQueue` 家族**：

| 实现 | 特点 | 典型场景 |
|------|------|---------|
| `ArrayBlockingQueue` | 有界、基于数组、可选公平 | 线程池 `workQueue`、背压限流（生产首选） |
| `LinkedBlockingQueue` | 默认无界（`Integer.MAX_VALUE`）、读写双锁 | 吞吐高，**务必显式指定容量**防 OOM |
| `SynchronousQueue` | 容量 0，生产消费直接交接 | `CachedThreadPool` 底层 |
| `PriorityBlockingQueue` / `DelayQueue` | 无界优先级 / 到期出队 | 优先级调度 / 延迟任务 |

---

### CompletableFuture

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

---

## 现代并发工具与高性能模式

### LongAdder 原理：分段累加的设计

高并发下 `AtomicLong` 所有线程争抢同一个 `base` 变量，大量 CAS 失败自旋导致吞吐下降。`LongAdder`（JDK 8）采用 **`base + Cell[]` 分段散列写入 + `sum()` 汇总读取**，大幅降低热点竞争；但 `sum()` **不是强一致快照**，也没有“改完立刻返回精确新值”的语义，因此适合统计计数，不适合库存扣减或全局序列号生成。

### StampedLock：读多写少的乐观读神器

`StampedLock`（JDK 8）是为**读极多、写极少**场景优化的锁。相比 `ReentrantReadWriteLock` 提供**乐观读模式**——读时不上锁，写完后再验证。

#### 三种模式

```java
StampedLock lock = new StampedLock();

// 1. 写锁（独占）
long stamp = lock.writeLock();
try { /* 写操作 */ }
finally { lock.unlockWrite(stamp); }

// 2. 悲观读锁（共享）
long stamp = lock.readLock();
try { /* 读操作 */ }
finally { lock.unlockRead(stamp); }

// 3. 乐观读（无锁！只标记一个 stamp）
long stamp = lock.tryOptimisticRead();
int currentX = x, currentY = y;          // 不上锁直接读
if (!lock.validate(stamp)) {              // 验证读期间是否有写
    stamp = lock.readLock();              // 失败回退到悲观读
    try { currentX = x; currentY = y; }
    finally { lock.unlockRead(stamp); }
}
```

#### 三种锁对比

| 维度 | `synchronized` | `ReentrantReadWriteLock` | **`StampedLock`** |
|------|---------------|------------------------|-----------------|
| **读读并发** | ❌ | ✅ | ✅ |
| **乐观读（无锁）** | ❌ | ❌ | **✅** |
| **可重入** | ✅ | ✅ | ❌（陷阱！）|
| **可中断** | ❌ | ✅ | ✅ |
| **条件变量** | ✅ | ✅ | ❌ |
| **适用** | 简单同步 | 读多写少 | **读极多 + 短写**（如配置/路由表）|

::: warning ⚠️ StampedLock 三大坑

1. **不可重入**——同一线程二次获取会死锁
2. **不支持 Condition** —— 不能做经典的"等待-通知"
3. **乐观读期间读到的字段可能被部分修改** —— 必须用 final / volatile 保护

:::

### 生产者-消费者模式（Producer-Consumer）

最经典的**并发解耦模式**：生产者只造数据、消费者只处理数据，中间通过**有界队列**隔开，两边速度不一致由队列吸收。Java 的线程池、Reactor 事件循环、Kafka 消费者，本质都是这个模式的不同形态。

#### 模型与三要素

```
┌──────────┐   put()    ┌─────────────┐   take()   ┌──────────┐
│ Producer │ ────────▶ │  Buffer     │ ────────▶ │ Consumer │
│  (N 个)  │  满则阻塞  │ (有界队列)  │  空则阻塞  │  (M 个)  │
└──────────┘            └─────────────┘            └──────────┘
```

| 角色 | 职责 | 阻塞条件 |
|------|------|---------|
| **生产者** | 生成任务放进队列 | 队列**满** → 阻塞 / 丢弃 / 降级 |
| **缓冲区** | 线程安全的有界容器 | — |
| **消费者** | 从队列取任务处理 | 队列**空** → 阻塞 |

**为什么必须有界？** 无界队列 = 没有背压，生产者一旦快于消费者就会堆积到 OOM（`Executors.newFixedThreadPool` 的著名陷阱）。

#### Java 三种实现

**① BlockingQueue（首选）**

```java
BlockingQueue<Task> queue = new ArrayBlockingQueue<>(1000);

// 生产者
Runnable producer = () -> {
    while (running) {
        Task t = produce();
        queue.put(t);                                // 满则阻塞
        // 或 queue.offer(t, 100, MILLISECONDS);     // 带超时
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

**② BlockingQueue 选型**

| 实现 | 特点 | 适用 |
|------|------|------|
| `ArrayBlockingQueue` | 数组、有界、单锁、可选公平 | **生产首选** |
| `LinkedBlockingQueue` | 链表、双锁（put/take 分离）、**默认无界** | 吞吐高，但**容量必须显式传** |
| `SynchronousQueue` | 容量 0，直接交接 | `newCachedThreadPool` 底层 |
| `LinkedTransferQueue` | `transfer()` 等消费者拿走才返回 | 极致低延迟 |
| `PriorityBlockingQueue` | 堆排序、**无界** | 任务有优先级 |
| `DelayQueue` | 元素到期才能取出 | 定时任务、缓存过期 |

**③ Lock + Condition（手写，面试题原型）**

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
2. 用**两个独立 Condition**（notFull / notEmpty）—— 一个 Condition + `signalAll()` 会有惊群
3. **业务处理放在锁外** —— 临界区只保留入队/出队，缩短持锁时间
4. 释放锁必须放 `finally` —— 否则异常时永久占锁
:::

#### 工程化关键点

| 维度 | 方案 |
|------|------|
| **优雅关闭** | 毒丸（Poison Pill）/ `interrupt()` + 检查标志 / `ExecutorService.shutdown()` |
| **背压策略** | 4 种线程池拒绝策略：Abort / CallerRuns / Discard / DiscardOldest |
| **批量消费** | `queue.drainTo(buffer, 100)` 一次取多条，**减少锁竞争 10×+** |
| **监控指标** | 队列长度、入队/出队 TPS、阻塞次数、平均等待时间 |
| **持久化版本** | Kafka / RocketMQ —— 跨进程、跨机器的"分布式生产者-消费者" |

::: tip 一句话本质
**Java 线程池就是生产者-消费者**：`submit()` 是生产，Worker 线程是消费者，`workQueue` 是缓冲区，拒绝策略就是队列满的降级方案。
:::

#### 端到端可运行示例（main + 监控 + 优雅关闭 + 毒丸）

下面是一个**完整可运行**的版本，包含面试官常追问的所有细节：多生产者多消费者、毒丸停机、监控线程、批量消费、性能统计。

```java
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.LongAdder;

public class ProducerConsumerDemo {

    /** 任务对象 */
    record Task(long id, String payload) {}

    /** 毒丸：消费者收到它就退出，避免硬中断丢任务 */
    private static final Task POISON_PILL = new Task(-1L, "POISON");

    public static void main(String[] args) throws InterruptedException {
        final int PRODUCERS = 3;
        final int CONSUMERS = 4;
        final int QUEUE_CAP = 1000;
        final int RUN_SECONDS = 10;

        BlockingQueue<Task> queue = new ArrayBlockingQueue<>(QUEUE_CAP);

        // ====== 指标 ======
        LongAdder produced = new LongAdder();
        LongAdder consumed = new LongAdder();
        LongAdder rejected = new LongAdder();
        var running = new java.util.concurrent.atomic.AtomicBoolean(true); // 局部变量不能用 volatile

        // ====== 监控线程 ======
        ScheduledExecutorService monitor = Executors.newSingleThreadScheduledExecutor(
            r -> { Thread t = new Thread(r, "monitor"); t.setDaemon(true); return t; });
        monitor.scheduleAtFixedRate(() -> System.out.printf(
            "[mon] qsize=%4d  produced=%d  consumed=%d  rejected=%d%n",
            queue.size(), produced.sum(), consumed.sum(), rejected.sum()),
            1, 1, TimeUnit.SECONDS);

        // ====== 启动生产者 ======
        ExecutorService producerPool = Executors.newFixedThreadPool(PRODUCERS,
            namedThread("producer"));
        for (int i = 0; i < PRODUCERS; i++) {
            final int pid = i;
            producerPool.submit(() -> {
                long seq = 0;
                while (running.get()) {
                    Task t = new Task(seq++, "p" + pid + "-" + seq);
                    try {
                        // 满则等待最多 100ms,超时则计入拒绝
                        if (queue.offer(t, 100, TimeUnit.MILLISECONDS)) {
                            produced.increment();
                        } else {
                            rejected.increment();    // 背压：可改成丢弃 / CallerRuns / 入 DB
                        }
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        return;
                    }
                }
            });
        }

        // ====== 启动消费者（批量消费 + 毒丸优雅退出）======
        ExecutorService consumerPool = Executors.newFixedThreadPool(CONSUMERS,
            namedThread("consumer"));
        for (int i = 0; i < CONSUMERS; i++) {
            consumerPool.submit(() -> {
                List<Task> batch = new ArrayList<>(64);
                try {
                    while (true) {
                        // 阻塞拿第一条
                        Task first = queue.take();
                        if (first == POISON_PILL) return;       // ★ 收到毒丸退出
                        batch.add(first);

                        // 顺手批量取（减少锁竞争）
                        queue.drainTo(batch, 63);

                        for (Task t : batch) {
                            if (t == POISON_PILL) return;
                            handle(t);                          // 真正业务
                            consumed.increment();
                        }
                        batch.clear();
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });
        }

        // ====== 运行 N 秒后优雅关闭 ======
        Thread.sleep(Duration.ofSeconds(RUN_SECONDS).toMillis());
        System.out.println("[main] stop signal sent");

        running.set(false);                                     // 1) 生产者退出循环
        producerPool.shutdown();
        producerPool.awaitTermination(5, TimeUnit.SECONDS);

        // 2) 给每个消费者投一颗毒丸
        for (int i = 0; i < CONSUMERS; i++) queue.put(POISON_PILL);

        consumerPool.shutdown();
        consumerPool.awaitTermination(10, TimeUnit.SECONDS);
        monitor.shutdownNow();

        System.out.printf("[main] DONE  produced=%d  consumed=%d  rejected=%d  remain=%d%n",
            produced.sum(), consumed.sum(), rejected.sum(), queue.size());
    }

    private static void handle(Task t) {
        // 模拟业务耗时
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

### 现代版生产者-消费者：CompletableFuture / 虚拟线程

**JDK 21+ 时代**，传统"线程池 + BlockingQueue"在很多场景被两个新方案补充。**面试高频追问**：「**有了虚拟线程，还需要 BlockingQueue 和并发限制吗？**」

#### 版本 A：CompletableFuture 异步编排

适合**已知数量的并行任务 fan-out / fan-in**（如批量调用 N 个下游接口聚合结果）：

```java
public class CompletableFutureDemo {

    public static void main(String[] args) {
        ExecutorService pool = Executors.newFixedThreadPool(16);
        List<Long> userIds = List.of(1L, 2L, 3L, 4L, 5L);

        // fan-out: 先提交全部异步任务，收集所有 Future
        List<CompletableFuture<User>> futures = userIds.stream()
            .map(id -> CompletableFuture.supplyAsync(() -> fetchUser(id), pool)
                .orTimeout(3, TimeUnit.SECONDS)                  // 单个任务超时
                .exceptionally(ex -> User.empty(id)))            // 兜底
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

#### 版本 B：虚拟线程（JDK 21+）—— 避开守护线程退出与 Stream 串行化两大坑

虚拟线程天然是 **daemon 线程**：如果只 `join` 分发线程而放任工作虚拟线程后台运行，主线程退出后 JVM 会直接终止尚未完成的工作线程。因此应通过 `try (var executor = Executors.newVirtualThreadPerTaskExecutor())` 统一管理所有子任务生命周期，并用 **`Semaphore`** 限制对下游 DB / RPC 的最大并发（虚拟线程不再靠“线程池大小”限流）：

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

            // 分发循环：把工作提交给 workerExec，而不是裸调 Thread.startVirtualThread 丢给 daemon 自生自灭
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
        } // ★ 离开作用域自动 shutdown + awaitTermination，确保全部虚拟工作线程执行完毕
    }

    /** ② 批量任务并行：必须分两步（先收集 Future 再统一 get），并用 Semaphore 保护下游 */
    public static List<User> batchFetch(List<Long> ids, int maxConcurrency) {
        Semaphore limit = new Semaphore(maxConcurrency);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            // ★ 第一步：先收集全部 Future，触发所有任务并发提交
            // 千万不要写成 ids.stream().map(executor::submit).map(Future::get).toList()！
            // Stream 是惰性逐元素求值的，连写两次 map 会变成“提交第 1 个 -> 阻塞等第 1 个完成 -> 再提交第 2 个”的完全串行！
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

            // ★ 第二步：全部提交后再统一获取结果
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

#### 三方案决策表（2026 必备）

| 场景 | 推荐方案 |
|------|---------|
| **持续无界事件流**（监控、日志、Kafka 消费）| **BlockingQueue + 线程池**（资源可控）或 **虚拟线程 + 直接 spawn**（JDK 21+ 简单场景）|
| **已知数量批量任务 fan-out**（聚合 N 个 RPC）| **CompletableFuture + 线程池** 或 **`newVirtualThreadPerTaskExecutor()`** |
| **高并发 I/O 业务（API 处理）** | **虚拟线程**（一行 `spring.threads.virtual.enabled=true`） |
| **CPU 密集型并行** | `ForkJoinPool` / `parallelStream` |
| **百万级 TPS 单机内存队列** | **Disruptor**（详见下节） |
| **跨进程跨机器** | Kafka / RocketMQ / RabbitMQ |

::: tip 💡 「虚拟线程让 BlockingQueue 过时了吗？」标准回答
**没有**，定位变了：
- **队列依然是"背压 + 削峰"工具**——虚拟线程能轻松创建 100 万个，但**不代表下游能处理 100 万 QPS**；队列是显式的"系统消化能力"声明
- **虚拟线程让"消费者池"几乎消失**——每条消息直接 `Thread.startVirtualThread()`，不再为线程数量设计
- **CompletableFuture 仍然有用**——它是"**异步编排表达式**"，虚拟线程是"**廉价线程**"，两者正交
:::

### Disruptor：单机百万 TPS 的无锁队列

LMAX Disruptor 是 2010 年开源的**高性能内存队列**，性能比 `BlockingQueue` 高 10-100 倍。**Log4j 2、Apache Storm、Spring Cloud Stream** 都在底层使用它。

#### 为什么比 BlockingQueue 快

| 痛点（BlockingQueue）| Disruptor 怎么解 |
|-----------------|--------------|
| ReentrantLock 锁竞争 | **CAS + 内存屏障**，完全无锁 |
| 链表节点频繁分配/GC | **预分配环形数组（Ring Buffer）** |
| 多线程访问共享变量导致 **伪共享（False Sharing）** | **Cache Line Padding** 强制对齐 64 字节 |
| 生产者/消费者通过 head/tail 双指针 → 缓存乒乓 | **Sequence 单调递增**，独立缓存行 |

#### Ring Buffer 核心结构

```
       producer
          ↓
   ┌───┬───┬───┬───┬───┬───┬───┬───┐
   │ 0 │ 1 │ 2 │ 3 │ 4 │ 5 │ 6 │ 7 │  ← 预分配的固定大小数组（2^n）
   └───┴───┴───┴───┴───┴───┴───┴───┘
                ↑              ↑
            consumer 1     consumer 2
```

- **数组替代链表**：CPU 缓存友好（顺序访问）+ 零 GC 压力
- **2 的幂次取模**：`index = sequence & (size - 1)`，比 `%` 快 10×
- **多消费者依赖图**：Consumer B 可以等 Consumer A 处理完同一事件再处理

#### 最小示例

```java
// 1. 定义事件
public static class LongEvent { private long value; /* ... */ }

// 2. 创建 Disruptor
Disruptor<LongEvent> disruptor = new Disruptor<>(
    LongEvent::new, 1024,           // 工厂 + 环形大小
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
| **单 JVM 内、极致低延迟** | Disruptor（金融交易、日志、游戏循环）|
| **跨进程 / 跨机器** | Kafka / RocketMQ（持久化 + 网络）|
| **简单线程间通信** | `BlockingQueue`（实现简单、足够好）|
| **响应式编程** | Reactor / RxJava |

### Caffeine：现代 JVM 缓存事实标准

Caffeine（JDK 8+，Spring Boot 2 起默认本地缓存）已经全面替代 Guava Cache。**核心改进是 W-TinyLFU 淘汰算法**，命中率比 LRU 高 10-30%。

#### W-TinyLFU 一句话原理

```
传统 LRU: 只看"最近用过"
  → 偶发的批量扫描会冲掉热点
  
W-TinyLFU: 看"最近 + 频率"
  ├── Window LRU（1%）：保护新进来的"未来可能成为热点"
  └── Main Cache（99%）：基于近似计数（Count-Min Sketch）的 LFU
  → 抗扫描污染、命中率高
```

#### 关键能力对比

| 维度 | Guava Cache | **Caffeine** |
|------|------------|------------|
| **淘汰算法** | LRU | **W-TinyLFU**（命中率高 10-30%）|
| **异步加载** | ❌ | ✅（`asyncLoadAll`）|
| **刷新策略** | refreshAfterWrite | **refreshAfterWrite + 后台 refresh** |
| **统计** | 简单 | 完整 + 低开销 |
| **基准 QPS** | 1× | **3-5×** |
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
请求 → Caffeine（本地，纳秒级，10K QPS/节点）
        ↓ miss
       Redis（中心，毫秒级，跨节点共享）
        ↓ miss
       DB
```

详见 [缓存策略 — L1/L2 分层缓存](../system-design/caching-strategies)。

### ForkJoinPool：CPU 密集型并行计算

`ForkJoinPool` 是 JDK 7 引入的"分治并行"线程池，**`parallelStream()` 和 `CompletableFuture` 默认线程池**都是它（`commonPool`）。

#### 工作窃取（Work-Stealing）核心思想

```
线程 1 的任务队列: [T1, T2, T3, T4]    （从队尾 push/pop，LIFO）
线程 2 的任务队列: [T5, T6]             （处理完了）
                        ↓
线程 2 从线程 1 的队头偷一个: 偷走 T1
                        ↓
减少了线程闲置，比传统 ThreadPool 利用率高
```

#### vs ThreadPoolExecutor

| 维度 | `ThreadPoolExecutor` | `ForkJoinPool` |
|------|---------------------|---------------|
| **任务队列** | 一个全局队列 | **每个线程独立队列 + 工作窃取** |
| **适用任务** | I/O 密集、独立任务 | **CPU 密集、可分治的任务** |
| **任务粒度** | 中等 | 越细越好（递归分治）|
| **典型场景** | Web 请求处理 | 大数组计算、归并排序、AI 推理 |

#### parallelStream 的陷阱

```java
// ❌ 错误：用 commonPool 跑慢的 I/O，会拖累整个 JVM
list.parallelStream().forEach(this::callRemoteApi);

// ✅ 正确：传入独立 ForkJoinPool
ForkJoinPool customPool = new ForkJoinPool(20);
customPool.submit(() -> list.parallelStream().forEach(this::callRemoteApi)).get();
```

`commonPool` 是**全 JVM 共享**的，被你的慢任务占满后，其他依赖它的代码（包括 `CompletableFuture`、`parallelStream`）全部受影响。

### VarHandle / Atomic 家族对比（JDK 9+）

`VarHandle` 是 JDK 9 的"`sun.misc.Unsafe` 的官方替代"，提供**字段级别的原子操作 + 内存屏障控制**。

```java
// 替代 AtomicReferenceFieldUpdater + Unsafe 的现代方案
private static final VarHandle VALUE_HANDLE;
private volatile long value;
static {
    try {
        VALUE_HANDLE = MethodHandles.lookup()
            .findVarHandle(MyClass.class, "value", long.class);
    } catch (ReflectiveOperationException e) { throw new Error(e); }
}

// 多种内存语义
VALUE_HANDLE.compareAndSet(this, 0L, 1L);          // CAS
VALUE_HANDLE.getAndAdd(this, 5L);                  // 原子加
VALUE_HANDLE.setRelease(this, 10L);                // Release 语义
long v = (long) VALUE_HANDLE.getAcquire(this);     // Acquire 语义
```

**何时用 VarHandle**：库作者、需要细粒度内存语义控制。**应用层用 `AtomicXxx` / `LongAdder` 即可**。

### 限流器：从 Guava RateLimiter 到分布式令牌桶

限流是高并发系统的标配防线。Java 单机方案首选 Guava `RateLimiter`（令牌桶），多实例部署必须升级到 **Redis + Lua 的分布式令牌桶**才能跨节点共享状态。

#### 四大算法心智模型

| 算法 | 一句话 | 突发流量 | 平滑度 | 实现复杂度 |
|------|--------|---------|--------|-----------|
| **计数器（固定窗口）** | 每秒清零计数 | 容许 | ❌ 边界双倍流量 | ⭐ |
| **滑动窗口** | 用环形数组细分小窗口 | 部分 | ✅ | ⭐⭐ |
| **漏桶（Leaky Bucket）** | 出口恒定速率，水太多就溢出 | ❌ 严格匀速 | ✅✅ | ⭐⭐ |
| **令牌桶（Token Bucket）** | 桶里攒令牌，请求扣令牌 | ✅ 允许突发 | ✅ | ⭐⭐ |

**业务首选令牌桶** —— 既能限平均速率，又允许短时突发（攒着的令牌可一次性消费）。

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

**两种模式**：
- `SmoothBursty`（默认）—— 允许突发，桶最多攒 `permitsPerSecond` 个令牌
- `SmoothWarmingUp` —— 慢启动，冷却后速率从低到高线性增长，**防数据库刚启动被打挂**

::: warning Guava RateLimiter 的硬伤
1. **仅单机**：8 个实例 × 100 QPS = 实际 800 QPS，与目标偏差 8 倍
2. **不能动态调整阈值**：改值要重启
3. **不支持分布式协同**：跨节点不感知
:::

#### 分布式：Redis + Lua 手写令牌桶（面试高频手写题）

**核心思路**：把“桶状态（剩余令牌数 + 上次补令牌时间戳）”存到 Redis Hash，每次请求用 **Lua 脚本** 原子地完成“统一时间源惰性补令牌 + 扣减 + 动态续期写回”。

**两个常见 Bug 必须避免**：
1. **不能依赖各应用节点本地时钟**：不同机器时钟偏移或 NTP 回拨，会导致 `now - lastTs` 异常甚至把 `ts` 写回更早时间，引起**重复补发令牌**。应统一使用 Redis 服务端 `TIME` 命令，并在回拨时保证时间戳单调不减（`effectiveNow = math.max(now, lastTs)`）。
2. **不能硬编码 `PEXPIRE 60000`**：若满桶恢复时间 `ceil(capacity / rate)` 超过 60 秒，键提前过期会直接把空桶重置为满桶，导致限流被击穿；应按 `ceil(capacity / rate)` 动态计算安全 TTL（例如取 2 倍满桶时间，且设置合理下限）。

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

### 选型速查（生产黄金一张表）

| 场景 | 选什么 |
|------|------|
| 高并发计数 | **LongAdder**（高并发） / AtomicLong（低并发）|
| 读极多 + 短写（配置/路由表） | **StampedLock** + 乐观读 |
| 读多写少（缓存等）| `ReentrantReadWriteLock` |
| 简单线程间通信 / 生产者-消费者 | **`ArrayBlockingQueue`**（有界、单锁、生产首选）|
| 极致单机消息队列 | **Disruptor** |
| 本地缓存 | **Caffeine**（替代 Guava）|
| CPU 密集分治计算 | **ForkJoinPool** + 自定义实例 |
| 库级原子字段 + 内存屏障 | **VarHandle**（替代 Unsafe）|
| 单机 / 分布式限流 | **Guava / Bucket4j**、**Redis + Lua / Sentinel / Redisson** |
| 异步编排 / 虚拟线程 | `CompletableFuture` / `Executors.newVirtualThreadPerTaskExecutor()` + `Semaphore` |

---

## 面试常问 & 怎么答

下面不再重复前文基础定义，只聚焦面试官最常用来区分深度的**反例与边界追问**：

### 1. 线程池：为什么“核心线程先满 → 队列满 → 才扩非核心线程”？如果队列无界会发生什么？

- **机制**：`ThreadPoolExecutor` 优先用队列缓冲突发请求，只有队列放不下才创建额外线程。
- **反例与追问**：如果像 `Executors.newFixedThreadPool` 那样使用无界 `LinkedBlockingQueue`，`maximumPoolSize` 形同虚设，任务无限堆积导致堆 OOM；反过来，如果是**低延迟 I/O 场景**（如 Tomcat / Dubbo 业务池），标准策略会先把任务塞进长队列导致 P99 飙升，因此 Tomcat 定制了 `TaskQueue`（线程未达最大数时优先扩容线程，而不是死等队列满）。

### 2. AQS 与锁：为什么非公平锁吞吐高于公平锁？公平锁有哪些代价？

- **机制**：AQS 通过 `volatile int state` + CLH 双向等待队列协调争抢。非公平锁在 `lock()` 入口先直接 CAS 抢一次锁，抢不到再入队；公平锁则通过 `hasQueuedPredecessors()` 检查队头是否有等待者。
- **反例与追问**：刚释放锁的线程释放后，新到达的线程此刻正在 CPU 上运行，立即抢到锁可以直接执行并释放，省去一次唤醒队头线程的内核上下文切换；而公平锁强制挂起新线程、唤醒队头线程，高竞争下切换开销明显更高，但也因此避免线程饥饿。

### 3. CAS 与 LongAdder：什么时候不能用 LongAdder 替代 AtomicLong？

- **机制**：CAS 靠硬件指令 `CMPXCHG` 比较并交换，存在 **ABA 问题**（需 `AtomicStampedReference` 加版本戳）和**高并发自旋开销**；`LongAdder` 通过 `base + Cell[]` 分段散列写竞争。
- **反例与追问**：`LongAdder.sum()` 遍历求和时**不加全局锁，不是强一致快照**，也没有 `compareAndSet` / `incrementAndGet` 返回精确新值的语义。因此像**库存扣减、全局递增序号生成**这类需要强一致或“改完立刻用结果决策”的场景必须用 `AtomicLong` / 锁，而统计埋点/QPS 计数才用 `LongAdder`。

### 4. 虚拟线程：把固定线程池换成虚拟线程后，为什么下游数据库反而被打挂了？

- **机制**：虚拟线程将并发承载能力从数百提升到数十万，移除了“线程池大小”这层隐式并发上限。
- **反例与追问**：线程池过去顺带起到了限流作用；改用 `newVirtualThreadPerTaskExecutor()` 后必须用 **`Semaphore`** 显式限制对 DB/下游 RPC 的并发数，同时避免 Stream `.map(submit).map(get)` 写成串行，并在 JDK 21–23 中避开 `synchronized` 内阻塞 I/O（改用 `ReentrantLock`；JDK 24 JEP 491 已解决 pinning）。

### 5. ThreadLocal：既然 key 是弱引用，为什么还会内存泄漏？

- **机制**：弱引用只能保证外部不再引用 `ThreadLocal` 实例时 key 被回收，但 `Entry.value` 仍是强引用；线程池中的线程长期存活，若后续不再访问该 `ThreadLocalMap`，陈旧 Entry 无法被启发式清理。
- **追问延伸**：除了在 `finally` 中调用 `remove()`，JDK 21+ 虚拟线程场景还应关注 `ScopedValue`（不可变、作用域结束自动清理，避免百万虚拟线程各持一份 `ThreadLocalMap`）。

---

## 看到什么就先想到这类

| 见到这个关键词 | 先想到 |
|-------------|------|
| 线程池、任务队列、拒绝、OOM | `ThreadPoolExecutor` 7 参数 + 有界队列 + 明确拒绝策略 |
| 公平锁、可重入、条件变量 | `ReentrantLock` → AQS `state` + CLH 队列 |
| 并发计数、许可、倒计时 | `Semaphore` / `CountDownLatch` → AQS 共享模式 |
| 无锁、高并发计数、ABA | CAS → `AtomicXxx` / `AtomicStampedReference` / `LongAdder` |
| 线程上下文、线程池串数据 | `ThreadLocal`（`finally` 中 `remove`） / JDK 21+ `ScopedValue` |
| 高并发 Map / 读多写少 | `ConcurrentHashMap` / `CopyOnWriteArrayList` / `StampedLock` |
| 批量异步编排 / 虚拟线程限流 | `CompletableFuture` / `newVirtualThreadPerTaskExecutor` + `Semaphore` |
| 分布式限流、时钟偏移、TTL | Redis + Lua（`TIME` 防漂移/回拨 + 按 `ceil(capacity / rate)` 动态续期） |
