---
title: JPA 与 MyBatis 集成
---

# JPA 与 MyBatis 集成

## Spring Data JPA vs MyBatis 选型

| 对比项 | Spring Data JPA | MyBatis |
|--------|----------------|---------|
| 开发效率 | ✅ 高（方法名推导、无 SQL） | 中等（需写 SQL） |
| SQL 控制 | ❌ 弱（复杂查询需 @Query 或原生 SQL） | ✅ 强（完全控制 SQL） |
| 灵活性 | 低（ORM 思维，表结构映射对象） | ✅ 高（SQL 思维，适合复杂查询） |
| 学习成本 | 中等（JPA 规范 + Hibernate） | 低（会 SQL 就能上手） |
| 适用场景 | CRUD 为主、领域模型清晰 | 复杂查询多、报表统计、遗留数据库 |
| 国内使用 | 外企、Spring 生态深度用户 | ✅ 国内主流 |

**选型建议：** 国内大多数项目用 MyBatis（SQL 控制力强，团队熟悉）。如果是 CRUD 为主、领域模型清晰、追求开发效率的项目，可以用 JPA。两者也可以共存。

## Spring Data JPA 核心用法

### Repository 接口

```java
// 只需定义接口，Spring Data 自动生成实现
public interface UserRepository extends JpaRepository<User, Long> {
    
    // 方法名推导查询 — 不需要写 SQL
    List<User> findByUsername(String username);
    List<User> findByAgeGreaterThanAndStatus(int age, String status);
    Optional<User> findByEmail(String email);
    
    // @Query — 自定义 JPQL
    @Query("SELECT u FROM User u WHERE u.department.id = :deptId")
    List<User> findByDepartment(@Param("deptId") Long deptId);
    
    // 原生 SQL
    @Query(value = "SELECT * FROM users WHERE created_at > :date", nativeQuery = true)
    List<User> findRecentUsers(@Param("date") LocalDate date);
}
```

### JPA 核心注解

| 注解 | 说明 |
|------|------|
| @Entity | 标记实体类 |
| @Table | 指定表名 |
| @Id | 主键 |
| @GeneratedValue | 主键生成策略（IDENTITY、SEQUENCE、AUTO） |
| @Column | 列映射 |
| @OneToMany / @ManyToOne | 关联关系 |
| @Transient | 不映射到数据库 |

## MyBatis 核心用法

### XML 映射（主流）

```java
// Mapper 接口
@Mapper
public interface UserMapper {
    User selectById(Long id);
    List<User> selectByCondition(UserQuery query);
    int insert(User user);
    int update(User user);
}
```

```xml
<!-- UserMapper.xml -->
<mapper namespace="com.example.mapper.UserMapper">
    
    <resultMap id="userMap" type="User">
        <id property="id" column="id"/>
        <result property="username" column="user_name"/>
        <result property="createTime" column="created_at"/>
    </resultMap>
    
    <select id="selectById" resultMap="userMap">
        SELECT * FROM users WHERE id = #{id}
    </select>
    
    <!-- 动态 SQL -->
    <select id="selectByCondition" resultMap="userMap">
        SELECT * FROM users
        <where>
            <if test="username != null">
                AND user_name LIKE CONCAT('%', #{username}, '%')
            </if>
            <if test="status != null">
                AND status = #{status}
            </if>
            <if test="minAge != null">
                AND age >= #{minAge}
            </if>
        </where>
        ORDER BY created_at DESC
    </select>
</mapper>
```

### #{} vs ${}

| 语法 | 处理方式 | SQL 注入 | 使用场景 |
|------|----------|----------|----------|
| `#{}` | 预编译（PreparedStatement 参数） | ✅ 安全 | 绝大多数场景 |
| `${}` | 字符串拼接 | ❌ 有风险 | 动态表名、列名、ORDER BY |

```xml
<!-- ✅ 安全 — 预编译 -->
SELECT * FROM users WHERE id = #{id}
<!-- 实际执行: SELECT * FROM users WHERE id = ? -->

<!-- ❌ 危险 — 字符串拼接，可能 SQL 注入 -->
SELECT * FROM users WHERE id = ${id}
<!-- 实际执行: SELECT * FROM users WHERE id = 1 OR 1=1 -->

<!-- $() 的合理用途 — 动态表名 -->
SELECT * FROM ${tableName} WHERE id = #{id}
```

### MyBatis-Plus 简述

MyBatis-Plus 是 MyBatis 的增强工具，在 MyBatis 基础上只做增强不做改变：

- 内置通用 CRUD（BaseMapper）— 单表操作不用写 SQL
- 条件构造器（QueryWrapper / LambdaQueryWrapper）— 链式编程
- 分页插件 — 自动分页
- 代码生成器 — 自动生成 Entity、Mapper、Service

```java
// 继承 BaseMapper 即获得基础 CRUD
public interface UserMapper extends BaseMapper<User> { }

// 条件查询
List<User> users = userMapper.selectList(
    new LambdaQueryWrapper<User>()
        .eq(User::getStatus, "active")
        .ge(User::getAge, 18)
        .orderByDesc(User::getCreateTime)
);
```

## 数据源与连接池

### HikariCP（Spring Boot 默认）

Spring Boot 2.x+ 默认使用 HikariCP，是一款低开销、并发友好的 JDBC 连接池。

```yaml
spring:
  datasource:
    url: jdbc:mysql://localhost:3306/mydb?useSSL=false&serverTimezone=Asia/Shanghai
    username: root
    password: secret
    driver-class-name: com.mysql.cj.jdbc.Driver
    hikari:
      maximum-pool-size: 20          # 最大连接数（默认 10）
      minimum-idle: 5                # 最小空闲连接
      idle-timeout: 600000           # 空闲超时（10 分钟）
      max-lifetime: 1800000          # 连接最大生命周期（30 分钟）
      connection-timeout: 30000      # 获取连接超时（30 秒）
```

**连接池大小起点参考：** Oracle 经验公式 `connections = ((core_count * 2) + effective_spindle_count)` 针对的是**数据库服务端能够高效并行服务的总活跃连接数**（多实例部署时要按所有应用实例之和统筹，而不是每个 Pod 无脑乘倍），最终大小需通过压测与监控拐点确定。

### 连接池容量估算与排队论边界

::: tip 💡 「Hikari `maximum-pool-size` 怎么定？」的工程思路
连接池容量既不能拍脑袋，也**不能仅靠一条公式直接算出“最优值”**。合理做法是：先用 Little 定律估算稳态平均在途占用基线，再约束所有应用实例叠加后的数据库总连接上限，最后结合压测和等待耗时监控找吞吐/延迟拐点。
:::

#### Little 定律能算什么，不能算什么

$$L = \lambda \times W$$

- **$L$**：系统稳态下的**平均在途连接占用数**（单位：连接数）
- **$\lambda$**：请求到达率（单位：事务或借用次数 / 秒）
- **$W$**：**单次借用持有连接的平均总时长（hold time，秒）**

这里有三个高频边界必须说清：
1. **估算的是稳态平均在途数，而非“最优连接池大小”**：$L$ 只给出稳态平均并发占用的粗略下界，不能直接推导最优池大小，也无法直接推算固定的 P99 倍数。
2. **$W$ 不是单纯的“单次 SQL 耗时”**：在开启 `@Transactional` 时，连接从事务开始（或首次取连接）一直持有到提交/回滚为止——期间包含多条 SQL 往返、行锁等待、Java 业务计算，甚至若误把远程 RPC/HTTP 放进事务，也会把网络等待全部算进 $W$。缩短事务边界往往比盲目调大连接池更有效。
3. **多实例叠加与数据库上限**：应用通常有 $N$ 个副本共享同一个数据库，单副本池大小还受 `N × maximum-pool-size` 不超过数据库承载能力的约束。

**基线估算示例**：某单实例每秒开启 500 个短事务，平均连接持有时长（含事务内全部 SQL 与业务处理）为 20 ms（0.02 s），则稳态平均同时占用连接数约 $L = 500 \times 0.02 = 10$。考虑突发流量、慢查询长尾与 GC 抖动，可将压测起点设在略高于基线（例如 15–20）并结合多实例总连接预算进行验证，而不是把公式结果直接当终值。

#### 为什么连接池越大反而可能越慢

[HikariCP Wiki（About Pool Sizing）](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing) 用 PostgreSQL 基准案例演示过一个反直觉现象：在特定硬件与负载下，当活跃连接数远超数据库 CPU 与 I/O 并行能力时，总吞吐（TPS）反而明显下滑、尾延迟恶化。常见瓶颈如下：

| 瓶颈 | 解释 |
|------|------|
| **CPU 上下文切换** | 数据库同时活跃的工作线程远超 CPU 核数，引发频繁调度与缓存失效 |
| **磁盘 IO 队列堆积** | 过多并发事务同时刷盘/写日志，I/O 队列拉长 |
| **锁竞争放大** | 缓冲池、行锁、元数据锁等内部争用随并发度上升非线性恶化 |
| **连接内存与网络开销** | 每条数据库连接都会占用服务端会话内存与 socket 缓冲 |

#### 经验起点公式与验证方法

```text
数据库侧并行连接参考起点 ≈ (DB_core_count × 2) + effective_spindle_count
```

- `DB_core_count`：数据库服务器 CPU 核数；`effective_spindle_count`：有效并发磁盘通道（SSD / 云盘常按 1 估作起点）。
- 该公式只用于给出**数据库总活跃连接数的压测起点**，并不是普适公式；当存在跨实例共享 DB、长事务或高 I/O 等待时，必须实测调校。

::: warning ⚠️ 如何验证连接池配置是否合理
1. **梯度压测**：从较小池容量（如 10）起步逐步调整，同时观察 TPS、P95/P99 与 DB CPU/锁等待，找到吞吐见顶或延迟抬升的拐点。
2. **监控 Hikari 指标**：重点看 `hikaricp_connections_active`、`hikaricp_connections_pending`（排队线程数）和 `hikaricp_connections_acquire`（获取连接耗时）。
3. **观察 DB 端连接状态**：通过 `SHOW PROCESSLIST` / `pg_stat_activity` 看活跃与空闲占比，避免连接长期闲置或把 DB 连接打满。
4. **关注 `connection-timeout` 告警**：持续出现排队超时时，先排查是否存在慢 SQL、长事务或连接泄漏，再评估是否需要扩容。
:::

#### 排队论直觉：为什么不能把连接池跑到满载

在排队模型中，当请求到达率 $\lambda$ 逼近池处理上限 $\mu c$（即利用率 $\rho = \lambda / (\mu c) \to 1$）时，等待队列和尾延迟都会呈**非线性陡增**；具体 P99 放大多少取决于服务时间分布（如慢 SQL 重尾程度）和流量突发特性，不存在对所有业务通用的固定 P99 倍数。工程实践通常为稳态利用率保留充足余量（例如控制在 60%–70% 以下），并配合合理的 `connection-timeout` 快速失败，防止排队雪崩。

### 连接池关键参数与坑

| 参数 | 含义 | 生产推荐 | 坑 |
|------|------|---------|------|
| **maximum-pool-size** | 最大连接数 | **10-20**（不要无脑设大）| 设 200 会让 MySQL 反而变慢 |
| **minimum-idle** | 最小空闲 | 等于 max（**HikariCP 官方建议**）| 频繁创建销毁连接慢 |
| **connection-timeout** | 等连接超时 | 3-10 秒 | 默认 30 秒太长，会拖垮上游 |
| **max-lifetime** | 连接最大存活时间 | **比 MySQL wait_timeout 短**（如 28 分钟）| 超过 MySQL 主动断开会报"Connection is closed" |
| **validation-query** | 检测语句 | MySQL 8+ 不需要 | 老版本用 `SELECT 1` |
| **leak-detection-threshold** | 泄漏检测阈值 | **5-10 秒**（开发期开，生产慎用）| 不开就发现不了连接泄漏 |
| **keepalive-time** | 心跳保活 | 30-60 秒 | 防止防火墙断连 |

::: warning ⚠️ 连接池配置 Top 3 坑

> ① **maximum-pool-size 过大**：MySQL 上下文切换瓶颈，500 连接吞吐反而下降；② **max-lifetime > MySQL wait_timeout**：连接被 MySQL 断开但池子不知道，下次借连接报 `Connection is closed`；③ **没设 leak-detection-threshold**：连接泄漏不报警，最后连接耗尽全挂。

:::

## N+1 查询问题：ORM 最经典的性能杀手

**N+1 是 ORM 面试 Top 1 性能题**——能讲清楚是什么、怎么发现、怎么解决，立刻显出对 ORM 的真正理解。

### 什么是 N+1

```java
// JPA 查询用户列表，每个 User 有多个 Order
List<User> users = userRepo.findAll();   // 1 次 SQL: SELECT * FROM user
for (User u : users) {
    System.out.println(u.getOrders());   // N 次 SQL: SELECT * FROM order WHERE user_id=?
}
// 总共 1 + N 次 SQL → N+1 问题
```

**1 次主查询 + N 次关联查询** = 数据量越大 SQL 越多，直接打爆数据库。

### N+1 的根因

| ORM | 触发原因 |
|-----|---------|
| **JPA / Hibernate** | 两类都要警惕：① `@OneToMany` / `@ManyToMany` 默认 **`FetchType.LAZY`**，循环访问关联集合时逐条触发查询；② **`@ManyToOne` / `@OneToOne` 在 JPA 规范中默认是 `FetchType.EAGER`**，执行 JPQL 列表查询（如 `SELECT o FROM Order o`）时即使业务没用到关联对象，也会为每条记录额外发出 N 次关联查询——因此工程中通常需显式改成 `FetchType.LAZY` |
| **MyBatis** | `resultMap` 使用了嵌套查询（`<association select="...">` / `<collection select="...">`）；**无论 `fetchType` 配成 `lazy` 还是 `eager`，嵌套查询都会执行 1 + N 次 SQL**（只是触发时机不同） |

### 4 种真正消除或缓解 N+1 的方案

| 方案 | 适用 ORM | 原理 | 代价 |
|------|---------|------|------|
| **JOIN FETCH** | JPA | `SELECT u FROM User u LEFT JOIN FETCH u.orders` 一次 JOIN 取回 | 一对多 JOIN 会产生行重复，配合分页易触发内存分页 |
| **`@EntityGraph`** | JPA | 注解声明本次查询要一并抓取的关联路径 | 同上，需注意集合关联分页限制 |
| **JOIN 嵌套结果映射（nested resultMap）** | MyBatis | 一条 `LEFT JOIN` SQL 查回后由 `<collection ofType="...">` 折叠为对象树 | 同样需注意一对多分页（主表先分页再 JOIN） |
| **批量 `IN` 查询 / `@BatchSize`** | 通用（JPA & MyBatis） | 先查主表 ID 列表，再一次 `WHERE user_id IN (...)`（或 Hibernate `@BatchSize` 分批）回填 | 2 次（或少量分批）SQL 替代 N+1，最适合需要主表分页的场景 |

#### JPA 解法示例

```java
// 0. 实体定义时：把默认 EAGER 的 @ManyToOne / @OneToOne 显式改为 LAZY，防止列表查询默认触发 N+1
@ManyToOne(fetch = FetchType.LAZY)
@JoinColumn(name = "user_id")
private User user;

// ❌ 触发 N+1
@Query("SELECT u FROM User u WHERE u.status = 1")
List<User> findActiveUsers();

// ✅ 方案 1: JOIN FETCH（一次 JOIN）
@Query("SELECT DISTINCT u FROM User u LEFT JOIN FETCH u.orders WHERE u.status = 1")
List<User> findActiveUsers();

// ✅ 方案 2: @EntityGraph
@EntityGraph(attributePaths = {"orders"})
@Query("SELECT u FROM User u WHERE u.status = 1")
List<User> findActiveUsers();

// ✅ 方案 3: Hibernate @BatchSize（每次按 IN 批量取 50 个 user 的 orders）
@OneToMany(mappedBy = "user", fetch = FetchType.LAZY)
@BatchSize(size = 50)
private List<Order> orders;
// → 1 + ceil(N/50) 次 SQL
```

#### MyBatis 解法

```xml
<!-- ❌ 反例：nested select 即使设置 fetchType="eager" 依然是 1 + N 次 SQL（只是立刻发，不会合并查询） -->
<resultMap id="userNestedSelectMap" type="User">
  <id property="id" column="id"/>
  <collection property="orders" select="findOrdersByUser"
              column="id" fetchType="eager"/>
</resultMap>

<!-- ✅ 方案 A：一次 JOIN + 嵌套结果映射（nested resultMap，仅 1 次 SQL） -->
<resultMap id="userMap" type="User">
  <id property="id" column="u_id"/>
  <collection property="orders" ofType="Order">
    <id property="id" column="o_id"/>
    <result property="amount" column="o_amount"/>
  </collection>
</resultMap>
<select id="findActiveUsers" resultMap="userMap">
  SELECT u.id u_id, o.id o_id, o.amount o_amount
  FROM user u LEFT JOIN order o ON u.id = o.user_id
  WHERE u.status = 1
</select>

<!-- ✅ 方案 B（需要分页时首选）：业务层先分页查主表拿 userIds，再批量 IN 查询并在内存中按 userId 分组组装（共 2 次 SQL） -->
<select id="findOrdersByUserIds" resultType="Order">
  SELECT id, user_id, amount
  FROM order
  WHERE user_id IN
  <foreach collection="userIds" item="uid" open="(" separator="," close=")">
    #{uid}
  </foreach>
</select>
```

### 怎么发现 N+1

```properties
# JPA: 打印所有 SQL
spring.jpa.show-sql=true
spring.jpa.properties.hibernate.format_sql=true

# MyBatis: 启用日志
logging.level.com.example.mapper=DEBUG

# 生产/测试环境: P6Spy / datasource-proxy 拦截并统计单请求 SQL 次数，超阈值告警
```

::: tip 💡 N+1 面试排查与回答要点

先区分默认策略与根因：JPA 中 `@OneToMany` 默认 `LAZY`（遍历触发 N 次查询），而 `@ManyToOne`/`@OneToOne` 默认是 `EAGER`（常需显式改为 `LAZY` 避免列表查询隐式 N+1），再按需用 `JOIN FETCH`、`@EntityGraph` 或 `@BatchSize` 抓取；MyBatis 中嵌套查询（nested select）无论 `lazy` 还是 `eager` 仍是 N+1，必须改成 `LEFT JOIN` 嵌套结果映射（nested resultMap）或两步批量 `IN` 查询（分页场景首选）。上线前配合 SQL 日志或 `datasource-proxy`/P6Spy 统计单请求 SQL 数即可及早暴露。

:::

## Hibernate 一级缓存 / 二级缓存

**JPA/Hibernate 缓存机制** 是面试的"加分细节"：

| 缓存 | 范围 | 默认开启 | 适用 |
|------|------|---------|------|
| **一级缓存（Session）** | 单次事务/Session 内 | **是** | 同一事务多次查同一个对象不重复 |
| **二级缓存（SessionFactory）** | 整个应用 | **否** | 读多写少的字典表 / 配置 |
| **查询缓存** | SQL → 结果 | 否 | 几乎不推荐用（命中率低）|

::: warning ⚠️ 一级缓存的"脏读"陷阱

> Hibernate 一级缓存默认开启，但**只对同一对象 ID** 生效。同一事务内：
> ```java
> User u1 = repo.findById(1L);   // 走 DB
> jdbcTemplate.update("UPDATE user SET name='X' WHERE id=1");  // 绕开 ORM
> User u2 = repo.findById(1L);   // 还从一级缓存返回旧数据 → 看不到 X
> ```
> 解决：要么全走 ORM，要么用 `entityManager.clear()` 清缓存。

:::

## MyBatis 执行原理深度

**MyBatis 内部源码是 Java 后端面试 Top 5 高频追问点**——能讲清"Mapper 接口怎么变成 SQL 执行的"立刻显出对 MyBatis 的真正理解。

### Mapper 接口的实现：JDK 动态代理

```
@Mapper UserMapper          ← 只是接口，没有实现类！

那 userMapper.findById(1) 怎么执行的？

Spring 启动时:
  ① MapperScannerConfigurer 扫描 @Mapper 接口
  ② 为每个 Mapper 用 JDK 动态代理生成代理对象
  ③ 把代理对象注册为 Spring Bean

运行时调用 userMapper.findById(1):
  → MapperProxy.invoke(method, args)
    ↓
  → 根据 method 找到对应的 MappedStatement (含 SQL)
    ↓
  → SqlSession.selectOne(statementId, args)
    ↓
  → Executor.query() (走缓存或 DB)
    ↓
  → StatementHandler 准备 PreparedStatement
    ↓
  → ParameterHandler 绑定参数
    ↓
  → JDBC 执行 SQL
    ↓
  → ResultSetHandler 把 ResultSet 映射回 Java 对象
```

### 四大核心组件

| 组件 | 职责 |
|------|------|
| **Executor**（执行器）| 顶层入口，控制缓存、事务、批处理 |
| **StatementHandler** | 负责 JDBC PreparedStatement 的创建和参数绑定 |
| **ParameterHandler** | 把 Java 参数填到 `?` 占位符 |
| **ResultSetHandler** | 把 JDBC ResultSet 转换为 Java 对象（按 resultMap）|

### MyBatis 一级缓存 vs 二级缓存

| 缓存 | 范围 | 默认 | 生命周期 | 推荐生产用法 |
|------|------|------|---------|-----------|
| **一级缓存（Session/SqlSession）** | 单个 SqlSession | **默认开启** | SqlSession 关闭即销毁 | **保留默认**（同一事务内重复查询有用）|
| **二级缓存（Namespace/Mapper）** | 整个应用，按 Mapper namespace 划分 | 关闭 | 应用启动到关闭 | **生产建议关闭**，用 Redis 替代 |

#### 一级缓存的关键陷阱（生产 Top 1 踩坑）

```java
// 同一事务内
User u1 = userMapper.findById(1);   // 走 DB → 缓存
// ... 中间没有写操作
User u2 = userMapper.findById(1);   // 命中缓存 ✓

// 但只要发生任何 INSERT/UPDATE/DELETE → 一级缓存全部清空
userMapper.updateXXX();              // 清缓存
User u3 = userMapper.findById(1);   // 又走 DB
```

::: warning ⚠️ 为什么二级缓存生产慎用

> ① **分布式部署下不同步**——N 个节点 N 份独立缓存；② **侵入业务**——所有 update 必须经过同一 namespace，跨表更新无法感知；③ **替代方案明显更好**——直接用 Redis 做分布式缓存，可控且一致性更好。
>
> **生产实践**：`mybatis.configuration.cache-enabled=false` + 业务层显式用 `@Cacheable` + Redis。

:::

### MyBatis Plugin（拦截器）机制

**面试 Top 3 追问**：能用 Plugin 实现什么？答出**分页 / 数据脱敏 / 多租户 / SQL 监控 / 加密** 立刻加分。

#### 4 个可拦截点

```java
@Intercepts({
    @Signature(type = Executor.class,         method = "update", args = {...}),  // 增删改
    @Signature(type = Executor.class,         method = "query",  args = {...}),  // 查询
    @Signature(type = StatementHandler.class, method = "prepare", args = {...}), // SQL 准备
    @Signature(type = ParameterHandler.class, method = "setParameters", args = {...}),
    @Signature(type = ResultSetHandler.class, method = "handleResultSets", args = {...})
})
```

| 拦截对象 | 典型用法 |
|---------|---------|
| **Executor** | PageHelper 分页、二级缓存增强 |
| **StatementHandler** | **改写 SQL**（多租户、敏感字段脱敏、SQL 监控）|
| **ParameterHandler** | 参数加密（如手机号、身份证）|
| **ResultSetHandler** | 结果集解密、字段脱敏 |

#### 实战：分页插件原理（PageHelper）

```java
@Intercepts(@Signature(type = Executor.class, method = "query", args = {...}))
public class PaginationInterceptor implements Interceptor {
    public Object intercept(Invocation invocation) throws Throwable {
        // 1. 从 ThreadLocal 取出 PageHelper.startPage(1, 10) 设置的分页参数
        Page page = PageContext.getLocalPage();
        if (page == null) return invocation.proceed();    // 没设分页 → 原样执行

        // 2. 拦截原 SQL，加上 LIMIT
        BoundSql boundSql = ...;
        String pageSql = boundSql.getSql() + " LIMIT " + page.getOffset() + "," + page.getSize();

        // 3. 再查一次 SELECT COUNT(*) 算总数
        long total = countQuery(...);
        page.setTotal(total);

        // 4. 用 pageSql 真正执行
        return executeWithSql(pageSql);
    }
}
```

::: tip 💡 多租户实战

> 用 StatementHandler Plugin **自动给所有 SQL 加上 `WHERE tenant_id = ?`** → 业务代码完全感知不到多租户。这是 SaaS 公司必备技巧。

:::

### MyBatis 与 MyBatis-Plus

| 维度 | **MyBatis** | **MyBatis-Plus** |
|------|----------|---------|
| **CRUD** | 手写 SQL | **`BaseMapper` 内置 CRUD** |
| **分页** | 需 PageHelper 插件 | 内置 `IPage` |
| **条件构造** | 拼字符串 / 动态 SQL | **`LambdaQueryWrapper` 类型安全** |
| **代码生成** | 无 | 内置生成器（Entity/Mapper/Service）|
| **租户/字段加密/逻辑删除** | 自己写 | 内置 |
| **生产推荐** | 老项目 | **新项目首选** |

```java
// MyBatis-Plus LambdaQueryWrapper（编译期检查字段名）
LambdaQueryWrapper<User> wrapper = new LambdaQueryWrapper<User>()
    .eq(User::getStatus, 1)
    .gt(User::getAge, 18)
    .orderByDesc(User::getCreatedAt);
List<User> users = userMapper.selectList(wrapper);
```

::: warning ⚠️ MyBatis-Plus 也有坑

> ① 复杂 JOIN 仍要手写 XML；② 默认乐观锁、逻辑删除注解要全局配置；③ Wrapper 滥用会让 SQL 难追踪——生产建议给关键模块开启 SQL 日志。

:::

## JdbcClient：Spring 6.1+ 的现代 SQL 客户端

::: tip 💡 2026 新选择
Spring 6.1 / Boot 3.2 引入 **`JdbcClient`**，一个 **fluent builder** 风格的 JDBC API，**官方推荐替代 `JdbcTemplate` 和 `NamedParameterJdbcTemplate`**。语法更现代，与 record / Optional 友好。
:::

```java
@Repository
class UserRepo {
    private final JdbcClient client;

    UserRepo(JdbcClient client) { this.client = client; }

    Optional<User> findById(long id) {
        return client.sql("SELECT * FROM users WHERE id = :id")
            .param("id", id)
            .query(User.class)            // 自动映射到 record/POJO
            .optional();
    }

    List<User> findActive() {
        return client.sql("SELECT * FROM users WHERE status = ?")
            .param(1, "ACTIVE")
            .query(User.class).list();
    }

    long insert(User u) {
        return client.sql("INSERT INTO users(name, email) VALUES(:n, :e)")
            .param("n", u.name()).param("e", u.email())
            .update();
    }
}
```

| 维度 | JdbcTemplate | NamedParameterJdbcTemplate | **JdbcClient** |
|------|--------------|---------------------------|----------------|
| 参数风格 | `?` 位置参数 | 命名参数 | **两种都支持** |
| 链式 API | ❌ 大量重载方法 | ❌ | ✅ Fluent Builder |
| record / POJO | 需手写 RowMapper | 同左 | **`query(MyRecord.class)` 自动映射** |
| Optional | 需 catch `EmptyResultDataAccessException` | 同左 | **`.optional()` 一行** |
| 流式 | ❌ | ❌ | `.stream()` 返回 `Stream<T>` |

**选型建议**：① 新项目 / 重构 → **JdbcClient**；② 老代码与 JdbcTemplate 共存即可，无需强行替换；③ 复杂多表查询仍可走 MyBatis（JdbcClient 不提供 ORM 能力）。

## Hibernate 6.x / Spring Data JPA 现代最佳实践

| 主题 | Hibernate 5 时代 | Hibernate 6 / JPA 3.x（Boot 3） |
|------|----------------|--------------------------------|
| **包名** | `javax.persistence.*` | `jakarta.persistence.*` |
| **方言** | 必须指定 `MySQL8Dialect` | **自动检测**（无需配置） |
| **批量插入** | `hibernate.jdbc.batch_size` + 手动 flush | 同左，但 **`@SQLInsert` 注解** 可写原生批量 |
| **N+1 解决** | `@EntityGraph` / JPQL `JOIN FETCH` | **`@EntityGraph` 仍是首选**；新增 `@FetchProfile` |
| **DTO 投影** | `@Query` + 构造器表达式 | **JPA 3.1 `_TypedQueryReference`**，类型更安全 |
| **records 支持** | ❌ | ✅ **可直接做投影目标**（`interface` 或 `record`） |

::: warning ⚠️ Spring Data JPA 三个 2026 高频坑
1. **`@Transactional` + `findById` 后改对象** → 自动 dirty check 触发 UPDATE，**忘记 `@Transactional` 不会保存**
2. **`findAll(Pageable)` 全表 `COUNT(*)`** → 大表慢；改 `Slice<T>` 或显式 `@Query` 不带 count
3. **`LazyInitializationException`** 仍是 Top 1 → 严禁在 Controller 层访问懒加载关联；用 DTO 投影 / `@EntityGraph` / Open Session In View（**新项目不推荐 OSIV**，已默认关闭）
:::

## R2DBC 与响应式 ORM 现状（2026）

::: tip 💡 现状速判
**虚拟线程让 R2DBC 的"必要性"大幅下降**。除非你已经是 WebFlux 栈或追求流式数据，**新项目建议先用 MVC + JDBC/JdbcClient + Loom**。
:::

| 方案 | 状态 | 适合 |
|------|------|------|
| **Spring Data R2DBC** | ✅ 稳定 | WebFlux + 高并发流式查询 |
| **Hibernate Reactive** | ✅ 稳定 | Quarkus / WebFlux 项目；JPA API 响应式版 |
| **jOOQ + R2DBC** | ✅ | 强类型 SQL + 响应式 |
| **MyBatis 响应式** | ❌ 无官方支持 | — |

## 面试常问 & 怎么答

### Q1: JPA 和 MyBatis 怎么选？

看项目需求：CRUD 为主、领域模型清晰选 JPA（开发效率高）；复杂查询多、需要精确控制 SQL 选 MyBatis（灵活性强）。国内大多数项目用 MyBatis，外企和 Spring 深度用户倾向 JPA。两者也可以共存。

### Q2: MyBatis 的 #{} 和 ${} 的区别？

#{} 是预编译参数（PreparedStatement），安全防 SQL 注入，绝大多数场景使用；${} 是字符串拼接，有 SQL 注入风险，只在动态表名、列名、ORDER BY 等不能用预编译的场景使用。

### Q3: 连接池怎么配置？

Spring Boot 默认用 HikariCP。核心参数是 maximum-pool-size（最大连接数，默认 10），经验公式是 CPU 核心数 × 2 + 磁盘数。不要设太大，过多连接反而因上下文切换降低性能。

## 看到什么就先想到这类

- 出现 JPA vs MyBatis 选型。
- 出现 #{} vs ${}、SQL 注入。
- 出现 ResultMap、动态 SQL。
- 出现数据源、连接池、HikariCP。
