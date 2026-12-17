---
title: Java 并发原理（JMM、锁与 AQS）
---

# Java 并发原理（JMM、锁与 AQS）

<span class="dig-tag dig-tag--category">编程语言</span>
<span class="dig-tag dig-tag--hard">高级</span>
<span class="dig-tag dig-tag--hot">高频</span>

> **系列导航**：本页为 Java 并发上篇，聚焦 JMM、`volatile`、`synchronized` 锁升级、CAS/ABA、`AQS`、`ReentrantLock`/`ReadWriteLock`/`StampedLock` 与 `ThreadLocal`/`ScopedValue`。线程池、`ConcurrentHashMap`、协作同步器、`CompletableFuture`、虚拟线程及限流实战请阅读下篇 [Java 并发工具、线程池与虚拟线程](./java-concurrency-tools)。

::: tip 💡 核心要点
理解 Java 并发的底层基石：从 JMM 与 happens-before 出发，掌握 `volatile` 可见性/有序性边界、`synchronized` 锁升级路径、CAS 与 ABA/分段累加、`AQS`（`state` + CLH 队列）及 `StampedLock` 乐观读，并厘清 `ThreadLocal` 弱引用内存泄漏机理与 `ScopedValue` 演进。
:::

## Java 并发体系与锁升级总览

```mermaid
flowchart LR
    subgraph L1["硬件与内存模型层"]
        JMM["JMM 主内存 / 工作内存<br/>happens-before 与内存屏障"]
        HW["CPU 原子指令 CMPXCHG<br/>volatile 可见性与有序性"]
        JMM --> HW
    end
    subgraph L2["JVM 内置锁升级路径"]
        U["无锁"] --> B["偏向锁<br/>JDK 15 默认禁用"]
        B --> LW["轻量级锁<br/>栈帧 CAS 自旋"]
        LW --> H["重量级锁<br/>ObjectMonitor 阻塞"]
    end
    subgraph L3["JUC 显式锁与隔离层"]
        AQS["AQS: volatile state + CLH 队列"]
        LOCKS["ReentrantLock / ReadWriteLock<br/>StampedLock 乐观读"]
        TL["ThreadLocal 弱引用键<br/>JDK 21+ ScopedValue"]
        AQS --> LOCKS
    end
    HW --> U
    HW --> AQS
```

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

### `synchronized` 与锁升级

`synchronized` 是 JVM 内置的监视器锁（Monitor），支持可重入、保证原子性/可见性/有序性。HotSpot 通过对象头中的 **Mark Word** 记录锁状态，在竞争加剧时按需升级，避免无竞争场景直接陷入内核态阻塞：

| 阶段 | Mark Word 状态 | 适用场景与机制 |
|------|---------------|--------------|
| **无锁** | 存对象哈希码、分代年龄 | 无线程同步 |
| **偏向锁** | 记录偏向线程 ID | 单线程反复进入同一锁（**JDK 15 JEP 374 起默认禁用并标记废弃**，因现代应用撤销开销常高于收益） |
| **轻量级锁** | 指向栈帧中的 Lock Record | 多线程交替执行、低竞争；通过 CAS 替换 Mark Word 与短时自适应自旋避免阻塞 |
| **重量级锁** | 指向 `ObjectMonitor` | 高竞争或自旋失败；未抢到锁的线程进入 `EntryList` 挂起，涉及用户态/内核态切换 |

> **选型原则**：常规同步优先用 `synchronized`（JVM 持续优化锁消除、锁粗化且无忘解锁风险）；需要**可中断、超时获取、公平锁、多条件变量（`Condition`）或读写分离**时选用基于 AQS 的 `ReentrantLock` / `ReadWriteLock` / `StampedLock`。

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

### ThreadLocal 与 ScopedValue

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

## 原子类进阶与读写锁

### LongAdder 原理：分段累加的设计

高并发下 `AtomicLong` 所有线程争抢同一个 `base` 变量，大量 CAS 失败自旋导致吞吐下降。`LongAdder`（JDK 8）采用 **`base + Cell[]` 分段散列写入 + `sum()` 汇总读取**，大幅降低热点竞争；但 `sum()` **不是强一致快照**，也没有“改完立刻返回精确新值”的语义，因此适合统计计数，不适合库存扣减或全局序列号生成。

### VarHandle / Atomic 家族对比（JDK 9+）

`VarHandle` 是 JDK 9 引入的 `sun.misc.Unsafe` 官方替代方案，提供**字段级别的原子操作 + 细粒度内存屏障控制**：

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

**何时用 VarHandle**：基础库作者、需要精确内存序（Acquire/Release/Opaque）控制；业务开发直接使用 `AtomicXxx` / `LongAdder` 即可。

### ReentrantReadWriteLock 与读写分离

`ReentrantReadWriteLock` 基于 AQS 将 32 位 `state` 拆分为**高 16 位（读锁重入次数，共享模式）**与**低 16 位（写锁重入次数，独占模式）**，支持读读并发、读写互斥、写写互斥，并允许**锁降级**（持有写锁时获取读锁再释放写锁，保证数据可见性），不支持锁升级（易死锁）。在读极多写极少的极端场景下，读锁仍需 CAS 修改 `state` 造成缓存行竞争，此时可用下面的 `StampedLock` 乐观读进一步优化。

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
3. **乐观读期间读到的字段可能被部分修改** —— 必须用 final / volatile 保护，且在 `validate(stamp)` 通过后再使用读取结果

:::

---

## 面试常问 & 怎么答（原理篇）

下面聚焦并发底层原理最常用来区分深度的**反例与边界追问**（线程池与虚拟线程面试题见下篇 [Java 并发工具、线程池与虚拟线程](./java-concurrency-tools)）：

### 1. AQS 与锁：为什么非公平锁吞吐高于公平锁？公平锁有哪些代价？

- **机制**：AQS 通过 `volatile int state` + CLH 双向等待队列协调争抢。非公平锁在 `lock()` 入口先直接 CAS 抢一次锁，抢不到再入队；公平锁则通过 `hasQueuedPredecessors()` 检查队头是否有等待者。
- **反例与追问**：刚释放锁的线程释放后，新到达的线程此刻正在 CPU 上运行，立即抢到锁可以直接执行并释放，省去一次唤醒队头线程的内核上下文切换；而公平锁强制挂起新线程、唤醒队头线程，高竞争下切换开销明显更高，但也因此避免线程饥饿。

### 2. CAS 与 LongAdder：什么时候不能用 LongAdder 替代 AtomicLong？

- **机制**：CAS 靠硬件指令 `CMPXCHG` 比较并交换，存在 **ABA 问题**（需 `AtomicStampedReference` 加版本戳）和**高并发自旋开销**；`LongAdder` 通过 `base + Cell[]` 分段散列写竞争。
- **反例与追问**：`LongAdder.sum()` 遍历求和时**不加全局锁，不是强一致快照**，也没有 `compareAndSet` / `incrementAndGet` 返回精确新值的语义。因此像**库存扣减、全局递增序号生成**这类需要强一致或“改完立刻用结果决策”的场景必须用 `AtomicLong` / 锁，而统计埋点/QPS 计数才用 `LongAdder`。

### 3. ThreadLocal：既然 key 是弱引用，为什么还会内存泄漏？

- **机制**：弱引用只能保证外部不再引用 `ThreadLocal` 实例时 key 被回收，但 `Entry.value` 仍是强引用；线程池中的线程长期存活，若后续不再访问该 `ThreadLocalMap`，陈旧 Entry 无法被启发式清理。
- **追问延伸**：除了在 `finally` 中调用 `remove()`，JDK 21+ 虚拟线程场景还应关注 `ScopedValue`（不可变、作用域结束自动清理，避免百万虚拟线程各持一份 `ThreadLocalMap`）。

---

> **继续阅读**：下一篇进入工程实战与现代并发工具——[Java 并发工具、线程池与虚拟线程](./java-concurrency-tools)（覆盖 `ThreadPoolExecutor`、`ForkJoinPool`、`ConcurrentHashMap`、协作同步器、`CompletableFuture`、虚拟线程、Disruptor、Caffeine 与分布式限流）。
