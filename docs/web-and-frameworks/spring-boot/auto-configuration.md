---
title: 自动配置原理
---

# 自动配置原理

<span class="dig-tag dig-tag--category">Web 与框架</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 高级</span> <span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点
Spring Boot 面试 Top 1 题：**自动配置原理**。关键链路：`@SpringBootApplication` → `@EnableAutoConfiguration` → **`AutoConfiguration.imports`（Boot 3）** / `spring.factories`（Boot 2）→ **`@Conditional` 系列条件注解** → 注册 Bean。理解 **SPI 机制** + **SpringApplication.run 7 大启动阶段** 是高级岗加分项。
:::

---

## @SpringBootApplication 拆解

```java
@SpringBootApplication
// 等价于以下三个注解的组合：
@SpringBootConfiguration    // 标识为配置类（本质就是 @Configuration）
@EnableAutoConfiguration    // 开启自动配置（核心）
@ComponentScan              // 扫描当前包及子包下的 @Component
public class Application {
    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }
}
```

**启动类放在根包下的原因：** @ComponentScan 默认扫描启动类所在包及其子包，放在根包下可以自动扫描所有业务代码。

## SpringApplication.run() 启动 7 大阶段

**Spring Boot 启动流程是高级面试 Top 1 源码追问**。能完整说出 7 个阶段 + 关键事件，立刻区分初级和中高级。

### 启动整体流程

```
1. 创建 SpringApplication 实例
   ├─ 推断应用类型 (Servlet / Reactive / 普通 Java)
   ├─ 加载所有 ApplicationContextInitializer (META-INF SPI)
   ├─ 加载所有 ApplicationListener (META-INF SPI)
   └─ 推断主类 (Main-Class)
         ↓
2. 调用 run(args)
         ↓
3. SpringApplicationRunListeners 启动 → starting 事件
   ├─ 加载 SpringApplicationRunListener (默认 EventPublishingRunListener)
   └─ 触发: ApplicationStartingEvent
         ↓
4. 准备 Environment
   ├─ 创建 StandardServletEnvironment
   ├─ 绑定命令行参数与系统环境变量
   ├─ 通过 EnvironmentPostProcessor 加载 application.yml / application.properties
   └─ 触发: ApplicationEnvironmentPreparedEvent
         ↓
5. 创建 ApplicationContext (容器)
   ├─ AnnotationConfigServletWebServerApplicationContext (Web)
   ├─ AnnotationConfigApplicationContext (非 Web)
   └─ 触发: ApplicationContextInitializedEvent
         ↓
6. 准备 ApplicationContext
   ├─ 调用所有 ApplicationContextInitializer.initialize()
   ├─ 加载主配置类（@SpringBootApplication）作为 BeanDefinition
   └─ 触发: ApplicationPreparedEvent
         ↓
7. refresh() 与就绪回调
   ├─ ConfigurationClassPostProcessor 解析 @Configuration、自动配置类与 @PropertySource
   ├─ 调用 BeanFactoryPostProcessor (修改 BeanDefinition)
   ├─ 注册 BeanPostProcessor
   ├─ 国际化、事件多播器
   ├─ ★ onRefresh() —— Web 场景下启动嵌入式 Tomcat
   ├─ 实例化所有非懒加载 singleton (走 Bean 生命周期)
   ├─ finishRefresh: 启动 Lifecycle，发布 ContextRefreshedEvent
   ├─ 触发: ApplicationStartedEvent（容器已刷新，Runner 尚未执行）
   ├─ 调用 ApplicationRunner / CommandLineRunner
   └─ 触发: ApplicationReadyEvent（所有 Runner 执行完毕，可对外提供服务）
```

::: warning ⚠️ `@PropertySource` 加载时机容易答错
`@PropertySource` 声明在 `@Configuration` 类上，因此它**不是**在步骤 4 `prepareEnvironment` 阶段加载的，而是在步骤 7 `refresh()` 内部由 `ConfigurationClassPostProcessor` 解析配置类时才加入 `Environment`。这意味着 `@PropertySource` 中的属性无法在 `ApplicationEnvironmentPreparedEvent` 阶段生效，也不参与日志系统早期初始化或 `spring.profiles.active` 早期激活。
:::

### 7 大事件（监听 Spring 启动节点必备）

**自定义启动逻辑插入点**——`implements ApplicationListener<XxxEvent>` 或 `@EventListener`：

| 事件 | 何时触发 | 典型用途 |
|------|---------|---------|
| **ApplicationStartingEvent** | run() 一开始 | 日志系统初始化 |
| **ApplicationEnvironmentPreparedEvent** | Environment 准备好但容器没创建 | **动态注入配置**（外部化配置中心）|
| **ApplicationContextInitializedEvent** | Context 创建但 BeanDefinition 未加载 | 修改 ApplicationContext 配置 |
| **ApplicationPreparedEvent** | 容器准备好但还没 refresh | 注册自定义 BeanDefinition |
| **ContextRefreshedEvent** | refresh 完成（**所有 Bean 已创建**）| **常用：业务初始化** |
| **ApplicationStartedEvent** | Runner 执行前 | 容器启动完成 |
| **ApplicationReadyEvent** | **完全就绪，可对外服务** | **健康检查、注册服务发现** |
| **ApplicationFailedEvent** | 启动失败 | 告警 / 清理资源 |

### 启动优化：实战要点

#### 1. 减少自动配置数量

```yaml
# 排除不需要的自动配置
spring:
  autoconfigure:
    exclude:
      - org.springframework.boot.autoconfigure.security.servlet.SecurityAutoConfiguration
      - org.springframework.boot.autoconfigure.flyway.FlywayAutoConfiguration
```

#### 2. 懒加载

```yaml
spring:
  main:
    lazy-initialization: true   # 全局懒加载（可缩短冷启动耗时，但会把初始化成本推迟到首次请求）
```

::: warning ⚠️ 懒加载的副作用

> ① **配置错误推迟到首次请求才暴露** → 启动看着 OK 但访问时崩溃；② **首次请求延迟** → P99 抖动；③ 不适合 K8s readinessProbe 检测。**仅用于开发环境加速调试**，生产慎用。

:::

#### 3. 用 Spring Native（GraalVM AOT）

```bash
# Spring Boot 3 内置 Native 支持
./mvnw -Pnative native:compile
./target/myapp
# 提前编译为本地可执行文件，通常显著降低冷启动时间与常驻内存，
# 但构建耗时更长、反射/动态代理需 AOT 提示，且长期运行峰值吞吐未必高于 JIT
```

#### 4. 监控启动耗时

```yaml
# 开启条件评估报告，排查哪些自动配置生效/跳过
debug: true
logging:
  level:
    org.springframework.boot.autoconfigure.logging.ConditionEvaluationReportLogger: DEBUG

# 暴露 Actuator startup 端点（生产环境需配鉴权，勿对公网裸露）
management:
  endpoints:
    web:
      exposure:
        include: startup,conditions
```

要使 `/actuator/startup` 生效，除引入 `spring-boot-starter-actuator` 并暴露 `startup` 端点外，还必须在启动入口为 `SpringApplication` 配置 **`BufferingApplicationStartup`**（默认不缓冲启动事件）：

```java
public static void main(String[] args) {
    SpringApplication app = new SpringApplication(Application.class);
    app.setApplicationStartup(new BufferingApplicationStartup(2048));
    app.run(args);
}
```

```bash
# GET 返回快照（保留缓冲）；POST 返回并清空缓冲，可查看各阶段与 Bean 创建耗时
curl http://localhost:8080/actuator/startup
```

### 面试梳理要点

- **启动主线**：① 构造 `SpringApplication`（推断应用类型、加载 Initializer/Listener）→ ② 触发 `ApplicationStartingEvent` → ③ 准备 `Environment`（加载外部配置与命令行参数，触发 `ApplicationEnvironmentPreparedEvent`）→ ④ 创建 `ApplicationContext` → ⑤ 准备容器（执行 Initializer、加载主配置类）→ ⑥ `refresh()`（解析 `@Configuration` / `@PropertySource` / 自动配置、`onRefresh` 启动嵌入式容器、实例化非懒加载单例 Bean、发布 `ContextRefreshedEvent`）→ ⑦ 先发布 `ApplicationStartedEvent`，再执行 `ApplicationRunner`/`CommandLineRunner`，全部完成后发布 `ApplicationReadyEvent`。
- **生产排障与优化**：监听业务完全就绪优先选 `ApplicationReadyEvent`；分析启动慢优先用 `BufferingApplicationStartup` + `/actuator/startup` 找到耗时 Bean，再针对性排除无用自动配置或评估 CDS / CRaC / GraalVM Native，而非盲目开启全局懒加载。

## 自动配置加载机制

### Spring Boot 2.x

通过 `SpringFactoriesLoader` 加载 `META-INF/spring.factories` 文件：

```properties
# spring-boot-autoconfigure.jar 中的 spring.factories
org.springframework.boot.autoconfigure.EnableAutoConfiguration=\
  org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration,\
  org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration,\
  ...
```

### Spring Boot 3.x

改用专用文件 `META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports`：

```
org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration
org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration
```

**为什么改？** spring.factories 混合了多种用途（AutoConfiguration、Listener、Initializer 等），专用文件更清晰，加载更快。

## 条件注解体系

自动配置类通过条件注解决定是否生效：

| 注解 | 条件 | 示例 |
|------|------|------|
| @ConditionalOnClass | classpath 上存在指定类 | 有 DataSource.class 才配置数据源 |
| @ConditionalOnMissingClass | classpath 上不存在指定类 | |
| @ConditionalOnBean | 容器中存在指定 Bean | |
| @ConditionalOnMissingBean | 容器中不存在指定 Bean | 用户没自定义就用默认的 |
| @ConditionalOnProperty | 配置属性匹配指定值 | `spring.cache.type=redis` |
| @ConditionalOnWebApplication | 是 Web 应用 | |
| @ConditionalOnJava | Java 版本匹配 | |

### 自动配置生效流程

```
classpath 上有相关类？ → 用户有自定义 Bean？ → 配置属性满足？ → 自动配置生效
      ↓ 没有                    ↓ 有                  ↓ 不满足
    跳过                   跳过（用户优先）           跳过
```

**核心原则：用户配置永远优先。** @ConditionalOnMissingBean 保证了用户自定义的 Bean 不会被覆盖。

### 典型自动配置示例

```java
@AutoConfiguration
@ConditionalOnClass(DataSource.class)                    // classpath 有 DataSource
@EnableConfigurationProperties(DataSourceProperties.class) // 绑定配置属性
public class DataSourceAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean                             // 用户没自定义 DataSource
    public DataSource dataSource(DataSourceProperties properties) {
        return DataSourceBuilder.create()
                .url(properties.getUrl())
                .username(properties.getUsername())
                .password(properties.getPassword())
                .build();
    }
}
```

## Starter 机制

一个 Starter 由两部分组成：

| 组件 | 职责 | 命名 |
|------|------|------|
| starter | 引入依赖（pom 依赖聚合） | `spring-boot-starter-{name}` |
| autoconfigure | 提供自动配置类 | `spring-boot-{name}-autoconfigure` |

**官方 Starter** 命名：`spring-boot-starter-*`（如 `spring-boot-starter-web`）

**第三方 Starter** 命名：`*-spring-boot-starter`（如 `mybatis-spring-boot-starter`）

### 自定义 Starter 步骤

1. 创建 autoconfigure 模块：编写自动配置类 + 条件注解 + 配置属性类
2. 注册到 `META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports`
3. 创建 starter 模块：只包含 pom，依赖 autoconfigure 模块和所需的第三方库
4. 用户引入 starter 依赖即可自动生效

### 自定义 Starter 完整示例

**面试经常追问"你写过 starter 吗？怎么写的？"**——能完整答出三步骤 + 条件注解 + `@ConfigurationProperties`，就能清楚展现 Spring Boot 工程实践能力。

#### 步骤 1：定义配置属性类

```java
@ConfigurationProperties(prefix = "myservice")
@Data
public class MyServiceProperties {
    private boolean enabled = true;
    private String endpoint = "http://localhost:8080";
    private int timeout = 5000;
}
```

#### 步骤 2：编写自动配置类

```java
@AutoConfiguration                                          // ← Boot 3 替代 @Configuration + @AutoConfigureOrder
@ConditionalOnClass(MyServiceClient.class)                  // 只有客户端类在 classpath 才生效
@ConditionalOnProperty(prefix = "myservice", name = "enabled", havingValue = "true", matchIfMissing = true)
@EnableConfigurationProperties(MyServiceProperties.class)   // 启用属性绑定
public class MyServiceAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean                               // 用户没自定义才创建
    public MyServiceClient myServiceClient(MyServiceProperties props) {
        return new MyServiceClient(props.getEndpoint(), props.getTimeout());
    }
}
```

#### 步骤 3：注册到 AutoConfiguration.imports（**Boot 3 新规范**）

```
src/main/resources/META-INF/spring/
└── org.springframework.boot.autoconfigure.AutoConfiguration.imports
```

```
# 文件内容（每行一个全限定类名）
com.example.myservice.autoconfigure.MyServiceAutoConfiguration
```

::: tip 💡 Spring Boot 2 vs 3 关键差异

| 维度 | Boot 2 | **Boot 3** |
|------|--------|---------|
| **注册文件** | `META-INF/spring.factories` | **`META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports`** |
| **文件格式** | `key=value1,value2` 多种用途共用 | **每行一个类，更清晰** |
| **入口注解** | `@Configuration` + 顺序注解 | **`@AutoConfiguration`** 单注解 |
| **加载机制** | `SpringFactoriesLoader` | **`ImportCandidates`** |
| **配置元数据** | spring-configuration-metadata.json | 同 |

**为什么改？** ① spring.factories 混合了 AutoConfiguration、Listener、Initializer 等不同用途，难维护；② 新文件每行一个类，加载更快、Native Image 编译友好；③ 与 Spring Framework 解耦。

:::

### Boot 3 启动加速：从 spring.factories 到 ImportCandidates

```
Boot 2 启动流程（慢）:
  SpringFactoriesLoader 扫描所有 jar 的 spring.factories
  → 每个文件解析 key=value
  → 一次性把所有 EnableAutoConfiguration 类加载到内存
  → 应用 @Conditional 过滤

Boot 3 启动流程（更清晰、AOT 友好）:
  ImportCandidates 只扫描 META-INF/spring/*.imports
  → 每行一个类，无需解析复杂键值
  → 避免加载无关 SPI 键值，且 AOT / Native Image 构建阶段更易静态分析
```

相比 `spring.factories`，专用 `.imports` 文件减少了无关 SPI 的解析开销，也让 AOT / Native Image 更容易在构建期确定候选配置类；具体启动耗时改善取决于项目引入的 Starter 数量与条件评估复杂度，应以实测为准。

## 调试自动配置

```yaml
# application.yml — 查看哪些自动配置生效/未生效
debug: true
```

启动时会打印：
- **Positive matches** — 生效的自动配置及匹配的条件
- **Negative matches** — 未生效的自动配置及不满足的条件

也可以通过 Actuator：`GET /actuator/conditions`

## SPI 机制深度：Java SPI vs Spring SPI

**SPI（Service Provider Interface）是 Spring Boot 自动装配的灵魂**。理解 Java SPI、Spring SPI 和 Dubbo SPI 的差异，是高级 Java 面试的硬通货。

### 三种 SPI 对比

| 维度 | **Java SPI** | **Spring SPI** | **Dubbo SPI** |
|------|------------|--------------|-------------|
| **文件位置** | `META-INF/services/<接口全名>` | `META-INF/spring.factories` (2) / `*.imports` (3) | `META-INF/dubbo/<接口全名>` |
| **加载机制** | `ServiceLoader.load()` | `SpringFactoriesLoader` / `ImportCandidates` | `ExtensionLoader.getExtension(name)` |
| **加载粒度** | **一次性加载所有实现** | 一次性加载所有 | **按名称懒加载** |
| **是否支持 IOC** | ❌ | ❌（只是类加载）| **✅** |
| **是否支持 AOP** | ❌ | ❌ | **✅**（Wrapper 机制）|
| **典型应用** | JDBC Driver、SLF4J | Spring Boot 自动配置 | Dubbo 协议/序列化/集群 |

### Java SPI 经典案例：JDBC Driver

```java
// 1. 接口
public interface java.sql.Driver { ... }

// 2. MySQL Connector 在 META-INF/services/java.sql.Driver 中写入：
// com.mysql.cj.jdbc.Driver

// 3. Java SPI 加载：
ServiceLoader<Driver> loader = ServiceLoader.load(Driver.class);
for (Driver d : loader) { /* 注册到 DriverManager */ }
```

这就是为什么**只需要引入 mysql-connector jar，JDBC 就能自动找到驱动**——纯靠 Java SPI。

### Java SPI 的三大缺陷（Dubbo 为什么自研）

::: warning ⚠️ Java SPI 不适合复杂场景

> ① **必须一次性加载所有实现**，浪费资源；② **不支持按名称取指定实现**（要遍历）；③ **不支持依赖注入**——加载的对象不能 `@Autowired` 其他 Bean。
> 
> Dubbo SPI 解决了全部三个问题，所以阿里所有 RPC/序列化/负载均衡都用 Dubbo SPI 而非 Java SPI。

:::

## 面试常问 & 怎么答

### Q1: 自动配置的加载流程？

@EnableAutoConfiguration 触发加载 META-INF 下的自动配置类列表（Boot 2 用 spring.factories，Boot 3 用 AutoConfiguration.imports）。每个配置类上有条件注解，Spring 依次检查：classpath 有没有相关类、容器有没有用户自定义的 Bean、配置属性是否满足。全部通过才自动注册 Bean。

### Q2: @ConditionalOnMissingBean 的作用？

保证用户配置优先。如果用户已经自定义了一个同类型的 Bean，自动配置就不再创建默认的。这是"约定优于配置"的核心 — 不配置就用默认值，配置了就用你的。

### Q3: 如何自定义 Starter？

两个模块：autoconfigure 模块写自动配置类（@AutoConfiguration + 条件注解 + @ConfigurationProperties），注册到 AutoConfiguration.imports 文件；starter 模块只是一个 pom，引入 autoconfigure 和所需依赖。用户引入 starter 即可自动生效。

## 看到什么就先想到这类

- 出现 @SpringBootApplication、@EnableAutoConfiguration。
- 出现 spring.factories、AutoConfiguration.imports。
- 出现 @ConditionalOnClass、@ConditionalOnMissingBean。
- 出现 Starter 原理、自定义 Starter。
