---
title: Spring Boot 3 / 4 新特性与演进
---

# Spring Boot 3 / 4 新特性与演进 {#spring-boot-3-新特性}

<span class="dig-tag dig-tag--category">Web 与框架</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 高级</span> <span class="dig-tag dig-tag--hot">🔥🔥 高频</span>

::: tip 💡 核心要点
**Spring Boot 3（2022.11 GA）**完成了现代 Java 与云原生转型：**JDK 17 基线**、**Jakarta EE（`javax → jakarta`）**、**GraalVM Native Image / AOT**、**虚拟线程（Boot 3.2+）**、**Micrometer Observation**、**ProblemDetail（RFC 9457）**、**CRaC 检查点恢复**与 **Spring AI 1.0 GA（2025.05）**。

**Spring Boot 4.0（基于 Spring Framework 7.0，2025.11 GA）**则聚焦工程可维护性与现代标准：**自动配置全面模块化**、**JSpecify 统一空安全**、**原生 API Versioning**、**`@HttpExchange` 声明式客户端自动配置**、**OpenTelemetry 一等支持（`spring-boot-starter-opentelemetry`）**、**`RestTestClient`**，以及在保留 **JDK 17 基线**的同时提供 **Java 25 一等支持**。
:::

---

## 概念

- **Spring Boot 3.x** 基于 Spring Framework 6，最低要求 JDK 17，核心里程碑是从 `javax` 迁移到 `jakarta` 命名空间，并引入 AOT / Native Image、虚拟线程与统一可观测性。
- **Spring Boot 4.0**（2025-11 GA）基于 Spring Framework 7.0，继续保持 JDK 17 最低基线并全面适配 Java 25，重点解决自动配置臃肿、空安全注解碎片化、接口版本治理和 OTel 集成复杂等长期工程痛点。

```mermaid
flowchart LR
  B2["Spring Boot 2.x<br/>JDK 8-17 / javax.*<br/>spring.factories<br/>Spring Cloud Sleuth<br/>RestTemplate / OpenFeign"]
  M23["2 → 3 迁移检查点<br/>1. 升级 JDK 17+<br/>2. javax 替换为 jakarta<br/>3. 迁移 AutoConfiguration.imports<br/>4. Sleuth 切 Micrometer Tracing"]
  B3["Spring Boot 3.x (Framework 6)<br/>JDK 17+ / jakarta.*<br/>AOT / Native Image / CRaC<br/>虚拟线程 / RestClient / @HttpExchange<br/>Micrometer Observation / Spring AI"]
  M34["3 → 4 迁移检查点<br/>1. 先升 3.5.x 清理弃用 API<br/>2. 核对细粒度 Starter 与第三方兼容<br/>3. 替换 management.tracing.export.enabled<br/>4. 适配 JSpecify 空安全与 Jackson 3"]
  B4["Spring Boot 4.0 (Framework 7)<br/>JDK 17 基线 + Java 25 一等支持<br/>Auto-Config 模块化 / 内部 API 收敛<br/>JSpecify / 原生 API Versioning<br/>HTTP Service 自动配置 / OTel Starter / RestTestClient"]

  B2 --> M23 --> B3 --> M34 --> B4
```

## Jakarta EE 迁移

### javax → jakarta

Spring 6 / Boot 3 全面迁移到 Jakarta EE：

| 原包名 | 新包名 | 影响 |
|--------|--------|------|
| javax.servlet.* | jakarta.servlet.* | Servlet、Filter、HttpServletRequest |
| javax.persistence.* | jakarta.persistence.* | JPA 注解（@Entity、@Table 等） |
| javax.validation.* | jakarta.validation.* | 校验注解（@NotNull、@Valid 等） |
| javax.annotation.* | jakarta.annotation.* | @PostConstruct、@PreDestroy |
| javax.mail.* | jakarta.mail.* | 邮件发送 |

**迁移要做的事：**
1. 全局替换 import（IDE 批量替换 `javax.` → `jakarta.`，注意排除 `javax.crypto`、`javax.net` 等 Java SE 包）
2. 升级第三方库到支持 Jakarta 的版本
3. Tomcat 10+（内置支持 Jakarta）

**为什么要迁移？** Oracle 将 Java EE 转让给 Eclipse 基金会，因商标原因 javax 不能继续使用，改为 jakarta。

### 自动配置发现机制变更（面试高频追问）

**Spring Boot 3 废弃了使用多年的 `META-INF/spring.factories`**，改用专用的 imports 文件：

| 版本 | 自动配置注册文件 |
|------|------|
| Spring Boot 2.x | `META-INF/spring.factories`（与其他 SPI 混在一起） |
| **Spring Boot 3.x+** | **`META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports`**（一行一个全限定类名） |

```text
# Spring Boot 2.7 写法（已废弃）
# META-INF/spring.factories
org.springframework.boot.autoconfigure.EnableAutoConfiguration=\
com.example.MyAutoConfig,\
com.example.OtherAutoConfig
```

```text
# Spring Boot 3 标准写法
# META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports
com.example.MyAutoConfig
com.example.OtherAutoConfig
```

::: warning ⚠️ 迁移必踩坑

> ① `spring.factories` 在 Spring Boot 3 **不是完全不能用**，仅是 **EnableAutoConfiguration 入口不再读取**；其他 SPI（如 `ApplicationListener`）仍可以放在 `spring.factories` 里。
> ② 自定义 starter 必须调整，否则 Spring Boot 3 **加载不到你的 AutoConfig**，表现为“Bean 没被创建但也不报错”。
> ③ 迁移后必须从 JAR 中手动验证该文件是否存在：`jar tf my-starter.jar | grep AutoConfiguration.imports`。

:::

## GraalVM Native Image

### AOT 编译 vs JIT 编译

| 对比项 | JIT（传统 JVM） | AOT（Native Image） |
|--------|-----------------|---------------------|
| 编译时机 | 运行时动态编译热点代码 | 构建时提前编译为本地机器码 |
| 启动速度 | 慢（需要加载类、JIT 编译） | ✅ 毫秒级启动 |
| 内存占用 | 高（JVM 开销） | ✅ 低（无 JVM 运行时） |
| 峰值性能 | ✅ 高（JIT 持续优化） | 较低（没有运行时优化） |
| 构建速度 | 快 | 慢（AOT 编译耗时） |
| 包大小 | JAR + JVM | 单个可执行文件 |

### 优势与限制

**优势：**
- 冷启动时间显著缩短（无类加载与 JIT 预热开销，适合快速拉起）
- 常驻内存（RSS）通常明显低于传统 JVM 堆 + 元空间组合（具体幅度取决于应用依赖与负载）
- 适合 Serverless（冷启动敏感）与轻量容器部署

**限制：**
- 反射需要提前声明（GraalVM 无法分析运行时反射）
- 动态代理受限（需要预配置）
- 部分库不兼容（依赖大量反射的库）
- 构建时间长（分钟级）
- 峰值性能不如 JIT

**适用场景：**

| 场景 | 适合 | 原因 |
|------|------|------|
| Serverless / FaaS | ✅ | 冷启动快 |
| CLI 工具 | ✅ | 即开即用 |
| 微服务（轻量） | ✅ | 内存小、启动快 |
| 长运行服务（计算密集） | ❌ | JIT 峰值性能更好 |
| 大量使用反射的应用 | ❌ | 兼容性问题多 |

### Spring Boot 构建 Native Image

```bash
# Maven
mvn -Pnative spring-boot:build-image

# Gradle
gradle nativeCompile
```

Spring Boot 3 内置了 AOT 引擎，自动处理大部分反射和代理的 GraalVM 配置，大幅降低了 Native Image 的使用门槛。

## 虚拟线程（Project Loom）

### 虚拟线程 vs 平台线程

| 对比项 | 平台线程（传统） | 虚拟线程（JDK 21） |
|--------|-----------------|-------------------|
| 底层 | 1:1 映射 OS 线程 | 多个虚拟线程复用少量 OS 线程 |
| 创建成本 | 高（~1MB 栈空间） | ✅ 低（~几 KB） |
| 数量上限 | 数千（受 OS 限制） | ✅ 数百万 |
| 适用场景 | CPU 密集型 | ✅ I/O 密集型 |
| 调度 | OS 调度 | JVM 调度 |

### Spring Boot 配置

```yaml
# application.yml — 一行开启
spring:
  threads:
    virtual:
      enabled: true
```

开启后，Spring MVC 的请求处理线程、@Async 任务、Tomcat 的线程都会使用虚拟线程。

### 适用场景

**适合：** I/O 密集型服务（Web 请求处理、数据库查询、HTTP 调用、文件读写）

**不适合：** CPU 密集型计算（虚拟线程在 CPU 计算时没有优势）

### 注意事项（区分 JDK 21–23 与 JDK 24+ 边界）

```java
// JDK 21–23：避免在 synchronized 内执行阻塞 I/O（会 pin 住载体线程）
synchronized (lock) {
    dbQuery(); // JDK 21–23 下可能阻塞 OS 载体线程，降低并发吞吐
}

// 兼容 JDK 21–23 的稳妥写法：改用 ReentrantLock
private final ReentrantLock lock = new ReentrantLock();
lock.lock();
try {
    dbQuery();
} finally {
    lock.unlock();
}
```

**JDK 版本边界**：
- **JDK 21–23**：虚拟线程在 `synchronized` 块或同步方法内阻塞（如网络/数据库 I/O）时，会 **pin（钉住）底层载体线程（OS 线程）**，导致该载体线程无法调度其他虚拟线程；高并发阻塞路径建议用 `ReentrantLock` 替代，并配合 `-Djdk.tracePinnedThreads=full` 或 JFR `jdk.VirtualThreadPinned` 事件排查。
- **JDK 24+（JEP 491: Synchronize Virtual Threads without Pinning）**：已解决绝大多数 Java `synchronized` monitor 导致的 pinning 场景，虚拟线程在 `synchronized` 内阻塞时可正常卸载（unmount）释放载体线程。但调用 JNI/native 方法阻塞或类初始化阻塞时仍可能发生 pinning，且无论哪个版本都要控制下游数据库连接池与锁竞争，避免把 `ThreadLocal` 当作大对象缓存池。

## 声明式 HTTP 客户端（@HttpExchange）

Spring 6 引入的原生声明式 HTTP 客户端，类似 OpenFeign：

```java
// 定义接口
public interface UserClient {
    
    @GetExchange("/users/{id}")
    UserDTO getUser(@PathVariable Long id);
    
    @PostExchange("/users")
    UserDTO createUser(@RequestBody CreateUserRequest request);
    
    @DeleteExchange("/users/{id}")
    void deleteUser(@PathVariable Long id);
}

// 配置（使用 RestClient 作为底层）
@Configuration
public class ClientConfig {
    @Bean
    public UserClient userClient(RestClient.Builder builder) {
        RestClient restClient = builder.baseUrl("http://user-service:8080/api").build();
        return HttpServiceProxyFactory
                .builderFor(RestClientAdapter.create(restClient))
                .build()
                .createClient(UserClient.class);
    }
}
```

### HTTP 客户端对比

| 客户端 | 风格 | 响应模型 | 说明 |
|--------|------|----------|------|
| RestTemplate | 命令式 | 同步 | 旧版，维护模式，不推荐新项目使用 |
| WebClient | 响应式 | 同步 / 异步 | 功能强大，适合响应式或需要非阻塞的场景 |
| RestClient（Boot 3.2+） | 命令式 | 同步 | RestTemplate 的现代替代，流式 API |
| @HttpExchange | 声明式 | 同步 / 异步 | 接口 + 注解，类似 OpenFeign，Spring 原生 |
| OpenFeign | 声明式 | 同步 | Spring Cloud 生态，功能成熟 |

**推荐：** 新项目用 RestClient（简单调用）或 @HttpExchange（声明式），不再用 RestTemplate。

## Observability 体系

Spring Boot 3 统一了可观测性方案：

### 三大支柱

| 支柱 | 工具 | 说明 |
|------|------|------|
| Metrics（指标） | Micrometer | 请求延迟、吞吐量、错误率 |
| Tracing（链路追踪） | Micrometer Tracing | 请求在微服务间的调用链（替代 Spring Cloud Sleuth） |
| Logging（日志） | SLF4J + Logback | 结构化日志，关联 Trace ID |

### Micrometer Observation API

统一的观测 API — 一次注册，同时获得 Metrics 和 Tracing：

```java
// Spring Boot 3 自动为 HTTP 请求、数据库调用等创建 Observation
// 只需引入依赖即可自动获得指标和链路追踪
```

```yaml
# application.yml
management:
  tracing:
    sampling:
      probability: 1.0    # 采样率（生产环境通常 0.1-0.5）
  observations:
    http:
      server:
        requests:
          name: http.server.requests   # 默认指标名
```

### 集成方案

- **Metrics：** Micrometer → Prometheus → Grafana
- **Tracing：** Micrometer Tracing → Zipkin / Grafana Tempo
- **Logging：** Logback → ELK / Loki

**Sleuth 迁移：** Spring Cloud Sleuth 在 Boot 3 中被 Micrometer Tracing 替代。核心概念不变（Trace ID、Span ID），但依赖和配置方式改变。

## ProblemDetail（RFC 9457）

Spring Boot 3 支持标准化的 HTTP 错误响应格式：

```java
// 开启 ProblemDetail
spring.mvc.problemdetails.enabled=true
```

```json
{
  "type": "https://example.com/errors/insufficient-balance",
  "title": "余额不足",
  "status": 422,
  "detail": "账户余额 100.00，转账金额 500.00",
  "instance": "/api/transfers/123"
}
```

可以通过 @ExceptionHandler 返回 ProblemDetail 对象，实现统一且标准化的错误响应。

## Spring AI（2025 年 1.0 GA） {#spring-ai-2024-2025-重磅新成员}

Spring AI 是 Spring 官方推出的 AI 集成框架，于 **2025 年 5 月正式发布 1.0 GA**，让 Java 后端能够以符合 Spring 习惯的方式接入各类 LLM、向量存储与工具调用。

### 为什么需要 Spring AI

| 痛点（裸调 LLM SDK）| Spring AI 解决 |
|------------------|-------------|
| 切 OpenAI / Anthropic / DeepSeek 各家 SDK 不同 | **统一 `ChatClient` 抽象**，切模型改配置即可 |
| RAG 要手写 Embedding + 向量库 + 检索 + Prompt 拼接 | **`VectorStore` + `RetrievalAugmentationAdvisor` 一行接入** |
| Function Calling 各家协议不同 | **`@Tool` 注解 + 自动注册**，跟 `@RestController` 一样 |
| 流式输出要手写 SSE | **`Flux<ChatResponse>` 原生集成 WebFlux** |
| Prompt 模板散落代码各处 | **`PromptTemplate` + 资源文件管理** |

### 核心抽象

```
┌─────────────────────────────────────────┐
│         ChatClient（统一入口）            │
│  .prompt().user("Hello").call().content() │
└─────────────────────────────────────────┘
            │
   ┌────────┼────────┬────────┐
   ↓        ↓        ↓        ↓
┌──────┐┌──────┐┌──────┐┌──────┐
│OpenAI││Claude││DeepSk││Ollama│ ← 切换只改 application.yml
└──────┘└──────┘└──────┘└──────┘
            │
   ┌────────┼────────┬─────────┐
   ↓        ↓        ↓         ↓
┌────────┐┌──────────┐┌──────────┐┌──────────┐
│Embedding││VectorStor││ChatMemory││ToolCallba│
│  Model  ││ (RAG)    ││ (历史)   ││ck (函数) │
└────────┘└──────────┘└──────────┘└──────────┘
```

### 最小示例

```yaml
# application.yml — 切模型只改这里
spring:
  ai:
    openai:
      api-key: ${OPENAI_API_KEY}
      chat:
        options:
          model: gpt-4o
```

```java
@RestController
@RequiredArgsConstructor
public class ChatController {
    private final ChatClient chatClient;  // 自动注入

    @GetMapping("/chat")
    public String chat(@RequestParam String message) {
        return chatClient.prompt()
                .user(message)
                .call()
                .content();
    }

    // 流式 SSE
    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public Flux<String> stream(@RequestParam String message) {
        return chatClient.prompt()
                .user(message)
                .stream()
                .content();
    }
}
```

### RAG 一行接入

```java
@Bean
ChatClient chatClient(ChatClient.Builder builder,
                     VectorStore vectorStore) {
    return builder
        .defaultAdvisors(
            // 自动从 vectorStore 检索 → 注入到 Prompt → 调 LLM
            new QuestionAnswerAdvisor(vectorStore, SearchRequest.builder().topK(5).build())
        )
        .build();
}
```

**业务方调用没有任何变化**，但每次请求会自动检索向量库 + 注入上下文——这就是 Spring AI 抽象的威力。

### Tool Calling（@Tool 注解）

```java
@Service
public class OrderTools {
    @Tool(description = "查询订单状态")
    public String getOrderStatus(@ToolParam(description = "订单 ID") String orderId) {
        return orderService.findById(orderId).getStatus();
    }
}

// 注册到 ChatClient
String response = chatClient.prompt()
        .user("帮我查订单 ORD-123 的状态")
        .tools(orderTools)        // ← LLM 自动决定何时调用
        .call()
        .content();
```

LLM 会自动识别"查订单状态"意图 → 解析参数 → 调用方法 → 把结果整合进回答。**完全没有手写 if/else 派发**。

### Spring AI vs LangChain4j 对比

2025 年 Java 圈两大 AI 框架的取舍：

| 维度 | **Spring AI** | LangChain4j |
|------|--------------|-------------|
| **背景** | Spring 官方 | 社区，借鉴 Python LangChain |
| **生态融合** | 与 Spring Boot/Cloud 深度集成 | 独立框架，可在任何 Java 项目 |
| **学习曲线** | 低（Spring 用户秒上手）| 中（独立的 API 风格）|
| **抽象成熟度** | 简洁、Spring 风格 | 概念多（Chain、Agent、Memory 完整移植 LangChain）|
| **适合** | **Spring Boot 项目首选** | 非 Spring 项目、需要复杂 Chain 编排 |

### 何时不用 Spring AI 直接调原生 SDK

| 场景 | 原因 |
|------|------|
| **对延迟和调用栈极其敏感** | 多一层通用抽象、Advisor 链与对象转换开销（尽管相对模型推理延迟通常很小，极端低延迟路径仍可评估直连） |
| **需要第一时间使用厂商最新专有能力** | 抽象层适配新协议/新参数通常存在一定滞后 |
| **极简一次性脚本** | 引入整套 Spring Boot + Spring AI 过重 |

### 选型总结

Spring AI（2025 年 1.0 GA）的核心价值在于提供 `ChatClient`、`VectorStore`/Advisor、`@Tool` 等统一抽象，降低切换模型厂商和接入 RAG/Tool Calling 的样板成本；已有 Spring Boot/Cloud 体系优先选 Spring AI，非 Spring 项目或需要深度定制链式编排时可对比 LangChain4j 或直接封装厂商 SDK。

详见 [AI 技术 — RAG](../ai-technology/rag) 和 [AI Agent](../ai-technology/ai-agents)。

## CRaC（Coordinated Restore at Checkpoint）启动加速

Spring Boot 3.2+ 原生集成 CRaC 生命周期回调，可在支持的 Linux + JDK（如 Azul Zulu / BellSoft Liberica 的 CRaC 构建）上，把已完成启动与预热的 JVM 状态做成快照，缩短后续冷启动时间。

### 为什么需要 CRaC

| 场景 | 传统启动痛点 | CRaC 思路 |
|------|-------------|----------|
| **K8s 滚动发布 / HPA 扩容** | 常规 JVM 每次启动都要重复类加载、Bean 初始化与 JIT 预热 | 从离线预热后的 checkpoint 直接恢复进程状态，大幅缩短启动与预热窗口 |
| **Serverless 冷启动** | 冷启动慢、首请求尾延迟高 | 跳过冷启动初始化链路，但受快照体积与磁盘/存储读取速度制约 |

### CRaC 原理

```text
传统启动: JVM 启动 → 类加载 → Bean 初始化 → JIT 预热 → 应用稳定
CRaC:
  ① 离线准备阶段: 启动应用 → 预热关键路径 → 触发 checkpoint，把 JVM 进程状态持久化
  ② 运行恢复阶段: 从 checkpoint 恢复已初始化的 JVM 进程，按需重建外部连接后立即对外服务
```

底层依赖 **Linux CRIU（Checkpoint/Restore In Userspace）**，要求在制作快照前关闭外部网络连接、打开的动态文件句柄等不可直接跨环境复用的资源，并在恢复后重新建立。

### Spring Boot 3 启用 CRaC

```xml
<!-- pom.xml -->
<dependency>
    <groupId>org.crac</groupId>
    <artifactId>crac</artifactId>
    <version>1.5.0</version>
</dependency>
```

```bash
# 1. 用支持 CRaC 的 JDK（如 Azul Zulu / Liberica CRaC 版）启动应用
java -XX:CRaCCheckpointTo=./checkpoint -jar app.jar

# 2. 待应用预热完成，触发 checkpoint（或使用 Spring Boot -Dspring.context.checkpoint=onRefresh）
jcmd <pid> JDK.checkpoint

# 3. 从 checkpoint 恢复启动
java -XX:CRaCRestoreFrom=./checkpoint
```

```java
// 自定义 CRaC Resource 的关键要求：
// 1. 必须向全局上下文注册 Core.getGlobalContext().register(this)（全局上下文持弱引用，Bean 本身须保持强引用）
// 2. DataSource/连接池没有虚构的 reinit() 方法：常规 Spring Boot 应用应优先使用 Spring 内置的
//    SmartLifecycle / CRaC 生命周期管理（或 Hikari 允许挂起时的 suspendPool/evict/resumePool，或重建连接池实例）
@Component
public class ManagedPoolCracResource implements org.crac.Resource {
    private final HikariConfig config;
    private volatile HikariDataSource delegate;

    public ManagedPoolCracResource(HikariConfig config) {
        this.config = config;
        this.delegate = new HikariDataSource(config);
        org.crac.Core.getGlobalContext().register(this); // ★ 必须注册，否则回调不会触发
    }

    public DataSource current() {
        return delegate;
    }

    @Override
    public void beforeCheckpoint(org.crac.Context<? extends org.crac.Resource> context) {
        HikariDataSource ds = this.delegate;
        if (ds != null && !ds.isClosed()) {
            ds.close(); // 快照前彻底关闭底层 socket 与连接池线程
        }
    }

    @Override
    public void afterRestore(org.crac.Context<? extends org.crac.Resource> context) {
        // 恢复后按最新配置重建真实连接池实例（也可用 HikariPoolMXBean 挂起/驱逐/恢复方案）
        this.delegate = new HikariDataSource(config);
    }
}
```

> **Spring Boot 3.2+ 推荐做法**：业务代码通常无需直接操作 `org.crac.Resource`。Spring Framework 的 `LifecycleProcessor` 已对接 CRaC：在 checkpoint 前自动按阶段停止所有 `SmartLifecycle` Bean（包括嵌入式 Web 服务器、消息监听容器等），restore 后自动重启；标准数据源连接池也可依托框架或驱动提供的 CRaC 适配管理，避免手写脆弱的重连状态机。

### CRaC vs GraalVM Native Image 对比

| 维度 | **CRaC** | **GraalVM Native Image** |
|------|---------|-------------------------|
| **冷启动速度** | 快（取决于快照体积与磁盘恢复 I/O） | 极快（本地机器码直接启动） |
| **峰值吞吐** | 保留完整 JIT 优化与预热状态 | 通常低于充分预热的 JIT（除非配 PGO） |
| **常驻内存** | 与常规 JVM 接近 | 显著更低（无完整 JVM 运行时开销） |
| **构建与兼容** | 构建快，兼容绝大多数反射/动态代理库 | 构建耗时长，反射/代理需 AOT 提示，部分库不兼容 |
| **环境限制** | 强依赖 Linux + CRIU 权限 + 支持 CRaC 的 JDK，且需妥善处理密钥/随机数/时间/连接状态 | 产物为目标平台原生二进制，部署环境限制少 |
| **典型适用** | 需要高冷启动速度且不愿牺牲 JIT 峰值与库兼容性的 K8s 服务 | 内存严格受限或极短生命周期的 Serverless / CLI |

## Spring Boot 3.3 / 3.4 新特性速查

3.3 与 3.4 延续了 Boot 3 的启动优化、可观测性与工程体验主线，重点关注以下高价值能力：

| 方向 | 关键特性（3.3 / 3.4） | 工程价值 |
|------|----------------------|---------|
| **启动加速** | **CDS（Class Data Sharing）官方文档化与提取命令支持** | 无需换 JDK 发行版即可通过归档类元数据降低重复类加载开销，可与 AOT 组合使用（收益依应用规模实测） |
| **日志与可观测** | **内置结构化日志（3.4）**、**RestClient/WebClient 指标增强**、**SBOM 端点（3.3）** | 原生支持 ECS / GELF / Logstash JSON 日志格式、默认 HTTP 客户端指标与合规软件物料清单 |
| **测试与本地开发** | **`MockMvcTester`（3.4，基于 AssertJ 流式断言）**、**Docker Compose Service Connection 增强** | 更清晰的 Web 层断言，本地开发自动对接容器依赖 |
| **运行时协同** | **虚拟线程适配完善**（搭配 JDK 24 JEP 491 解决绝大多数 `synchronized` pinning） | 在保留同步编程模型的同时更安全地使用虚拟线程 |

### Spring Modulith（模块化单体）

当团队规模和业务流量还不足以支撑微服务治理成本时，**模块化单体（Modular Monolith）** 提供了清晰的演进路径：

```java
// 把单体拆成强边界模块（仍是单进程部署）
src/main/java/com/example/
  ├── order/          ← Module 1
  │   ├── api/         (跨模块对外接口)
  │   ├── domain/      (聚合根/实体)
  │   └── package-info.java  // @ApplicationModule
  ├── payment/        ← Module 2
  └── shipping/       ← Module 3
```

**核心能力**：编译期/测试期校验模块边界（阻止直接依赖其他模块内部包）、基于 `@ApplicationModuleListener` 与持久化事件发布表解耦跨模块通信、自动生成模块文档，以及按单模块运行集成测试。团队较小时可先以模块化单体落地清晰边界，未来确有独立扩缩容需求再拆微服务。

详见 [Spring Modulith 官方文档](https://spring.io/projects/spring-modulith)。

## Spring Boot 4.0（基于 Spring Framework 7.0，2025-11 GA）

Spring Boot 4.0 与 Spring Framework 7.0 于 2025 年 11 月正式 GA。与 Boot 2 → 3 那次以 `javax → jakarta` 命名空间重写为主的迁移不同，Boot 4.0 将重心放在**框架自身拆瘦、编译期空安全、Web/HTTP 客户端开发体验以及 OpenTelemetry 原生融合**上。

### 1. 代码库模块化（Modularization）与内部 API 收敛

- **Auto-Configuration 拆分**：过去绝大多数自动配置类都打包在单体 `spring-boot-autoconfigure` JAR 中，即便只引入一个简单 Web 应用，类路径里也会携带数十项无关技术的自动配置元数据与条件判断类。Spring Boot 4.0 将自动配置与核心模块按技术域拆分为更细粒度的独立模块（例如数据访问、Web、消息、可观测性各自对应专注的自动配置模块）。
- **内部 API 收敛**：明确区分公开 SPI 与框架内部实现，移除或隐藏大量历史遗留的非公开 API 成员，降低后续演进的耦合面。
- **直接收益**：依赖传递更清晰、启动期条件评估与类路径扫描更轻、AOT / Native Image 静态可达性分析更精准；对**自定义 Starter 作者**而言，必须按实际用到的技术显式声明细粒度自动配置依赖，而不能继续假设整个 `spring-boot-autoconfigure` 会一次性拉入所有配置类。

### 2. 全生态空安全（JSpecify）

历史上 Java 生态的空安全注解高度碎片化（JSR-305 `javax.annotation`、`org.springframework.lang.Nullable`、JetBrains `@Nullable`、SpotBugs 等），不同工具和 Kotlin 编译器对同一签名的理解时常不一致。

Spring Framework 7 与 Spring Boot 4.0 全面采用 **JSpecify**（`@NullMarked` / `@Nullable`）：
- **默认非空，显式标可空**：在包或类上声明 `@NullMarked` 后，参数、返回值和泛型实参默认不可为 `null`，仅对确实允许空值的位置标注 `@Nullable`。
- **工具链与 Kotlin 一致互操作**：IntelliJ IDEA、NullAway（Error Prone）以及 Kotlin 编译器直接识别 JSpecify 语义，Kotlin 调用 Spring API 时显著减少平台类型（`T!`），把大量潜在 NPE 提前拦截在编译期。

```java
@NullMarked
public interface OrderLookupService {
    // 返回值明确可空，调用方必须处理 null；参数 orderId 默认非空
    @Nullable OrderSummary findSummary(String orderId);
}
```

### 3. 原生 API Versioning

过去在 Spring MVC / WebFlux 中做接口版本演进，团队往往需要维护 `/api/v1/...`、`/api/v2/...` 多套 Controller，或者手写自定义 `RequestCondition` 与过滤链。Spring Boot 4.0 / Framework 7 提供开箱即用的原生 API 版本协商能力：

| 扩展点 | 职责 | 典型配置 |
|--------|------|----------|
| **`ApiVersionResolver`** | 从请求中提取客户端声明的版本号 | 支持 Path Segment、HTTP Header（如 `API-Version`）、Query Parameter 或 `MediaType` 参数 |
| **`ApiVersionParser`** | 将提取出的原始字符串解析为可比较的版本对象 | 默认内置语义化版本解析，也可替换为日期版本（如 `2026-01-01`） |
| **`ApiVersionDeprecationHandler`** | 为即将下线的旧版本统一附加废弃提示响应头 | 按标准输出 `Deprecation`、`Sunset` 与迁移文档 `Link` 头，便于网关与前端感知 |

```java
@RestController
@RequestMapping("/api/orders")
public class OrderController {

    @GetMapping(path = "/{id}", version = "1.0")
    public OrderV1 getOrderV1(@PathVariable String id) { ... }

    // 匹配 1.1 及以上的兼容请求
    @GetMapping(path = "/{id}", version = "1.1+")
    public OrderV2 getOrderV2(@PathVariable String id) { ... }
}
```

### 4. 声明式 HTTP Service Client 自动配置

Boot 3 引入 `@HttpExchange` 后，开发者仍需为每个客户端手写 `RestClient.Builder` → `RestClientAdapter` → `HttpServiceProxyFactory` 的 `@Bean` 样板。

Boot 4.0 / Framework 7 提供原生声明式 HTTP Service Client 自动配置：
- 通过 `@ImportHttpServices(group = "user-service", types = UserClient.class)`（或包扫描）将 `@HttpExchange` 接口注册为客户端分组。
- 在 `application.yml` 中按组声明 `base-url`、连接/读取超时、默认 Header 与底层客户端工厂，Spring Boot 自动创建代理 Bean；业务层像普通 `@Service` 一样直接构造器注入 `UserClient` 即可使用。

```java
@Configuration(proxyBeanMethods = false)
@ImportHttpServices(group = "user-service", types = UserClient.class)
public class HttpClientsConfig {
}
```

```yaml
spring:
  http:
    serviceclient:
      user-service:
        base-url: https://user-service.internal
        read-timeout: 2s
```

### 5. OpenTelemetry 一等支持

在 Boot 3 中对接 OpenTelemetry OTLP 后端，通常需要手动组合 `micrometer-tracing-bridge-otel`、`opentelemetry-exporter-otlp`、`micrometer-registry-otlp` 等多项依赖，并小心核对版本兼容矩阵。

Spring Boot 4.0 新增官方 **`spring-boot-starter-opentelemetry`**：
- 开箱自动装配 OpenTelemetry SDK、Resource 属性（服务名、实例标识等）与 OTLP 导出通道。
- 统一导出 **Metrics** 与 **Traces**（并与日志 Trace/Span 上下文关联），让标准 OTel Collector 成为零拼装的默认接入路径。指标、链路与告警体系设计见 [监控与可观测性](../engineering-practice/monitoring-observability)。

### 6. 测试体验与运行时演进

- **`RestTestClient`**：新增与 `RestClient` 风格一致的流式测试客户端，可同时对接 Spring MVC（绑定 `MockMvc` 或独立 Controller）、WebFlux 或真实启动的嵌入式端口，团队无需为了使用现代流式测试 API 而额外拉入 WebFlux 依赖。
- **`@ServiceConnection` 扩展**：进一步扩展对常见数据库、消息队列与可观测性容器（如 OTel Collector / 常见基础设施镜像）的自动连接配置，测试期与 Testcontainers、开发期与 Docker Compose 衔接更顺畅，详见 [测试策略与可靠交付](../engineering-practice/testing-and-delivery)。
- **JDK 17 最低基线 + Java 25 一等支持**：保留 **JDK 17** 作为最低运行基线以降低存量企业升级阻力，同时针对 **Java 25（LTS）** 做一等适配（包括无 pinning 的虚拟线程体验、AOT Cache / 类加载优化以及最新语言特性支持），并同步推进底层依赖大版本（如 Jackson 3）升级。

### 7. Boot 3 → Boot 4 升级避坑清单

| 风险点 | 常见症状 | 应对动作 |
|--------|----------|----------|
| **追踪导出配置与条件注解变更** | 升级后自定义链路导出器不生效或属性绑定报错 | 将旧追踪导出开关统一迁移为 **`management.tracing.export.enabled`**；自定义自动配置中的条件注解替换为 **`@ConditionalOnEnabledTracingExport`** |
| **自动配置模块化导致缺类/Bean 未加载** | 自定义 Starter 编译报找不到某 `*AutoConfiguration` 或测试期缺 Bean | 不再依赖单块 `spring-boot-autoconfigure` 的隐式传递，按模块显式声明对应 Boot 4 Starter 或技术专属自动配置依赖 |
| **移除非公开 API 与历史弃用项** | 反射或直接调用框架内部 helper 类报 `NoSuchMethodError` / 编译失败 | **先升级到 Boot 3.5.x**，开启弃用告警并清理所有 deprecated API 与旧配置键，再跨入 4.0 |
| **第三方 Starter 与 Jackson 3 兼容** | 启动阶段报 `NoClassDefFoundError` 或序列化配置失效 | 逐项核对 MyBatis、SpringDoc、Redisson、Spring Cloud 等生态 Starter 是否已发布适配 Spring Framework 7 / Boot 4 与 Jackson 3（`tools.jackson.*` 包迁移）的正式版本 |
| **JSpecify 空安全编译告警** | 开启 NullAway 或 Kotlin 混编模块出现新增可空性编译错误 | 为跨模块公共接口补齐 `@NullMarked` / `@Nullable` 标注，检查重写方法的参数与返回值可空性协变/逆变规则 |

## 面试常问 & 怎么答

### Q1: Spring Boot 3 有哪些重大变化？

四个核心变化：1) Jakarta 迁移（`javax` → `jakarta`）与自动配置迁移至 `AutoConfiguration.imports`；2) GraalVM Native Image / AOT 及 CRaC、CDS 等冷启动优化体系；3) 虚拟线程支持（JDK 21+，面向 I/O 密集型服务）；4) Observability 统一（Micrometer Observation / Tracing 替代 Sleuth）以及 `RestClient`、`@HttpExchange`、ProblemDetail 等现代 API。最低要求从 Java 8 提升到 Java 17。

### Q2: GraalVM Native Image 的优势和限制？

优势：冷启动快、常驻内存明显低于传统 JVM、产物为单一可执行文件，适合 Serverless、CLI 和资源紧张的轻量服务。限制：反射与动态代理需在构建期通过 AOT 提示预声明、部分老库不兼容、构建耗时长、缺少运行时 JIT 持续优化（峰值吞吐通常不如预热后的 JVM）。适合冷启动和内存敏感场景，不适合长运行计算密集型服务。

### Q3: 虚拟线程和平台线程的区别？

平台线程 1:1 映射 OS 线程，栈与调度成本高；虚拟线程由 JVM 挂载到少量载体 OS 线程上调度，内存占用极小，适合高并发阻塞式 I/O 场景。注意 JDK 版本边界：**JDK 21–23** 在 `synchronized` 块内阻塞 I/O 会 pin 住载体线程，需用 `ReentrantLock` 替代；**JDK 24（JEP 491）** 已解决绝大多数 monitor pinning 场景，但仍需控制下游连接池并发与避免在 `ThreadLocal` 中缓存大对象。

### Q4: Spring Boot 4.0 相比 Boot 3.x 有哪些关键变化？升级要注意什么？

核心变化集中在五个方面：1) **自动配置模块化与内部 API 收敛**，拆分庞大单块 `spring-boot-autoconfigure` 提升启动与 AOT 精度；2) **JSpecify 统一全生态空安全**，解决历史空注解碎片化与 Kotlin 互操作歧义；3) **原生 API Versioning** 与 **`@HttpExchange` 声明式 HTTP Service Client 自动配置**，大幅减少 Web 版本路由和客户端工厂样板；4) **`spring-boot-starter-opentelemetry` 一等支持**直接导出 OTLP Metrics/Traces；5) 新增 **`RestTestClient`**，并保留 **JDK 17 最低基线**同时一等支持 **Java 25**。升级前应先迁至 Boot 3.5.x 清零弃用警告，核对第三方 Starter（含 Jackson 3 与模块化依赖），并同步迁移 `management.tracing.export.enabled` 及 `@ConditionalOnEnabledTracingExport`。

## 看到什么就先想到这类

- 出现 Jakarta、javax → jakarta 迁移、AutoConfiguration.imports。
- 出现 Native Image、AOT、GraalVM、CRaC。
- 出现虚拟线程、Project Loom、JDK 21 / JDK 24 JEP 491 / Java 25。
- 出现 `@HttpExchange`、声明式 HTTP 客户端、`@ImportHttpServices`。
- 出现 Observability、Micrometer、`spring-boot-starter-opentelemetry`、OTLP。
- 出现 Spring Boot 4.0、代码库模块化、JSpecify、原生 API Versioning、`RestTestClient`。
