---
title: Spring Security
---

# Spring Security

<span class="dig-tag dig-tag--category">Web 与框架</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 高级</span> <span class="dig-tag dig-tag--hot">🔥🔥 高频</span>

::: tip 💡 核心要点
Spring 安全框架，底层是 **Servlet Filter 过滤器链**。面试三大重点：**认证流程（AuthenticationManager → Provider → UserDetailsService）**、**JWT 实现思路与安全隐患**、**OAuth2 授权模式与 RFC 9700 最佳实践**。2026 必补：**Security 5→6 Lambda DSL 迁移**、**OAuth2 Resource Server JWT vs Opaque 决策**、**Method Security `@PreAuthorize` SpEL 与对象级鉴权**。
:::

---

## 概念

- Spring Security 本质是一组 Servlet Filter，在请求到达 Controller 之前完成认证和授权。
- 认证（Authentication）解决"你是谁"，授权（Authorization）解决"你能做什么"。
- Spring Boot 自动配置了 Spring Security 的默认行为 — 所有请求需要认证、提供表单登录和 HTTP Basic。

## 过滤器链架构

```
HTTP 请求 → DelegatingFilterProxy → FilterChainProxy → SecurityFilterChain → Controller
```

### 核心组件

| 组件 | 职责 |
|------|------|
| DelegatingFilterProxy | Servlet Filter，桥接到 Spring 管理的 FilterChainProxy |
| FilterChainProxy | 管理多个 SecurityFilterChain，根据 URL 匹配选择 |
| SecurityFilterChain | 一条过滤器链，包含多个安全相关的 Filter |

### 核心过滤器（按顺序）

| 过滤器 | 职责 |
|--------|------|
| SecurityContextHolderFilter | **从 SecurityContextRepository 加载 SecurityContext**（⚠️ Spring Security 6+ 取代了 SecurityContextPersistenceFilter） |
| UsernamePasswordAuthenticationFilter | 处理表单登录（/login POST） |
| BasicAuthenticationFilter | 处理 HTTP Basic 认证 |
| BearerTokenAuthenticationFilter | 处理 Bearer Token（JWT/OAuth2） |
| ExceptionTranslationFilter | 捕获认证/授权异常，返回 401/403 |
| AuthorizationFilter | 最终的授权检查（**Spring Security 6.0+ 统一取代 FilterSecurityInterceptor，后者已 @Deprecated**） |

::: warning ⚠️ Spring Security 5 → 6 重要变更清单

> ① **`WebSecurityConfigurerAdapter` 已于 Security 5.7+ 标记 @Deprecated，6.0+ 完全移除**；改用 **声明 `SecurityFilterChain` Bean** 的函数式配置。
> ② **`antMatchers()` / `mvcMatchers()` / `regexMatchers()` 已于 6.0+ 移除**，统一改用 **`requestMatchers()`**。
> ③ **`SecurityContextPersistenceFilter` 已移除**，改由 `SecurityContextHolderFilter` + `SecurityContextRepository` 代替（明确读写分离）。
> ④ **`FilterSecurityInterceptor` 已 @Deprecated**，由 `AuthorizationFilter` 取代。
> ⑤ **默认开启 CSRF 保护、默认使用 Lambda DSL**（链式换行风格变了）。

```java
// ✅ Spring Security 6 标准写法
@Bean
SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
    http
        .authorizeHttpRequests(auth -> auth
            .requestMatchers("/public/**").permitAll()      // ⚠️ 不再是 antMatchers
            .anyRequest().authenticated()
        )
        .formLogin(Customizer.withDefaults())
        .csrf(Customizer.withDefaults());                    // 默认开启
    return http.build();
}
```

:::

## 认证流程

```
请求 → AuthenticationFilter → AuthenticationManager → AuthenticationProvider → UserDetailsService → 数据库
                                                                                    ↓
                                                                            UserDetails（用户信息）
                                                                                    ↓
                                                                            密码校验（PasswordEncoder）
                                                                                    ↓
                                                                            认证成功 → SecurityContext
```

### 核心接口

| 接口 | 职责 |
|------|------|
| AuthenticationManager | 认证入口，委托给 Provider |
| AuthenticationProvider | 执行具体的认证逻辑 |
| UserDetailsService | 加载用户信息（通常从数据库查询） |
| UserDetails | 用户信息的封装（用户名、密码、权限） |
| PasswordEncoder | 密码加密和校验（推荐 BCrypt） |

### 自定义认证

```java
@Service
public class CustomUserDetailsService implements UserDetailsService {
    @Autowired private UserRepository userRepo;
    
    @Override
    public UserDetails loadUserByUsername(String username) {
        User user = userRepo.findByUsername(username)
                .orElseThrow(() -> new UsernameNotFoundException("用户不存在"));
        
        return org.springframework.security.core.userdetails.User
                .withUsername(user.getUsername())
                .password(user.getPassword())     // 数据库中存的是加密后的密码
                .roles(user.getRoles().toArray(new String[0]))
                .build();
    }
}
```

## JWT（JSON Web Token）认证实现思路

前后端分离项目不用 Session，用 JWT：

```
登录 → 验证用户名密码 → 生成 JWT → 返回给客户端
                                        ↓
后续请求 → Header: Authorization: Bearer <token>
                                        ↓
JwtAuthenticationFilter → 解析 Token → 验证签名和有效期 → 设置 SecurityContext
```

```java
// 自定义 JWT 过滤器
public class JwtAuthenticationFilter extends OncePerRequestFilter {
    
    @Override
    protected void doFilterInternal(HttpServletRequest request, 
                                     HttpServletResponse response, 
                                     FilterChain chain) throws ServletException, IOException {
        String token = extractToken(request);  // 从 Header 取 Token
        
        if (token != null && jwtProvider.validateToken(token)) {
            String username = jwtProvider.getUsername(token);
            UserDetails userDetails = userDetailsService.loadUserByUsername(username);
            
            // 设置认证信息到 SecurityContext
            var auth = new UsernamePasswordAuthenticationToken(
                    userDetails, null, userDetails.getAuthorities());
            SecurityContextHolder.getContext().setAuthentication(auth);
        }
        
        chain.doFilter(request, response);  // 继续过滤器链
    }
    
    private String extractToken(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            return header.substring(7);
        }
        return null;
    }
}
```

## OAuth2（Open Authorization 2.0）登录简述

Spring Security OAuth2 Client 支持第三方登录（GitHub、Google 等）：

```yaml
spring:
  security:
    oauth2:
      client:
        registration:
          github:
            client-id: xxx
            client-secret: xxx
```

核心流程：用户点击"GitHub 登录" → 重定向到 GitHub 授权页 → 用户授权 → GitHub 回调携带 code → Spring Security 用 code 换取 access_token → 获取用户信息 → 创建本地认证。

## OAuth2 Resource Server：JWT vs Opaque Token（高频追问）

::: tip 💡 2026 微服务标准做法
微服务的"受保护资源"端使用 **Spring Security OAuth2 Resource Server**。Token 有两种存活方式：**自包含 JWT** vs **不透明 Opaque Token**。**面试常问"为什么不全用 JWT"**——答案在下表。
:::

| 维度 | JWT（自包含 Token） | Opaque Token（不透明 Token） |
|------|-------------------|----------------------------|
| **格式** | `Header.Payload.Signature` 可解码 | 随机字符串（如 UUID） |
| **校验** | **本地公钥验签**（JWKS）| **每次回授权服务器 `/introspect`** |
| **网络开销** | 0（本地）| 每次校验需远程调用（若加缓存则引入吊销延迟窗口） |
| **撤销** | ❌ 颁发即生效，**无法主动撤销**（除非配合黑名单或版本号校验） | ✅ **实时回源**可立即吊销；若缓存 introspection 结果，缓存 TTL 内已吊销 token 仍可能被接受 |
| **载荷敏感** | 任何人都能 base64 解开看到 claims | 服务端独享 |
| **吞吐量** | **高**（无远程依赖） | 受授权服务器限流 |
| **续签** | 短 TTL + Refresh Token | 灵活 |
| **典型场景** | **大流量 / 公开 API** | **企业内网 / 金融 / 强安全** |

```java
// JWT 模式
@Bean
SecurityFilterChain jwt(HttpSecurity http) throws Exception {
    return http.oauth2ResourceServer(oauth -> oauth
        .jwt(jwt -> jwt.jwkSetUri("https://auth.example.com/.well-known/jwks.json"))
    ).build();
}

// Opaque 模式
@Bean
SecurityFilterChain opaque(HttpSecurity http) throws Exception {
    return http.oauth2ResourceServer(oauth -> oauth
        .opaqueToken(o -> o
            .introspectionUri("https://auth.example.com/oauth2/introspect")
            .introspectionClientCredentials("client-id", "secret"))
    ).build();
}
```

**金融级混合方案**：① JWT 用于**短生命周期 access token**（5-15 分钟）；② 网关层若对 introspection 结果或黑名单做缓存，需明确接受**缓存 TTL 内的吊销延迟窗口**（不能同时宣称“有缓存”又“零延迟立即失效”），对转账/改密等高敏操作应绕过缓存实时回源或通过事件主动失效缓存；③ Refresh Token 走授权服务器强一致校验。

## Method Security：@PreAuthorize 与 SpEL 表达式（Boot 3 / Security 6 推荐）

```java
@Configuration
@EnableMethodSecurity              // ★ Boot 3 推荐；@EnableGlobalMethodSecurity 已 @Deprecated
class MethodSecurityConfig {}

@Service
class OrderService {
    private final OrderRepository orderRepo;

    OrderService(OrderRepository orderRepo) {
        this.orderRepo = orderRepo;
    }

    @PreAuthorize("hasRole('ADMIN')")
    public void deleteOrder(Long id) { ... }

    // ✅ 方案 1（首选）：在查询条件中强制绑定当前用户归属，避免越权读取
    //    SELECT * FROM orders WHERE id = ? AND owner_id = ?
    @PreAuthorize("hasAuthority('ORDER_READ')")
    public Order getOwnedOrder(Long orderId, Authentication auth) {
        return orderRepo.findByIdAndOwnerId(orderId, auth.getName())
                .orElseThrow(() -> new AccessDeniedException("无权访问该订单"));
    }

    // ✅ 方案 2（读操作）：查询后通过 @PostAuthorize 校验真实返回对象的 ownerId
    @PreAuthorize("hasAuthority('ORDER_READ')")
    @PostAuthorize("returnObject.ownerId == authentication.name")
    public Order getById(Long orderId) {
        return orderRepo.findById(orderId).orElseThrow();
    }

    // ✅ 方案 3（写/删操作必须在执行前校验）：通过自定义 PermissionEvaluator / 鉴权 Bean 查真实归属
    @PreAuthorize("hasAuthority('ORDER_WRITE') and @orderAuth.isOwner(#orderId, authentication.name)")
    public void cancelOrder(Long orderId) { ... }

    @PreFilter("filterObject.amount < 10000")
    public void batchApprove(List<Order> orders) { ... }
}
```

::: warning ⚠️ 防越权（IDOR / BOLA）关键边界
切勿把调用方传入的独立参数 `#userId` 当作资源归属依据（例如 `@PreAuthorize("#userId == authentication.principal.id")` 却在方法体里按另一参数 `#orderId` 查库）：攻击者只需传入自己的 `userId` 和他人的 `orderId` 就能直接水平越权。对象级授权必须绑定**数据库中的真实归属字段**（`WHERE id = ? AND owner_id = ?`、`@PostAuthorize` 校验 `returnObject.ownerId`，或执行前通过自定义 `PermissionEvaluator` / 鉴权 Bean 校验）。注意 `@PostAuthorize` 是在方法执行完后才拦截，**不要用于带有写副作用的更新或删除方法**。
:::

| 注解 | 时机 | 用途 |
|------|------|------|
| `@PreAuthorize` | 方法**调用前** | 最常用；可访问方法参数 |
| `@PostAuthorize` | 方法**返回后** | 校验返回对象（如"只能看自己的订单"） |
| `@PreFilter` | 调用前过滤入参集合 | 移除不符合权限的元素 |
| `@PostFilter` | 返回后过滤返回集合 | 同上但作用于返回值 |

**SpEL 内建变量**：`authentication`（当前认证对象）、`principal`（用户主体）、`#参数名`（方法参数）、`returnObject`（返回值）、`filterObject`（集合元素）。

::: warning ⚠️ Method Security 三大坑
1. **基于 AOP 代理** → 同类内 `this.xxx()` **不生效**（与 `@Transactional` 同病）
2. **`@PreAuthorize` 的 SpEL 错误是运行时异常** → 单测必须覆盖每个权限分支
3. **避免在表达式里查数据库** → 性能差且难维护；改 `PermissionEvaluator` 抽出来
:::

## OAuth2 授权模式与 RFC 9700 演进 {#oauth2-四种授权模式-必背}

OAuth 2.0 最初定义了四种授权模式（`grant_type`），但随着浏览器与移动端安全威胁演进，**RFC 9700（OAuth 2.0 Security Best Current Practice，2025 年 1 月发布）与 OAuth 2.1 草案已明确禁止密码模式（ROPC）和隐式模式**。面试不仅要能分清历史四种模式，更要讲清当前生产应如何选型。

### 授权模式现状速查（按 RFC 9700）

| 模式 | `grant_type` | 当前状态与适用客户端 | 客户端认证（如 `client_secret`） | 是否需要用户参与 |
|------|--------------|---------------------|---------------------------------|----------------|
| **授权码 + PKCE（保密客户端）** | `authorization_code` | ✅ **推荐**：有安全后端的 Web 应用 / BFF | ✅ 必需（`client_secret` / mTLS / `private_key_jwt`） | ✅ |
| **授权码 + PKCE（公开客户端）** | `authorization_code` | ✅ **推荐**：纯前端 SPA、原生移动端 APP、桌面端 | ❌ 无法安全保存密钥，**强制 PKCE** | ✅ |
| **客户端凭证** | `client_credentials` | ✅ **推荐**：服务端 → 服务端（机器间调用） | ✅ 必需 | ❌ |
| **密码模式（ROPC）** | `password` | ❌ **RFC 9700 明确禁止（MUST NOT）**，第一方应用同样禁用 | 历史要求（已废弃） | ✅ |
| **隐式授权** | `implicit` | ❌ **RFC 9700 与 OAuth 2.1 明确禁止** | ❌ | ✅ |

::: warning ⚠️ 为什么第一方应用也不能再用密码模式（ROPC）？
RFC 9700 明确规定**不得使用** Resource Owner Password Credentials（`password`）模式：它要求客户端直接收集并转发用户明文密码，扩大了凭据泄露面，且无法自然兼容 MFA、Passkey、联邦登录（SSO）与风控挑战。无论第一方官方 APP 还是第三方应用，都应统一使用**授权码模式 + PKCE**（公开客户端不存 `client_secret`，保密客户端在此基础上额外做客户端认证）。
:::

### 授权码模式完整流程（最重要）

```
用户                浏览器              第三方应用（Client）         OAuth Server (如 GitHub)
                     ↓
                  点击"GitHub 登录"
                     ↓
   ←─────  302 重定向: GET /authorize?response_type=code&client_id=...&redirect_uri=...&scope=...
                     ↓
                                                                       用户登录 + 同意授权
                     ←──────────────  302 重定向到 redirect_uri?code=xxx
                                          ↓
                                    后端用 code 换 token:
                                    POST /token  body={code, client_id, client_secret, redirect_uri}
                                                                       ←── 验证 code + 颁发 token
                                          ↓
                                    返回 access_token + refresh_token
                                          ↓
                                    后端用 token 调 API: GET /api/user
                                                                       ←── 返回用户信息
                                          ↓
                                    本地创建 Session / 颁发自己的 JWT
```

::: tip 💡 为什么不直接给 token，要换两步？

> 1. **token 不能经过浏览器**（URL 历史、Referer 头会泄露）→ code 经浏览器，token 走后端 POST
> 2. **client_secret 保密**：服务端才有，浏览器不应触碰
> 3. **可撤销性**：code 一次性使用 + 短期失效（10 分钟）

:::

### PKCE：授权码模式的标准安全增强

**PKCE（Proof Key for Code Exchange）** 在 RFC 9700 与 OAuth 2.1 中是**授权码模式对抗授权码拦截与 CSRF 注入的关键机制**——不仅用于替代被禁止的隐式模式与密码模式（公开客户端强制要求），保密客户端同样推荐启用：

```
1. Client 生成随机 code_verifier (43-128 字符)
2. 计算 code_challenge = BASE64URL(SHA256(code_verifier))
3. 授权请求: /authorize?code_challenge=xxx&code_challenge_method=S256&...
4. 换 token 请求: /token?code=...&code_verifier=原始字符串
5. 服务端验证 SHA256(code_verifier) == code_challenge
```

**关键安全收益**：即使攻击者拦截到 code，**没有 code_verifier 也换不到 token**。

### 客户端凭证：服务端到服务端

```
后端服务 A 想调用后端服务 B 的 API（没有用户参与）

POST /token
  grant_type=client_credentials
  client_id=service-a
  client_secret=xxxx

→ 返回 access_token，A 用它调 B 的 API
```

适合**微服务间鉴权**、**OpenAPI 平台调用**。Spring Security 用 `ClientCredentialsOAuth2AuthorizedClientProvider`。

## JWT 常见安全隐患与防护 {#jwt-顶门-5-大坑-必背}

JWT 是身份认证场景中最容易被深挖的话题，以下 5 个高频隐患需要结合具体前提讲清边界与防御方案：

### 坑 1：算法混淆攻击（algorithm confusion）

```
攻击者把 JWT header 改为 {"alg": "none"}  → 服务端可能跳过验签
攻击者把 RS256 改为 HS256  → 用公钥当对称密钥伪造签名
```

**防御**：
- **强制指定 algorithm 白名单**（如 `setAllowedAlgorithms("RS256")`）
- 永远拒绝 `alg: none`

### 坑 2：JWT 不能主动撤销

> JWT 是**无状态自包含的**——签发后服务端无法让它在过期前失效。这与 Session 的"服务端删除即失效"形成鲜明对比。

**生产解决方案**：

| 方案 | 原理 | 代价 |
|------|------|------|
| **短期 token + Refresh Token** | access_token 15 分钟过期，refresh_token 7 天 | 增加一次刷新调用 |
| **黑名单（Redis）** | 登出/重置密码时把 jti 写入 Redis，验签后查 | 失去无状态优势 |
| **版本号** | User 表存 jwt_version，token 中带 version，不匹配则拒绝 | 改密码后所有 token 失效 |

::: warning ⚠️ 永远不要让 JWT 过期时间 > 1 小时

> 长 JWT + 无法撤销 = 灾难。**最佳实践：access_token 15 分钟 + refresh_token 滚动续期**。

:::

### 坑 3：敏感信息泄露

JWT payload 是 **Base64 编码（不是加密）** —— 任何人都能解码看到。

```
错误: JWT payload = {"userId": 123, "password": "xxx", "ssn": "..."}
            ↓ 任何拿到 token 的人都能解码看到
正确: payload 只放 userId、roles 这类可公开标识符
```

### 坑 4：客户端存储位置

| 存储位置 | 安全性 | XSS 风险 | CSRF 风险 |
|---------|-------|---------|----------|
| **localStorage** | 低 | **JS 可读 → 易被 XSS 偷** | 无 |
| **HttpOnly Cookie** | 高 | JS 读不到 | 有 → 配 SameSite |
| **内存（Vuex/Redux）** | 中 | 关闭页面就丢 | 无 |

**推荐**：access_token 内存 + refresh_token HttpOnly Secure SameSite=Strict Cookie。

### 坑 5：refresh token 自身的安全

```
refresh_token 一旦泄露 = 7 天的 access_token 工厂
```

**防护**：
- **Refresh Token Rotation**：每次刷新都换新 refresh_token，旧的失效
- **检测重放**：旧 refresh_token 再被使用 = token 被盗 → 全部撤销
- **绑定客户端指纹**（IP / User-Agent）

## 授权模型

### URL 级别授权

```java
@Configuration
@EnableWebSecurity
public class SecurityConfig {
    
    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            .authorizeHttpRequests(auth -> auth
                .requestMatchers("/api/public/**").permitAll()       // 公开接口
                .requestMatchers("/api/admin/**").hasRole("ADMIN")   // 需要 ADMIN 角色
                .requestMatchers("/api/user/**").hasAnyRole("USER", "ADMIN")
                .anyRequest().authenticated()                         // 其余需要认证
            )
            // 仅当认证凭据完全不依赖浏览器自动携带（如显式 Authorization: Bearer 头，不用 Cookie）时才可禁用 CSRF
            .csrf(csrf -> csrf.disable())
            .sessionManagement(session -> session
                .sessionCreationPolicy(SessionCreationPolicy.STATELESS))  // 无状态（JWT）
            .addFilterBefore(jwtFilter, UsernamePasswordAuthenticationFilter.class);
        
        return http.build();
    }
}
```

### 方法级别授权

```java
@EnableMethodSecurity   // 开启方法级安全
@Configuration
public class SecurityConfig { }

@Service
public class UserService {
    
    @PreAuthorize("hasRole('ADMIN')")
    public void deleteUser(Long id) { ... }
    
    // 注意：#userId 本身就是被查询资源的唯一主键，才可直接与当前主体比对
    @PreAuthorize("#userId == authentication.principal.id")
    public UserDTO getUser(Long userId) { ... }  // 只能查自己
    
    @PreAuthorize("hasAuthority('user:write')")
    public void updateUser(UserDTO dto) { ... }  // 需要特定权限
}
```

### RBAC 模型

```
用户 → 角色 → 权限
User → ADMIN → user:read, user:write, user:delete
User → USER  → user:read
```

Spring Security 中：
- `hasRole("ADMIN")` 检查角色（自动加 ROLE_ 前缀）
- `hasAuthority("user:write")` 检查具体权限

## CORS 与 CSRF

### CORS（跨域资源共享）

前后端分离下前端和后端通常不同域，需要配置 CORS：

```java
@Bean
public CorsConfigurationSource corsConfigurationSource() {
    CorsConfiguration config = new CorsConfiguration();
    config.setAllowedOrigins(List.of("http://localhost:3000"));
    config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE"));
    config.setAllowedHeaders(List.of("*"));
    config.setAllowCredentials(true);
    
    UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/**", config);
    return source;
}
```

### CSRF（跨站请求伪造）

是否可以禁用 CSRF 的决定条件不是“是否前后端分离”，而是**浏览器在跨站请求时是否会自动携带认证凭据**：

- **必须开启 CSRF 防护**：使用 Session Cookie、把 JWT / Refresh Token 放进 Cookie（例如 BFF 模式或 HttpOnly Cookie 刷新接口），或使用浏览器自动附带的 HTTP Basic / Kerberos 认证时，跨站表单或请求会自动带上 Cookie，**不能因前后端分离就关闭 CSRF**（可配合 `CookieCsrfTokenRepository`、`SameSite` 属性及 `Origin`/`Referer` 校验）。
- **可以禁用 CSRF**：认证凭据完全通过显式请求头（如 `Authorization: Bearer <token>`）传递、且所有接口都不依赖浏览器自动附带的 Cookie 完成鉴权或刷新时，才可禁用 CSRF。

```java
// 仅在“全链路显式 Bearer 头认证、不依赖 Cookie 自动鉴权”前提下禁用
http.csrf(csrf -> csrf.disable());
```

## 面试常问 & 怎么答

### Q1: Spring Security 的过滤器链执行流程？

请求经过 DelegatingFilterProxy 进入 FilterChainProxy，按顺序执行 SecurityFilterChain 中的 Filter：先恢复 SecurityContext（登录状态），然后各认证 Filter（表单/JWT/Basic）尝试认证，ExceptionTranslationFilter 捕获异常，最后 AuthorizationFilter 做授权检查。认证成功的信息存在 SecurityContext 中。

### Q2: 认证和授权的区别？

认证是验证"你是谁"（用户名密码、JWT、OAuth2），结果是确认身份；授权是验证"你能做什么"（角色、权限检查），结果是允许或拒绝操作。401 是认证失败，403 是授权失败。

### Q3: JWT 和 Session 的优缺点？

Session：服务端存储，安全（可主动失效），但不利于水平扩展（需 Redis 共享）。JWT：客户端存储，无状态天然支持分布式，但无法主动撤销（需配合黑名单），payload 不宜存敏感数据。前后端分离 + 微服务架构更适合 JWT。

### Q4: 如何实现 RBAC？

用户关联角色，角色关联权限。Spring Security 中用 hasRole() 检查角色，hasAuthority() 检查具体权限。URL 级别用 requestMatchers 配置，方法级别用 @PreAuthorize 注解。

## 看到什么就先想到这类

- 出现认证、授权、登录、权限。
- 出现 JWT、Token、OAuth2。
- 出现 SecurityFilterChain、过滤器链。
- 出现 RBAC、角色、@PreAuthorize。
- 出现 CORS、CSRF、跨域。
