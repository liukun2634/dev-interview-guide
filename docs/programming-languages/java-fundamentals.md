---
title: Java 基础原理
---

# Java 基础原理 Java Fundamentals

<span class="dig-tag dig-tag--category">编程语言</span>
<span class="dig-tag dig-tag--hard">⭐⭐⭐ 高级</span>
<span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点
本页聚焦 **Java 语言与基础核心**：对象模型（值传递、`String` 不可变与常量池、`Integer` 缓存、`equals`/`hashCode` 契约、`final` 与接口/抽象类）、泛型（类型擦除与 PECS）、异常体系、反射/注解/动态代理与 SPI；并与 [Java 集合框架](./java-collections)、[JVM 深入](./jvm-internals)、[Java 并发编程](./java-concurrency) 保持明确分工，避免重复展开。
:::

## 对象模型与语言基础

### 值传递（Java 没有引用传递）

Java 中所有方法参数传递都是**按值传递（Pass-by-Value）**：
- 基本类型传递的是数值副本，方法内修改不影响调用方；
- 引用类型传递的是**对象引用地址的副本**——通过该副本可以修改对象内部字段，但把形参重新指向新对象不会影响外部实参。

### String 不可变性与常量池

```java
public final class String {
    private final byte[] value; // JDK 9+ Compact Strings（LATIN1 占 1 字节，UTF-16 占 2 字节）；JDK 8 为 char[]
    private final byte coder;
    private int hash;           // 惰性缓存 hashCode
}
```

**为什么设计成不可变？**
1. **安全性**：文件路径、类名、数据库连接 URL/SQL 都用 `String` 传递，不可变性避免了“校验通过后被其他线程篡改”的 TOCTOU 风险。
2. **性能与缓存**：`hashCode()` 只需计算一次即可缓存，适合作为 `HashMap` 的 key；字符串常量池也只有在不可变前提下才能安全复用同一对象。
3. **线程安全**：不可变对象天然可多线程共享，无需同步。

**常见细节**：
- `String s1 = "ab"` 指向字符串常量池；`new String("ab")` 会在堆上新建对象。
- **循环拼接必须用 `StringBuilder`**（单线程无锁）；`StringBuffer` 方法级 `synchronized` 线程安全但现代代码较少使用。
- JDK 7+ 字符串常量池位于**堆**中；`s.intern()` 若池中尚无等值字符串，会将当前堆对象引用放入常量池，而非再复制一份。

### Integer 缓存与包装类型

`Integer.valueOf(int)` 默认缓存 **`-128 ~ 127`** 的实例（上限可通过 `-XX:AutoBoxCacheMax=N` 调整）：

```java
Integer a = 127, b = 127; // true（命中 IntegerCache）
Integer c = 128, d = 128; // false（各自 new 新对象）
Objects.equals(c, d);     // true：包装类型比较值一律用 equals / Objects.equals
```

### equals() 与 hashCode() 契约

- `equals` 满足自反、对称、传递、一致性。
- **核心强约束**：`a.equals(b) == true` 时，`a.hashCode() == b.hashCode()` 必须成立；反之不一定成立（哈希碰撞）。
- **反例**：只重写 `equals` 不重写 `hashCode`，会导致逻辑相等的两个对象落入 `HashMap` / `HashSet` 不同桶，出现“放进去却查不到”的 Bug。
- **实践**：JDK 16+ 优先用 `record` 自动生成；普通类用 `Objects.equals` / `Objects.hash` 或 IDE 生成，且**不要把可变字段放进作为 Map Key 的对象 `hashCode` 中**。

### final、接口与抽象类

- **`final`**：修饰类不可继承；修饰方法不可重写；修饰变量表示**引用/基本类型值不可再赋值**（但 `final List<String>` 内部元素仍可增删）。Lambda 与匿名内部类捕获的局部变量必须是 `final` 或 effectively final。
- **接口 vs 抽象类**：类单继承、接口多实现；JDK 8 起接口支持 `default` 与 `static` 方法，JDK 9 起支持 `private` 辅助方法。表达 **IS-A** 共享状态与骨架逻辑用抽象类，表达 **CAN-DO** 能力契约用接口。

---

## 泛型：类型擦除与 PECS

Java 泛型是**编译期特性**，编译为字节码后会执行**类型擦除（Type Erasure）**：
- 无界类型参数 `T` 擦除为 `Object`；有界 `<T extends Number>` 擦除为上界 `Number`。
- 编译器在调用点自动插入强制类型转换（`checkcast`），并在子类覆写泛型父类方法时生成**桥方法（Bridge Method）**以保持多态一致。

**类型擦除带来的常见限制**：
- 不能 `new T()`、不能创建泛型数组 `new List<String>[10]`、不能对参数化类型使用 `instanceof List<String>`。
- 无法以仅泛型实参不同构成重载（如 `foo(List<String>)` 与 `foo(List<Integer>)` 擦除后签名相同）。
- 运行期可通过 `Field.getGenericType()` 或匿名子类（如 Jackson `TypeReference`）读取 class 元数据中保留的 `Signature` 泛型签名。

**PECS 原则（Producer Extends, Consumer Super）**：
- `List<? extends Number>`：**只读（Producer）**，可安全读出 `Number`，不能写入具体子类（`null` 除外），因为不确定底层实际是 `List<Integer>` 还是 `List<Double>`。
- `List<? super Integer>`：**只写（Consumer）**，可安全写入 `Integer` 及其子类，读出只能当作 `Object`。

---

## 异常体系与资源管理

```text
Throwable
 ├── Error（JVM 严重错误：OutOfMemoryError、StackOverflowError，通常不应捕获恢复）
 └── Exception
      ├── RuntimeException（Unchecked 非受检：NPE、IllegalArgumentException、IndexOutOfBoundsException）
      └── 其他 Exception（Checked 受检：IOException、SQLException，编译器强制处理或声明 throws）
```

- **受检 vs 非受检**：可预期且调用方可恢复的外部故障（I/O、网络协议错误）用受检异常或显式结果类型；编程错误/非法参数用非受检异常。切忌 `catch (Exception e) {}` 吞掉异常。
- **`try-with-resources`（Java 7+）**：实现 `AutoCloseable` 的资源在退出块时自动按**逆序**关闭。若 `try` 块与 `close()` 同时抛异常，主异常会被抛出，`close()` 异常作为 **Suppressed Exception**（`e.getSuppressed()`）保留，避免传统 `finally` 覆盖原始异常。

---

## JVM 内存结构

运行时数据区分为**线程私有**（程序计数器、虚拟机栈、本地方法栈）和**线程共享**（堆 Heap、元空间 Metaspace）：

| 区域 | 共享/私有 | 职责 | 典型错误 |
|------|---------|------|---------|
| **堆 Heap** | 共享 | 存放对象实例（分代：新生代 Eden/S0/S1 + 老年代），GC 主战场 | `OutOfMemoryError: Java heap space` |
| **元空间 Metaspace** | 共享 | 存放类元数据（JDK 8 替代永久代，使用本地内存，不受 `-Xmx` 限制） | `OutOfMemoryError: Metaspace` |
| **虚拟机栈 / 本地方法栈** | 私有 | 存放方法调用栈帧（局部变量表、操作数栈、动态链接、返回地址） | `StackOverflowError` |
| **程序计数器** | 私有 | 记录当前线程字节码指令地址 | 不会 OOM |

> 类加载与双亲委派、JMM、JIT 逃逸分析、四种引用与线上 OOM/CPU 诊断，详见 **[JVM 深入](./jvm-internals)**。

## 垃圾回收（GC）

- **存活判定**：基于 **GC Roots**（栈帧局部变量、静态变量、常量池引用、JNI 引用等）做**可达性分析**。
- **核心算法**：新生代多用**复制算法**（存活率低、无碎片）；老年代多用**标记-清除 / 标记-整理**。
- **主流收集器演进**：JDK 9+ 默认 **G1**（Region 化 + 可控停顿目标）；超低延迟大堆场景选用 **ZGC / 分代 ZGC**；CMS 已在 JDK 14 移除。

> 调优参数、GC 日志分析、软/弱/虚引用与诊断工具链，详见 **[JVM 深入](./jvm-internals)**。

## HashMap 底层实现

- **数据结构（JDK 8+）**：数组 `Node<K,V>[]` + 链表 + 红黑树。默认初始容量 16、负载因子 0.75、2 倍扩容；当桶内链表长度 $\ge 8$ 且数组容量 $\ge 64$ 时树化（否则优先扩容），退化阈值为 6。
- **哈希与下标**：`(h = key.hashCode()) ^ (h >>> 16)` 高低位扰动，配合 2 的幂容量用 `hash & (n - 1)` 替代取模；扩容时元素只留在原位或移动到 `原位 + oldCap`。
- **并发安全边界**：`HashMap` 非线程安全（JDK 7 头插法并发扩容可能成环死循环，JDK 8 尾插法消除成环但仍会丢数据）。并发场景使用 `ConcurrentHashMap`，注意多步组合（先查再写）需改用 `putIfAbsent` / `computeIfAbsent`。

> 完整集合体系、`ArrayList` vs `LinkedList`、`ConcurrentHashMap` JDK 7/8 演进、fail-fast 边界与 `LinkedHashMap` LRU，详见 **[Java 集合框架](./java-collections)**。

## 并发：synchronized vs ReentrantLock

- **`synchronized`**：JVM 内置关键字，进入/退出同步块自动加锁与释放（异常也不漏锁），支持偏向/轻量/重量级锁升级（JDK 15 起默认禁用偏向锁）。
- **`ReentrantLock`**：基于 AQS 的 JDK 显式锁，必须在 `finally` 中手动 `unlock()`，额外提供**公平锁、可中断获取（`lockInterruptibly`）、超时尝试（`tryLock`）以及多 `Condition` 条件队列**。
- **选型**：普通互斥优先 `synchronized`；需要超时/中断/多条件队列，或在 JDK 21–23 虚拟线程内包裹阻塞 I/O 时，选用 `ReentrantLock`（JDK 24 JEP 491 已解决虚拟线程 monitor pinning）。

## volatile 关键字

- **核心语义**：保证共享变量的**可见性**与**禁止指令重排**（通过内存屏障），**不保证复合操作的原子性**（如 `i++` 仍需 `AtomicInteger` 或 `LongAdder`）。
- **典型场景**：单写多读的状态标志位，以及双重检查锁（DCL）单例防止对象半初始化引用逸出。

> 线程池、AQS、CAS、ThreadLocal/ScopedValue、CompletableFuture 与高并发限流，详见 **[Java 并发编程](./java-concurrency)**。

## 反射 / 注解 / 动态代理：Java 三件套

**反射、注解、动态代理是 Java 框架的"三件套"** —— Spring AOP、MyBatis、JUnit、Lombok 全部依赖它们。**2025-2026 年中高级 Java 面试每场必问 1-2 个**。

### 反射（Reflection）核心 API

```java
// 1. 获取 Class 对象（三种方式）
Class<?> c1 = User.class;                       // 编译期获得
Class<?> c2 = user.getClass();                  // 运行期获得
Class<?> c3 = Class.forName("com.example.User"); // 字符串获得（最灵活）

// 2. 反射创建对象
Constructor<?> ctor = c3.getDeclaredConstructor(String.class);
ctor.setAccessible(true);                       // 突破 private
User u = (User) ctor.newInstance("Alice");

// 3. 反射调用方法
Method m = c3.getDeclaredMethod("setName", String.class);
m.setAccessible(true);
m.invoke(u, "Bob");

// 4. 反射读写字段
Field f = c3.getDeclaredField("age");
f.setAccessible(true);
f.set(u, 25);
int age = (int) f.get(u);
```

### 反射的代价（必背）

| 维度 | 普通调用 | 反射调用 | 倍数 |
|------|---------|---------|------|
| **简单方法调用** | 1 ns | **~100 ns** | **100×** |
| **创建对象** | 5 ns | **~200 ns** | 40× |
| **field 读写** | 1 ns | **~50 ns** | 50× |

::: tip 💡 反射为什么慢

> ① **无法 JIT 内联**——反射调用是 native 间接调用；② **类型检查**——每次调用都校验参数类型；③ **访问检查**——除非缓存 + `setAccessible(true)` 否则每次都查访问权限；④ **包装拆箱**——基本类型必须装箱传 Object[]。
> 
> **优化**：① 缓存 `Method` / `Field` 对象；② 用 `MethodHandle`（JDK 7+，比反射快 2-3×）；③ JDK 17+ 用 `VarHandle` / Record。

:::

### 注解（Annotation）原理

```java
// 1. 元注解定义
@Target(ElementType.METHOD)             // 注解能用在哪
@Retention(RetentionPolicy.RUNTIME)     // 保留到运行期才能反射读
@Documented
public @interface MyLog {
    String value() default "";
    int level() default 0;
}

// 2. 使用
public class UserService {
    @MyLog(value = "create-user", level = 1)
    public void create(User u) { ... }
}

// 3. 反射读取注解
Method m = UserService.class.getMethod("create", User.class);
MyLog ann = m.getAnnotation(MyLog.class);
if (ann != null) {
    System.out.println(ann.value());     // "create-user"
}
```

#### 4 种 RetentionPolicy（高频追问）

| Policy | 保留到哪 | 用途 | 反射可读？ |
|--------|---------|------|----------|
| **SOURCE** | 编译后被丢弃 | `@Override` 编译期检查 | ❌ |
| **CLASS**（默认） | 编译到 .class 但不加载到 JVM | 字节码增强（Lombok）| ❌ |
| **RUNTIME** | 加载到 JVM | **Spring / JUnit / Validation** | **✅** |

**面试黄金一句**：**"想用反射读注解，必须 `@Retention(RUNTIME)`"** —— 这是 90% 候选人会忘记的细节。

#### 注解处理器（APT）— Lombok 的秘密

```
Lombok @Data 的工作方式（不是运行期反射）:
  1. 编译时 javac 调用 Annotation Processor
  2. Lombok 处理器 扫描 @Data 注解
  3. 直接修改 AST → 生成 getter/setter 字节码
  4. 编译输出的 .class 已经有 getter/setter
  → 运行期零开销！
```

**对比**：Spring 的 `@Autowired` 是**运行期反射**（有开销），Lombok 的 `@Data` 是**编译期 APT**（零开销）。

### 动态代理：JDK Proxy vs CGLIB

```java
// === JDK 动态代理（基于接口）===
public interface UserService {
    void save(User u);
}

UserService proxy = (UserService) Proxy.newProxyInstance(
    UserService.class.getClassLoader(),
    new Class[]{UserService.class},
    (proxyObj, method, args) -> {
        System.out.println("Before: " + method.getName());
        Object result = method.invoke(target, args);
        System.out.println("After: " + method.getName());
        return result;
    }
);

// === CGLIB（基于继承）===
Enhancer enhancer = new Enhancer();
enhancer.setSuperclass(UserServiceImpl.class);
enhancer.setCallback((MethodInterceptor) (obj, method, args, methodProxy) -> {
    System.out.println("Before: " + method.getName());
    Object result = methodProxy.invokeSuper(obj, args);
    System.out.println("After: " + method.getName());
    return result;
});
UserServiceImpl proxy = (UserServiceImpl) enhancer.create();
```

#### JDK Proxy vs CGLIB 全面对比

| 维度 | **JDK Proxy** | **CGLIB** |
|------|------------|---------|
| **底层** | `java.lang.reflect.Proxy` | ASM 字节码生成（继承）|
| **必须接口** | **是** | 否（任何类皆可）|
| **不能代理** | 无接口的类 | **final 类 / final 方法** |
| **创建速度** | 快（不生成字节码）| 慢（要生成子类字节码）|
| **调用速度** | JDK 17+ 持平 / 略快 | **JDK 11- 时比 JDK 快 2-3×**（JDK 17+ MethodHandle 后差距缩小）|
| **Spring 默认** | 有接口走 JDK | **Boot 2.x+ 默认全用 CGLIB**（避免接口注入问题）|

#### 三件套结合：自定义 @Cacheable 实现

**面试加分案例**——能完整写出一个用注解+反射+动态代理实现的"简化版 @Cacheable" 立刻能拿到 offer 加分：

```java
// 1. 定义注解
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface MyCacheable {
    String key();
    int ttl() default 60;
}

// 2. 动态代理拦截
public class CacheableProxy implements InvocationHandler {
    private final Object target;
    private final Map<String, Object> cache = new ConcurrentHashMap<>();

    public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
        MyCacheable ann = method.getAnnotation(MyCacheable.class);
        if (ann == null) return method.invoke(target, args);

        String key = parseKey(ann.key(), args);
        return cache.computeIfAbsent(key, k -> {
            try { return method.invoke(target, args); }
            catch (Exception e) { throw new RuntimeException(e); }
        });
    }
}

// 3. 使用：和 Spring @Cacheable 一模一样的开发体验
@MyCacheable(key = "user:#0", ttl = 300)
public User findById(Long id) { return db.find(id); }
```

::: tip 💡 面试黄金回答模板

> **"反射 + 注解 + 动态代理是 Java 框架的三件套。注解必须配 RUNTIME 才能反射读；反射比直接调用慢 100× 但很灵活（要缓存 Method 对象）；动态代理 JDK 基于接口、CGLIB 基于继承且能代理无接口类。Spring AOP 默认用 CGLIB 统一行为，MyBatis Mapper 用 JDK 代理。"**

:::

### SPI（Service Provider Interface）机制

SPI 是 JDK 内置的服务发现机制，用于实现“接口定义在核心层、实现由第三方 jar 插件提供”的解耦架构（典型案例：JDBC `Driver`、SLF4J、Dubbo SPI 扩展）：

1. 在 `META-INF/services/<接口全限定名>` 文件中列出实现类全限定名；
2. 调用方通过 `ServiceLoader.load(MyInterface.class)` 惰性加载并实例化实现类；
3. **与类加载的联动**：像 `java.sql.DriverManager` 位于核心库（由 Bootstrap ClassLoader 加载），无法直接加载 classpath 下的数据库驱动实现，因此 `ServiceLoader` 默认使用**线程上下文类加载器（TCCL）**反向委派给应用类加载器，这就是面试常问的“JDBC 如何打破双亲委派”。

## 常见误区

::: warning 易错点
1. **Metaspace 不受 `-Xmx` 限制**：JDK 8 移除永久代后，类元数据移入本地内存 Metaspace；若动态代理或热部署反复生成新类且不限制 `-XX:MaxMetaspaceSize`，可能耗尽宿主机内存。
2. **泛型只存在于编译期**：运行时无法通过 `List<String>` 区分元素类型；序列化框架（如 Jackson `TypeReference`）靠匿名子类的字节码 `Signature` 保留泛型信息。
3. **包装类型不要用 `==` 判等**：`Integer` 仅缓存 `-128 ~ 127`，超出即新建对象；业务代码统一使用 `Objects.equals()`。
4. **重写 `equals` 必须同步重写 `hashCode`**：且不要把可变字段参与 `hashCode` 计算，否则修改字段后对象在 `HashMap` / `HashSet` 中会“失联”。
5. **反射与动态代理边界**：运行期反射读取注解必须标注 `@Retention(RetentionPolicy.RUNTIME)`；CGLIB 无法代理 `final` 类和 `final` 方法，JDK 动态代理要求目标类实现接口。
:::

## 延伸阅读

- [Java 集合框架](./java-collections) — HashMap、ConcurrentHashMap、ArrayList/LinkedList 与 fail-fast
- [JVM 深入](./jvm-internals) — 类加载与双亲委派、JMM、JIT 逃逸分析、四种引用与线上诊断
- [Java 并发编程](./java-concurrency) — 线程池、AQS、CAS、ThreadLocal/ScopedValue 与虚拟线程
- [Java 新特性](./java-modern-features) — Record、Sealed Class、模式匹配与虚拟线程演进
