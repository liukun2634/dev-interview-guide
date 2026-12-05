---
title: AOP 原理与实践
---

# AOP 原理与实践

<span class="dig-tag dig-tag--category">Web 与框架</span> <span class="dig-tag dig-tag--medium">⭐⭐ 中级</span> <span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点
AOP 把 **横切关注点**（日志/事务/缓存/权限）从业务代码抽离。**Spring AOP = 运行时代理（JDK / CGLIB）**；**AspectJ = 编译期 / 类加载期织入**。面试核心：**常见失效场景**（自调用、代理不可拦截的方法、`final`、非 Bean、内部类）本质都是同一个原因 —— **调用未经过代理或代理无法重写该方法**。2026 必补：**虚拟线程时代 `@Async` / `ThreadLocal` 内存与上下文边界**。
:::

---

## 核心概念

AOP（Aspect-Oriented Programming，面向切面编程）把散布在多个类中的横切逻辑（日志、事务、权限）抽取到一个地方统一处理。

| 概念 | 说明 | 类比 |
|------|------|------|
| 切面（Aspect） | 横切关注点的模块化 | 一个处理日志的类 |
| 连接点（JoinPoint） | 程序执行中可以插入切面的点 | 每一个方法的执行 |
| 切入点（Pointcut） | 匹配连接点的表达式 | "所有 Service 层的方法" |
| 通知（Advice） | 在连接点执行的动作 | 方法执行前打印日志 |
| 织入（Weaving） | 把切面应用到目标对象的过程 | Spring 在运行时通过代理织入 |

## 五种通知类型

| 类型 | 注解 | 执行时机 |
|------|------|----------|
| 前置通知 | @Before | 目标方法执行前 |
| 后置通知 | @After | 目标方法执行后（无论是否异常） |
| 返回通知 | @AfterReturning | 目标方法正常返回后 |
| 异常通知 | @AfterThrowing | 目标方法抛出异常后 |
| 环绕通知 | @Around | 包裹目标方法，可控制是否执行 |

```java
@Aspect
@Component
public class LogAspect {

    // 切入点：所有 service 包下的 public 方法
    @Pointcut("execution(* com.example.service.*.*(..))")
    public void serviceLayer() {}

    @Before("serviceLayer()")
    public void logBefore(JoinPoint jp) {
        System.out.println("调用: " + jp.getSignature().getName());
    }

    @Around("serviceLayer()")
    public Object logAround(ProceedingJoinPoint pjp) throws Throwable {
        long start = System.currentTimeMillis();
        Object result = pjp.proceed(); // 执行目标方法
        long cost = System.currentTimeMillis() - start;
        System.out.println(pjp.getSignature().getName() + " 耗时: " + cost + "ms");
        return result;
    }
}
```

**多个切面的执行顺序：** 用 `@Order(n)` 控制，值越小优先级越高。

## 代理机制

Spring AOP 通过动态代理实现，不修改目标类的源代码：

| 对比项 | JDK 动态代理 | CGLIB 代理 |
|--------|-------------|------------|
| 代理目标 | 接口 | 类 |
| 实现方式 | 实现目标接口 | 生成目标类的子类 |
| 限制 | 目标必须有接口 | 目标类和方法不能是 final |
| 性能 | 调用通过反射，较慢 | 调用通过字节码，较快 |
| Spring Boot 默认 | ❌ | ✅（spring.aop.proxy-target-class=true） |

**Spring Boot 默认用 CGLIB**，即使目标类实现了接口也用 CGLIB 代理。原因是 CGLIB 统一代理方式，避免了 JDK 代理下注入时必须用接口类型的问题。

## AOP 的典型应用

| 场景 | 实现 |
|------|------|
| 事务管理 | @Transactional — 最经典的 AOP 应用 |
| 日志记录 | 自定义 @Around 记录方法入参、出参、耗时 |
| 权限校验 | @PreAuthorize（Spring Security 基于 AOP） |
| 缓存 | @Cacheable（Spring Cache 基于 AOP） |
| 重试 | @Retryable（Spring Retry 基于 AOP） |

## AOP 失效场景

这是高频面试题 — 以下情况 AOP 不会生效：

### 1. 自调用（同类方法调用）

```java
@Service
public class OrderService {
    public void createOrder() {
        this.validate(); // ❌ this 是原始对象，不是代理对象，AOP 不生效
    }
    
    @Transactional
    public void validate() { ... }
}
```

**原因：** `this.validate()` 直接调用的是原始对象的方法，没有经过代理。

**解决方式：**
- 将方法拆到另一个 Bean 中
- 注入自身代理：`@Autowired private OrderService self;` 然后 `self.validate()`
- 使用 `AopContext.currentProxy()`（需开启 `exposeProxy`）

### 2. 方法不可被当前代理拦截

不能笼统说“非 `public` 方法一律失效”，需区分 **Spring 版本** 与 **代理类型**：
- **Spring 6+（含 Spring Boot 3）**：基于类的 **CGLIB 代理默认可以拦截 `protected` 和包可见（package-private）的 `@Transactional` 方法**（Spring 5 及更早默认只拦截 `public`）。
- **JDK 动态代理**：只能代理接口中声明的 `public` 方法，非接口方法或非 `public` 方法无法拦截。
- **始终无法被代理拦截**：`private` 方法和 `final` 方法（CGLIB 生成子类无法重写），以及跨包不可见的包私有方法。

### 3. final 类或 final 方法

CGLIB 通过继承实现代理，final 类无法被继承，final 方法无法被重写，因此 AOP 不生效。

### 4. 非 Spring 管理的对象

直接 `new MyService()` 创建的对象不受 Spring 管理，AOP 不会生效。必须由 Spring 容器创建的 Bean 才有代理。

### 5. 内部类

内部类通常不由 Spring 直接管理，AOP 不会生效。

## @Transactional 深度：AOP 应用的"王者"

`@Transactional` 是 AOP 在 Spring 中**最常见、最容易踩坑**的应用。大厂 Java 面试常重点追问事务传播行为与失效边界。

### 7 种事务传播行为

| 传播行为 | 含义 | 典型场景 |
|---------|------|---------|
| **REQUIRED**（默认）| 当前有事务则加入，没有则新建 | **99% 的业务方法** |
| **REQUIRES_NEW** | 总是新建独立事务，挂起当前事务 | **写日志、发通知**（即使主事务回滚也要保留）|
| **NESTED** | 在当前事务中开 savepoint 子事务 | 部分失败可回滚到 savepoint 而不影响外层 |
| **SUPPORTS** | 有事务就加入，没有就以非事务运行 | 工具方法 |
| **NOT_SUPPORTED** | 总是非事务执行，挂起当前事务 | 长查询不需要事务开销 |
| **NEVER** | 必须无事务，否则抛异常 | 强制无事务的场景 |
| **MANDATORY** | 必须有事务，否则抛异常 | 强制要求被事务调用 |

#### REQUIRES_NEW 关键场景

```java
@Service
public class OrderService {
    @Autowired private LogService logService;

    @Transactional   // 默认 REQUIRED
    public void createOrder(Order o) {
        orderRepo.save(o);
        try {
            logService.writeAudit(o);   // 即使日志失败也不要影响订单
        } catch (Exception e) {
            log.error("audit failed", e);
        }
        // ...
    }
}

@Service
public class LogService {
    @Transactional(propagation = REQUIRES_NEW)   // 独立事务！
    public void writeAudit(Order o) {
        auditRepo.save(...);
    }
}
```

::: warning ⚠️ NESTED ≠ REQUIRES_NEW

- **NESTED**：savepoint 子事务，**和外层共享数据库连接**，外层回滚则子事务一定回滚
- **REQUIRES_NEW**：**完全独立的新连接 + 新事务**，互不影响

很多人混淆这两个，面试官最爱在这里设陷阱。

:::

### @Transactional 失效场景（高频追问）

**6 种最常见的失效场景**，每种都要能讲出原因 + 修复：

| 失效场景 | 原因 | 修复 |
|---------|------|------|
| **1. 同类内部方法调用** | `this.xxx()` 不走代理 | 自注入 / 拆 Bean / `AopContext.currentProxy()` |
| **2. 方法不可被代理拦截** | `private`/`final` 无法被子类重写；JDK 接口代理仅代理接口 `public` 方法（注意：Spring 6 起 CGLIB 类代理默认已支持 `protected`/包可见 `@Transactional` 方法） | 避免在 `private`/`final` 上加注解；接口代理须声明在接口中 |
| **3. 异常被 catch 吃掉** | 没有异常抛出 → 不会回滚 | `catch` 后**主动 rethrow** 或 `setRollbackOnly()` |
| **4. 抛出 checked 异常**（如 IOException）| 默认只回滚 RuntimeException | `@Transactional(rollbackFor = Exception.class)` |
| **5. 数据库引擎不支持事务** | MyISAM 不支持 | 改 InnoDB |
| **6. 多线程调用** | 事务绑定线程，新线程不在事务中 | 不要在事务方法里开异步 |

#### 同类调用失效（最经典）

```java
@Service
public class OrderService {
    public void createOrder(Order o) {
        this.save(o);          // ❌ 走的是原始对象，不走代理
    }
    @Transactional
    public void save(Order o) { /* ... */ }
}
```

```java
// ✅ 修复方案 1: 拆 Bean（推荐）
@Service
public class OrderFacade {
    @Autowired private OrderService orderService;
    public void create(Order o) {
        orderService.save(o);   // 走代理
    }
}

// ✅ 修复方案 2: 自注入
@Service
public class OrderService {
    @Autowired private OrderService self;   // 注入的是代理
    public void createOrder(Order o) {
        self.save(o);
    }
    @Transactional
    public void save(Order o) { /* ... */ }
}
```

#### 异常吞噬失效（生产 Top 1 事故）

```java
// ❌ 错误：catch 后没有抛出 → 事务不回滚
@Transactional
public void transfer(Long from, Long to, BigDecimal amount) {
    try {
        accountRepo.debit(from, amount);
        accountRepo.credit(to, amount);
    } catch (Exception e) {
        log.error("transfer failed", e);   // 吞了异常，事务正常提交！
    }
}

// ✅ 修复 1：rethrow
} catch (Exception e) {
    log.error("transfer failed", e);
    throw new RuntimeException(e);
}

// ✅ 修复 2：主动标记回滚
} catch (Exception e) {
    TransactionAspectSupport.currentTransactionStatus().setRollbackOnly();
}
```

### @Transactional 的"小问号"答疑

::: tip 💡 三个高频细节

**Q：@Transactional 默认隔离级别？**
> 跟随数据库默认（MySQL 是 RR）。可以用 `isolation = Isolation.READ_COMMITTED` 显式指定。

**Q：@Transactional 默认超时？**
> -1（无超时）。生产应该显式设置 `timeout=30`（秒），防止长事务持有连接和锁。

**Q：readOnly = true 真的能优化吗？**
> 取决于事务管理器、数据库驱动与 ORM 实现：它本质是向框架和驱动传递只读提示（例如 Hibernate 可跳过脏检查/自动 flush，JDBC 驱动可将连接标为只读），但并不自动实现读写分离，也不等于数据库完全不加锁；对纯读查询建议标注，实际收益以 SQL 与监控为准。

:::

## 虚拟线程时代的 @Async / AOP（Boot 3.2+ 必读）

::: warning ⚠️ 虚拟线程与 AOP 边界
Spring Boot 3.2 起通过 `spring.threads.virtual.enabled=true` 开启虚拟线程后，**`@Async` 默认也会使用虚拟线程执行器**，带来几项架构级变化：
:::

| 问题 | 原因与边界 | 解决 |
|------|-----------|-----|
| **`@Async` 不再用线程池** | 虚拟线程“按任务创建、用完即弃”，不再池化 | 不再靠 `corePoolSize` 限流；需通过 `Semaphore`、限流器或下游连接池控制并发度 |
| **`ThreadLocal` 内存放大（而非切换丢数据）** | **每个虚拟线程拥有各自独立的 `ThreadLocal`，切换载体线程（carrier thread）并不会丢失数据**；真正的问题是海量虚拟线程下把大对象/缓存放进 `ThreadLocal` 会按虚拟线程数成倍放大内存占用，且易遗漏清理 | 不再把 `ThreadLocal` 当作线程级对象池；只读上下文传递改用 `ScopedValue`（JDK 25 GA，词法作用域自动释放）或 `io.micrometer:context-propagation` |
| **`synchronized` 触发 Pinning（与 JDK 版本相关）** | JDK 21–23 中在 `synchronized` 块内阻塞 I/O 会 pin 住载体线程；**JDK 24（JEP 491）已解决主要 monitor pinning 场景** | JDK 21–23 在长阻塞路径改用 `ReentrantLock`；JDK 24+ 仍需关注 JNI/native 阻塞与下游锁竞争 |
| **AOP 代理跨异步线程边界** | 代理对象仍生效，但**事务与 `SecurityContext` 不会自动跨 `@Async` 线程传播**（平台线程同样如此） | 显式传递上下文（`DelegatingSecurityContextRunnable` / Micrometer Context Propagation），异步事务走独立边界或 Outbox |

**核心结论**：虚拟线程时代，AOP 代理机制本身没有改变；真正需要重新审视的是并发限流手段（由线程池边界转向信号量/资源池）和 `ThreadLocal` 的内存与上下文传播模型（减少大对象缓存，逐步过渡到 `ScopedValue` / Context Propagation）。

## Spring AOP vs AspectJ：性能与选型补充

| 指标 | Spring AOP（JDK/CGLIB） | AspectJ（编译期 / LTW） |
|------|------------------------|------------------------|
| **调用开销** | 每次调用经过代理分发与拦截器链 | 字节码直接织入目标方法，无动态代理分发层 |
| **性能差异边界** | 常规 Web / DB / RPC 业务中代理开销相对 I/O 可忽略；仅在极高频纯内存微调用热路径才会显现差距（需以 JMH 实测评估） | 适合极高频调用热路径或探针埋点 |
| **冷启动** | 运行时或 AOT 生成代理，配置轻 | 编译期或类加载期织入，增加构建/代理配置复杂度 |
| **支持 private/final/构造方法** | ❌ | ✅ |
| **配置复杂度** | 一行 `@EnableAspectJAutoProxy` | 需配 `aspectjrt` + `aspectj-maven-plugin` 或 `-javaagent` |
| **AOT / Native Image** | Boot 3 已支持 CGLIB AOT 优化 | 编译期织入与 Native 天然契合 |

**何时切 AspectJ**：① 切面被**高频调用**（如每次 RPC、每次 Cache 查找），代理开销不可接受；② 需要切 **`private` / `final` / 构造器**；③ 监控 agent / 性能埋点（LTW + javaagent）；④ Spring Native 极致体积。其余场景 **Spring AOP 完全够用**。

## 面试常问 & 怎么答

### Q1: JDK 动态代理和 CGLIB 的区别？

JDK 代理基于接口（实现接口的代理类），CGLIB 基于继承（生成目标类的子类）。JDK 代理要求目标有接口，CGLIB 要求目标类不能是 final。Spring Boot 默认用 CGLIB，统一代理方式，避免必须用接口类型注入的问题。

### Q2: AOP 在什么场景下会失效？

常见原因包括：自调用（`this` 调用不经过代理）、方法无法被当前代理拦截（`private`/`final` 无法被 CGLIB 重写，JDK 接口代理仅代理接口 `public` 方法；注意 Spring 6 起基于类的 CGLIB 代理默认已支持 `protected` 和包可见的 `@Transactional` 方法）、`final` 类、对象不是 Spring 管理的（手动 `new`）、未托管的内部类。最常考的是自调用——`@Transactional` 标在同类的方法上，通过 `this` 调用时事务不会生效。

### Q3: @Transactional 为什么会失效？

@Transactional 是基于 AOP 实现的，所以 AOP 失效的场景它都会失效。最典型的是自调用：在同一个类中用 this 调用 @Transactional 方法，因为没经过代理所以事务不生效。另外，默认只回滚 RuntimeException 和 Error，checked exception 不回滚（除非指定 rollbackFor）。

## 看到什么就先想到这类

- 出现 @Aspect、@Pointcut、@Around、@Before。
- 出现 JDK 动态代理、CGLIB。
- 出现 @Transactional 失效、AOP 失效。
- 出现"为什么自调用不生效"。
