---
title: HTTP 与 HTTPS
---

# HTTP 与 HTTPS

## 概念

HTTP（HyperText Transfer Protocol）是 Web 的核心应用层协议。HTTPS = HTTP + TLS，在传输层加密。面试中 HTTP 版本演进、TLS 握手、缓存机制是最高频考点。

## HTTP 版本演进

### HTTP/1.0 vs 1.1 vs 2 vs 3

| 特性 | HTTP/1.0 | HTTP/1.1 | HTTP/2 | HTTP/3 |
|------|----------|----------|--------|--------|
| 连接方式 | 每次请求新建连接 | ✅ 持久连接（Keep-Alive 默认开启） | ✅ 多路复用 | ✅ 多路复用 |
| 队头阻塞 | 有 | 有（管线化未普及） | ✅ TCP 层仍有 | ✅ 彻底解决 |
| 头部压缩 | 无 | 无 | ✅ HPACK | ✅ QPACK |
| 服务器推送 | 无 | 无 | ✅ Server Push | ✅ |
| 传输协议 | TCP | TCP | TCP | ✅ QUIC（基于 UDP） |
| 加密 | 可选 | 可选 | 事实上要求 TLS | ✅ 内建加密 |

### HTTP/1.1 的关键改进

- **持久连接（Keep-Alive）**：默认开启，一个 TCP 连接可发送多个请求，避免频繁建立/关闭连接
- **管线化（Pipelining）**：可以连续发送多个请求不等响应，但响应必须按序返回（实践中基本没用）
- **Host 头**：支持虚拟主机（同一 IP 多个域名）
- **分块传输（Chunked Transfer）**：不需要预知 Content-Length

### HTTP/2 的关键改进

- **多路复用**：同一 TCP 连接上并行交错发送多个请求/响应（二进制分帧），解决了 HTTP 层的队头阻塞
- **头部压缩（HPACK）**：用静态表 + 动态表 + 霍夫曼编码压缩 Header
- **服务器推送**：服务器主动推送资源（如 HTML 引用的 CSS/JS），减少往返
- **二进制协议**：不再是文本协议，解析更高效

**HTTP/2 仍有的问题：** TCP 层的队头阻塞 — 一个 TCP 包丢失，整个连接上的所有流都要等待重传。

### HTTP/3 的关键改进

- **QUIC 协议**：基于 UDP，每个流独立，一个流丢包不影响其他流 → 彻底解决队头阻塞
- **0-RTT 连接建立**：已知服务器时可以零往返恢复连接
- **连接迁移**：用 Connection ID 标识连接（非 IP+端口），Wi-Fi 切 4G 不断连
- **内建加密**：TLS 1.3 融入 QUIC，不可降级

#### 2026 高频追问：0-RTT 重放攻击防御

**0-RTT 最大优点也是最大隐患**：表面零延迟，但默认不抵抗**重放攻击**。

```text
攻击场景：
① 用户在公共 WiFi 上发送 "POST /transfer { amount: 1000, to: A }"
   ，这是 0-RTT 请求
② 攻击者抓包获得该加密报文
③ 几分钟后重发该报文 → 服务器看到合法 ticket，接受请求 → 转账重复执行
```

**防御要点与安全边界**：
① **关键准则是“是否可安全重放（replay-safe）”，并非 RFC 机械限定“仅限 GET”**：RFC 8446 / RFC 8470 强调应用层必须明确评估请求重放后果。即便表面上是幂等方法（如 `PUT` 覆盖写）甚至 `GET`，也未必自动安全——例如 `PUT` 延迟重放可能把更新后的值覆回旧值，而重复 `GET` 也可能造成统计污染、侧信道泄露或放大昂贵查询负载（DoS）；
② **服务端默认拒绝不可安全重放的 0-RTT 请求**：若在 Early Data 中收到写请求或敏感操作，返回 `425 Too Early` 要求客户端回退到正常 1-RTT 重试；
③ **单次使用票据 / Anti-replay 窗口**：服务端结合时间窗口、一次性票据或去重过滤器限制 0-RTT 报文被重复接受（在多节点分布式部署下需注意跨节点同步成本）。

```nginx
# nginx 配置示例
ssl_early_data on;          # 允许 0-RTT
proxy_set_header Early-Data $ssl_early_data;

# 后端看到 Early-Data: 1 且请求不可安全重放 → 返回 425 Too Early
```

#### 连接迁移深入

**为什么 TCP 做不到连接迁移**：TCP 连接的身份 = `<src IP, src port, dst IP, dst port>` 四元组。手机从 Wi-Fi 切 4G/5G 后 src IP 变了 → 连接必然中断重连。

**QUIC 怎么做到**：用可变长度的 **Connection ID（0–20 字节）** 标识连接，网络切换时配合 `PATH_CHALLENGE`/`PATH_RESPONSE` 路径验证，且客户端通常会**轮换到预先协商的新 CID**以防中间网络追踪，从而实现不断连迁移。

**实战价值**：在移动 App、车载与弱网频繁切网场景下，能显著减少重建连接的抖动与中断（详见 [HTTP/3 与 QUIC 深度](./http3-quic)）。

## HTTPS 与 TLS 握手

### HTTPS = HTTP + TLS

```
HTTP:   应用层数据 → TCP → IP → 网络
HTTPS:  应用层数据 → TLS 加密 → TCP → IP → 网络
```

### TLS 1.2 握手流程（旧式 RSA 密钥交换示意）

> 下图展示的是传统 **TLS 1.2 RSA 密钥交换**流程（便于理解非对称与对称配合）；现代生产中的 TLS 1.2 普遍改用 **ECDHE** 密钥交换以获得前向安全性（PFS），而 **TLS 1.3 已彻底移除静态 RSA 密钥交换**。

```
客户端                                    服务端
  |--- ClientHello (支持的加密套件、随机数A) --->|
  |<-- ServerHello (选定加密套件、随机数B) ------|
  |<-- 证书 (服务端公钥) ----------------------|
  |<-- ServerHelloDone ----------------------|
  |--- 客户端验证证书 ------------------------->|
  |--- ClientKeyExchange (用公钥加密预主密钥) -->|
  |--- ChangeCipherSpec ---------------------->|
  |--- Finished (加密验证) -------------------->|
  |<-- ChangeCipherSpec ----------------------|
  |<-- Finished (加密验证) --------------------|
  |========= 对称加密通信 =====================|
```

**耗时：** 2-RTT（两次往返）

### TLS 1.3 握手优化

- 减少到 **1-RTT**：客户端在 `ClientHello` 中直接带上 `KeyShare`（ECDHE 临时公钥），服务端回复 `ServerHello`（含服务端 `KeyShare`）+ 加密后的证书与签名认证 + `Finished`
- **密钥交换与身份认证解耦**：通过 **ECDHE** 协商出共享密钥，再由 **HKDF** 派生握手密钥与应用会话密钥；服务器证书公钥仅用于验证数字签名（身份认证），具备**前向安全性（PFS）**
- 支持 **0-RTT**（PSK 恢复连接时，需评估重放风险）
- 移除不安全的加密算法（静态 RSA 密钥交换、CBC 模式、SHA-1、RC4 等）

### 对称加密 vs 非对称加密

| 对比项 | 对称加密 | 非对称加密 |
|--------|----------|------------|
| 密钥 | 同一个密钥加密和解密 | 公钥加密/验签、私钥解密/签名 |
| 速度 | ✅ 极快（支持 AES-NI 硬件加速） | 慢得多（计算开销相差数个数量级） |
| 用途 | 业务数据加密（AES-GCM、ChaCha20-Poly1305） | 密钥协商、数字签名认证（ECDHE、RSA、ECDSA） |

**HTTPS 实际做法：** 握手阶段用非对称密码完成身份认证与密钥协商（现代 TLS 为 ECDHE + 证书签名 + HKDF），随后用派生出的对称密钥加密通信数据（兼顾安全与性能）。

### 证书与 CA

- **CA（Certificate Authority）**：证书颁发机构，验证网站身份
- **证书内容**：域名、公钥、有效期、CA 签名
- **验证流程**：浏览器用 CA 的公钥验证证书签名 → 确认服务器身份 → 防止中间人攻击

**证书链：** 根 CA → 中间 CA → 服务器证书。浏览器内置根 CA 公钥。

### TLS 1.3 / 0-RTT 的安全权衡

**0-RTT（Zero Round-Trip Time）** 是 TLS 1.3 最激进的优化——**复用上次会话**时第一个包就能携带应用数据。但它**不具备针对该次请求的重放保护，且 Early Data 本身缺乏完整的前向安全性**。

```
普通 TLS 1.3:    1-RTT 握手 → 应用数据
0-RTT 复用:       Client Hello (含 0-RTT 数据) → Server 直接处理
                  ↑ 用上次会话的 PSK (Pre-Shared Key) 加密
```

::: warning ⚠️ 0-RTT 重放攻击风险

> 0-RTT 数据**没有服务端新鲜随机挑战**——同一个加密报文**可以被中间人截获并反复重放**。
>
> **安全边界**：核心判断标准是**应用语义是否可安全重放**，而不是简单按“只要是 GET 或幂等方法就放行”。即使幂等操作（如覆盖写）被延迟重放，也可能覆盖后续更新；只读接口被重放也可能带来统计偏差或放大计算开销。服务端应对不适合 0-RTT 的接口返回 `425 Too Early` 并按需结合去重/时间窗机制。

:::

## 同源策略与 CORS

**CORS（跨源资源共享）** 是浏览器端 Web 安全的核心机制，**2025-2026 年前后端面试 100% 问到**。能完整讲出"预检请求 + 五大响应头 + 凭证模式"立刻显出深度。

### 同源策略（Same-Origin Policy）

两个 URL 的 **协议、域名、端口** 三者完全相同才叫"同源"。浏览器**强制隔离不同源**的资源访问，防止恶意网站读取用户在其他网站的数据。

```
当前页面: https://example.com:443/index.html

✅ 同源: https://example.com/api/users
❌ 不同源 (协议): http://example.com
❌ 不同源 (域名): https://api.example.com
❌ 不同源 (端口): https://example.com:8080
```

### CORS：跨源访问的标准方案

**CORS（Cross-Origin Resource Sharing，跨源资源共享）** 用一组 HTTP Header 让服务器**主动声明**"我允许哪些源跨域访问我"。浏览器根据这些 Header 决定是否放行响应给 JS。

#### 简单请求 vs 预检请求

```
简单请求（同时满足）:
  ① 方法是 GET / HEAD / POST
  ② Content-Type 是 application/x-www-form-urlencoded / multipart/form-data / text/plain
  ③ 没有自定义 Header
  → 浏览器直接发，服务器响应带 Access-Control-* 即可

预检请求（CORS Preflight）:
  浏览器先发 OPTIONS 请求询问服务器:
    OPTIONS /api/users
    Origin: https://app.example.com
    Access-Control-Request-Method: PUT          ← 我想用 PUT
    Access-Control-Request-Headers: Content-Type, Authorization  ← 我要带这些头
  服务器返回:
    Access-Control-Allow-Origin: https://app.example.com
    Access-Control-Allow-Methods: GET, POST, PUT, DELETE
    Access-Control-Allow-Headers: Content-Type, Authorization
    Access-Control-Max-Age: 86400               ← 缓存预检结果 24h
  → 预检通过后，浏览器才发真实请求
```

::: tip 💡 触发预检的常见 case（与常见误区）

- 用了非简单方法：PUT / DELETE / PATCH
- Content-Type 是 `application/json`（**最常见**）
- 带了自定义 Header（如 `Authorization`、`X-Custom-Token`）
- **注意误区**：仅设置 `credentials: 'include'` **并不会必然触发预检请求**！只要方法、Content-Type 与请求头都满足简单请求条件，浏览器仍会直接发出带凭证的跨域请求，随后再在响应阶段严格检查 `Access-Control-Allow-Credentials: true` 且 `Access-Control-Allow-Origin` 不能为 `*`（若要防跨站请求伪造，必须依赖 SameSite Cookie、CSRF Token 等服务端校验）。

:::

### 五大 CORS 响应头

| Header | 作用 | 注意 |
|--------|------|------|
| **Access-Control-Allow-Origin** | 允许的源（具体域名或 `*`）| 带凭证时**不能用 `*`**，必须指定具体 origin |
| **Access-Control-Allow-Methods** | 允许的方法 | 仅预检响应中需要 |
| **Access-Control-Allow-Headers** | 允许的请求头 | 仅预检响应中需要 |
| **Access-Control-Allow-Credentials** | 是否允许携带 Cookie | 取值只能是 `true`，配合 `withCredentials` |
| **Access-Control-Max-Age** | 预检结果缓存时长（秒） | **必加**，减少不必要的预检 |
| **Access-Control-Expose-Headers** | 允许 JS 读取的响应头 | 默认 JS 只能读 6 个标准 Header |

### 凭证模式（Credentials）的严格规则

```javascript
// 前端
fetch('https://api.example.com/users', {
    credentials: 'include'    // 带上 Cookie
});

// 服务端必须满足全部:
// ① Access-Control-Allow-Origin: 必须是具体 origin（不能是 *）
// ② Access-Control-Allow-Credentials: true
// ③ Set-Cookie: ...; SameSite=None; Secure   ← Cookie 也必须配合
```

::: warning ⚠️ CORS 不是访问控制

> CORS **不是**在保护服务器——服务器仍然会处理请求并返回响应；CORS 只是浏览器决定要不要把响应交给 JS。**真正的鉴权必须在服务端做**（JWT / Session 验证）。

`curl` / Postman 这类非浏览器客户端**完全不受 CORS 约束**——CORS 只是浏览器的客户端机制。

:::

### Spring Boot 配置示例

```java
@Configuration
public class CorsConfig implements WebMvcConfigurer {
    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
            .allowedOrigins("https://app.example.com")    // 具体域名
            .allowedMethods("GET", "POST", "PUT", "DELETE")
            .allowedHeaders("*")
            .allowCredentials(true)
            .maxAge(86400);                                // 缓存预检 24h
    }
}
```

## HTTP 缓存机制

### 强缓存 vs 协商缓存

| 类型 | 机制 | 是否请求服务器 | Header |
|------|------|--------------|--------|
| 强缓存 | 直接使用本地缓存 | ❌ 不请求 | Cache-Control、Expires |
| 协商缓存 | 问服务器是否有更新 | ✅ 请求（可能返回 304） | ETag/If-None-Match、Last-Modified/If-Modified-Since |

### 强缓存

```http
# 服务器响应
Cache-Control: max-age=3600    # 3600 秒内直接用缓存
Cache-Control: no-cache         # 每次都要协商（不是不缓存！）
Cache-Control: no-store         # 真正不缓存
```

`Cache-Control`（HTTP/1.1）优先于 `Expires`（HTTP/1.0）。

### 协商缓存

```
首次请求 → 服务器返回 ETag: "abc123" + Last-Modified: Mon, 01 Jan 2024
               ↓
再次请求 → 客户端携带 If-None-Match: "abc123" + If-Modified-Since: ...
               ↓
服务器对比 → 没变化 → 返回 304 Not Modified（无响应体，节省带宽）
           → 有变化 → 返回 200 + 新内容 + 新 ETag
```

**ETag vs Last-Modified：**
- Last-Modified 精度到秒，ETag 基于内容哈希更精确
- 文件被修改但内容没变时，Last-Modified 变了但 ETag 不变
- 优先使用 ETag

## HTTP 状态码：7 大类深度解析

**面试常问"301 和 302 区别"** ——但能讲清 **5 个跳转状态码完整对比**（301 / 302 / 303 / 307 / 308）和**3 个"看似正常"的危险码**（202 / 204 / 206），立刻显出深度。

### 状态码全景

| 类别 | 含义 | 典型 |
|------|------|------|
| **1xx 信息** | 请求已收到，继续处理 | 100 Continue / 101 Switching Protocols（WebSocket）|
| **2xx 成功** | 请求成功 | 200 OK / 201 Created / 204 No Content / 206 Partial Content |
| **3xx 重定向** | 需进一步操作 | 301 / 302 / 304 / 307 / 308 |
| **4xx 客户端错误** | 请求语法错误或权限问题 | 400 / 401 / 403 / 404 / 409 / 422 / 429 |
| **5xx 服务端错误** | 服务端处理失败 | 500 / 502 / 503 / 504 |

### 5 个跳转状态码深度对比（必背）

**重定向题最大坑**：**307/308 是 308 → 这两个 RFC 7231 的新码很多人不知道**。

| 状态码 | 永久/临时 | 方法是否变 | 缓存 | 适用 |
|--------|---------|----------|------|------|
| **301 Moved Permanently** | **永久** | **可能变**（浏览器历史行为：POST 转 GET）| ✅ 强缓存 | 域名永久迁移、SEO |
| **302 Found** | **临时** | **可能变**（同 301）| ❌ | 老的临时跳转，**有歧义** |
| **303 See Other** | 临时 | **强制变 GET** | ❌ | POST 后跳转到结果页（PRG 模式）|
| **307 Temporary Redirect** | **临时** | **方法不变**（POST 仍是 POST）| ❌ | 临时跳转且要保留 method |
| **308 Permanent Redirect** | **永久** | **方法不变** | ✅ 强缓存 | **现代永久跳转**（替代 301）|

::: tip 💡 简单记忆法

> **301 vs 308**：都是永久；301 老规范允许浏览器把 POST 转 GET（破坏幂等），**308 严格保持原方法**。
>
> **302 vs 307**：都是临时；302 老规范允许变 GET，**307 严格保持原方法**。
>
> **新代码用 307/308**——语义明确、无歧义、所有现代浏览器支持。

:::

### 经典坑：301 永久缓存的灾难

```
错误场景:
  公司 example.com → 误配 301 → http://backup.example.com
  浏览器永久缓存这个跳转
  几天后撤回配置 → 用户的浏览器仍然跳转到 backup → 业务中断
  唯一解法: 让所有用户清浏览器缓存（不可能）

正确做法:
  确定永久迁移再用 301/308
  不确定时用 302/307（不缓存）
```

### 容易混淆的 2xx

| 状态码 | 含义 | 真实场景 |
|--------|------|--------|
| **200 OK** | 请求成功，有响应体 | 通用 |
| **201 Created** | 创建成功 | POST /users 返回新用户 |
| **202 Accepted** | **请求已接收但未处理** | 异步任务 |
| **204 No Content** | 成功但**无响应体** | DELETE 操作、健康检查 |
| **206 Partial Content** | **部分内容** | **断点续传 / 视频流**（Range 请求）|

::: warning ⚠️ 204 vs 200 with empty body

> ① **204** 表示"没东西可返回"——**浏览器不会刷新页面**；
> ② **200 + 空 body** 表示"我成功了但返回是空的"——**浏览器会更新页面为空白**。
>
> RESTful DELETE 返回 **204** 而非 200，是规范的做法。

:::

### 容易混淆的 4xx

| 状态码 | 真实含义 | 典型场景 |
|--------|--------|---------|
| **400 Bad Request** | 请求格式/参数错误 | JSON 解析失败、必填参数缺失 |
| **401 Unauthorized** | **未认证**（没登录）| 没带 token / token 过期 |
| **403 Forbidden** | **已认证但无权限** | 用户登录了但访问了管理员页面 |
| **404 Not Found** | 资源不存在 | URL 路径不对 |
| **409 Conflict** | 资源冲突 | 注册时用户名已存在 / 并发更新冲突 |
| **422 Unprocessable Entity** | 语义错误（不是语法）| JSON 解析成功但业务校验失败（如日期非法）|
| **429 Too Many Requests** | **触发限流** | API 限流时返回 |

::: tip 💡 401 vs 403 一句话

> **"401 = 你是谁我不知道；403 = 我知道你是谁但不让你进"** —— 这是面试官最爱让候选人区分的两个状态码。

:::

### 容易混淆的 5xx

| 状态码 | 含义 | 排查方向 |
|--------|------|--------|
| **500 Internal Server Error** | 服务端代码异常 | 看应用日志 |
| **502 Bad Gateway** | **网关/代理收到上游错误响应** | **后端服务挂了 / 网络不通**（Nginx 看到上游 502）|
| **503 Service Unavailable** | **服务暂时不可用** | 限流、维护中、过载保护 |
| **504 Gateway Timeout** | **网关等不到上游响应** | 后端超时（看 Nginx upstream timeout）|

::: warning ⚠️ 502 vs 504 排查方向完全不同

> **502 = 上游服务挂了或拒绝连接**（看后端服务是否启动、健康）；
> **504 = 上游服务在处理但太慢**（看后端慢查询、大锁、GC 卡顿）。
>
> 把这两个错搞混会让排查方向完全跑偏。

:::

## HTTP 常见 Header

| Header | 类型 | 说明 |
|--------|------|------|
| Content-Type | 通用 | MIME 类型（application/json、text/html） |
| Content-Length | 通用 | 响应体长度 |
| Cache-Control | 通用 | 缓存策略 |
| Authorization | 请求 | 认证凭证（Bearer Token） |
| Cookie / Set-Cookie | 请求/响应 | Cookie 传递 |
| Accept | 请求 | 客户端接受的内容类型 |
| Accept-Encoding | 请求 | 支持的压缩方式（gzip、br） |
| Connection | 通用 | keep-alive / close |
| X-Forwarded-For | 请求 | 经过代理时的真实 IP |
| Access-Control-Allow-Origin | 响应 | CORS 允许的源 |

## Keep-Alive 与连接管理

```http
# HTTP/1.1 默认开启
Connection: keep-alive
Keep-Alive: timeout=5, max=100   # 空闲 5 秒关闭，最多复用 100 次
```

**为什么重要：** TCP 三次握手 + TLS 握手耗时显著。Keep-Alive 复用连接，避免重复握手。

**HTTP/2 不需要 Keep-Alive** — 多路复用本身就是一个连接处理所有请求。

## gRPC：基于 HTTP/2 的高性能 RPC

gRPC 是 Google 2015 年开源、基于 **HTTP/2 + Protobuf** 的 RPC 框架，已成为云原生时代**微服务间通信的事实标准**（K8s、Istio、etcd 全部基于 gRPC）。2025-2026 年面试中"为什么用 gRPC 而不是 REST"是必问题。

### gRPC vs REST 核心区别

| 维度 | REST / JSON over HTTP/1.1 | gRPC |
|------|--------------------------|------|
| **传输协议** | HTTP/1.1 | **HTTP/2**（多路复用）|
| **序列化** | JSON（文本）| **Protobuf**（二进制，体积通常更紧凑）|
| **接口定义** | OpenAPI / 文档 | **`.proto` 文件**，强类型 |
| **代码生成** | 部分（Swagger Codegen）| **全语言全栈自动生成** |
| **流式** | 不支持（要 SSE/WebSocket 兜底）| **原生支持双向流** |
| **浏览器直连** | ✅ 原生 | ❌（需 gRPC-Web 代理）|
| **可读性** | 高（curl 即可调试）| 低（需 grpcurl / BloomRPC）|
| **典型延迟** | 5-50ms | **1-10ms** |
| **典型场景** | 浏览器 API、第三方开放 | **内部微服务、移动端、强类型场景** |

### 四种 RPC 模式

gRPC 把 HTTP/2 的流能力发挥到极致，提供 4 种调用模式：

```protobuf
service ChatService {
  // 1. Unary：传统请求-响应（像 REST）
  rpc SendMessage(MessageRequest) returns (MessageResponse);

  // 2. Server Streaming：服务端流（订阅推送）
  rpc Subscribe(SubscribeRequest) returns (stream Message);

  // 3. Client Streaming：客户端流（批量上传）
  rpc UploadLogs(stream LogEntry) returns (UploadResult);

  // 4. Bidirectional Streaming：双向流（聊天 / 协作编辑）
  rpc Chat(stream Message) returns (stream Message);
}
```

| 模式 | 经典场景 |
|------|---------|
| **Unary** | 用户查询、订单创建（替代 REST）|
| **Server Streaming** | 实时报价订阅、AI Token 流式输出 |
| **Client Streaming** | 大文件分片上传、批量指标上报 |
| **Bidirectional** | 实时聊天、协作编辑、Computer Use Agent 控制 |

### 为什么 gRPC 快？三个底层原因

#### ① HTTP/2 多路复用

```
HTTP/1.1：每个连接一次处理一个请求 → 100 并发要 100 连接
HTTP/2：  一个连接多个并行流       → 100 并发只要 1 个连接
```

避免了反复 TCP/TLS 握手，显著降低高并发下的连接建立开销。

#### ② Protobuf 二进制序列化

```
JSON:     {"userId": 1234567890, "name": "alice"}  → ~40 字节
Protobuf: <binary>                                 → ~12 字节（更紧凑）
```

- 字段用 **tag number** 编码而非字符串键名
- 变长整数（varint）压缩小数字
- 基于预编译 schema 编解码，解析开销通常显著低于文本 JSON

#### ③ HTTP/2 头部压缩（HPACK）

请求头静态字典 + 动态字典 + 霍夫曼编码，重复请求的头部开销趋近于 0。

### 服务发现与负载均衡（gRPC 特有）

gRPC 默认是**长连接**，传统 4 层 LB（如 Nginx、ELB）会**只把所有流量打到一个后端**——这是面试高频陷阱。

| 方案 | 原理 | 适用 |
|------|------|------|
| **客户端 LB**（gRPC 原生）| 客户端订阅 service registry，自己挑后端 | 微服务内部 |
| **Proxy LB**（gRPC-aware）| Envoy / Istio 在 7 层解析 HTTP/2 流 | Service Mesh 场景 |
| **Headless Service**（K8s）| DNS 返回所有 Pod IP，客户端自选 | K8s 部署 |
| **xDS API**（gRPC + Envoy）| 控制面下发路由配置 | 大规模生产 |

::: warning ⚠️ 别用 4 层 LB 直接挂 gRPC

把 gRPC 服务放在 ELB / Nginx stream 模块后面 = 长连接 + 不均衡 = **单实例打爆**。必须用 Envoy / Istio / Spring Cloud LB 这类**理解 HTTP/2 的 7 层负载均衡**。

:::

### gRPC 的局限与权衡

| 局限 | 影响 | 缓解 |
|------|------|------|
| **浏览器不能直连** | 前端调不到 | gRPC-Web + Envoy 转换；或前端用 GraphQL/REST，后端微服务间用 gRPC |
| **调试不友好** | curl 调不通 | 用 grpcurl / Postman gRPC 模式 |
| **跨语言团队学习曲线** | 需要全员懂 .proto | 配合 buf.build 做 schema 治理 |
| **不利于公开 API** | 第三方接入门槛高 | 公开 API 用 REST，内部用 gRPC |

### 一句话面试总结

> **"gRPC = HTTP/2（多路复用 + 头部压缩）+ Protobuf（二进制紧凑）+ IDL（强类型代码生成）+ 双向流。它是内部微服务、移动端、AI 流式场景的最佳选择；浏览器开放 API 仍然用 REST。生产中最大的坑是用 4 层 LB 导致负载不均，必须用 Envoy 这类 7 层 gRPC-aware 代理。"**

---

## 面试常问 & 怎么答

### Q1: HTTP/1.1 和 HTTP/2 的区别？

HTTP/2 三大改进：1) 多路复用（一个 TCP 连接并行处理多个请求，解决 HTTP 层队头阻塞）；2) 头部压缩（HPACK）；3) 服务器推送。但 TCP 层的队头阻塞没解决，HTTP/3 用 QUIC（基于 UDP）彻底解决。

### Q2: HTTPS 的加密过程？

HTTPS 握手阶段完成身份认证与密钥协商，传输阶段使用对称加密保护数据，但**必须区分旧式 RSA 密钥交换与现代 TLS 1.3**：

- **旧式 TLS 1.2 RSA 密钥交换（已废弃，无前向安全性）**：服务端下发证书（公钥）→ 客户端验签后生成随机预主密钥（Pre-Master Secret），用服务器公钥加密发给服务端 → 双方结合双方随机数派生对称密钥（需 **2-RTT**）。一旦服务端私钥日后泄露，历史抓包流量可被全部解密。
- **现代 TLS 1.3（及 TLS 1.2 + ECDHE，推荐）**：客户端与服务端在 `ClientHello` / `ServerHello` 中交换临时 **ECDHE 公钥（`KeyShare`）**，各自计算出共享密钥并通过 **HKDF** 派生对称会话密钥；服务器证书公钥仅用于验证服务端对握手摘要的**数字签名**（身份认证），不再用于加密预主密钥。TLS 1.3 只需 **1-RTT**（复用连接可支持 0-RTT）且天然提供**前向安全性（PFS）**。

### Q3: HTTP 缓存机制？

两种：强缓存（Cache-Control: max-age，不请求服务器直接用本地缓存）和协商缓存（ETag/Last-Modified，请求服务器确认是否有更新，没变返回 304）。强缓存优先，强缓存过期后走协商缓存。

### Q4: GET 和 POST 的区别？

语义上：GET 获取资源（幂等、安全），POST 提交数据（非幂等）。技术上：GET 参数在 URL（有长度限制），POST 参数在请求体；GET 可缓存可收藏，POST 不行；GET 只支持 URL 编码，POST 支持多种编码。本质区别是语义而非技术限制。

### Q5: 什么是队头阻塞？HTTP 各版本怎么解决？

队头阻塞（Head-of-Line Blocking）是指前面的请求/包阻塞了后面的。HTTP/1.1 的请求必须排队；HTTP/2 用多路复用解决了 HTTP 层的队头阻塞，但 TCP 丢包仍会阻塞所有流；HTTP/3 用 QUIC（基于 UDP），每个流独立，彻底解决。

## 深度图解

### TLS 1.2 握手详细时序

```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as 服务器

    rect rgb(219, 234, 254)
        Note over C,S: 第一个 RTT（明文协商）
        C->>S: ① ClientHello（TLS版本 + 随机数C + 支持的密码套件列表）
        S->>C: ② ServerHello（选定密码套件 + 随机数S）
        S->>C: ③ Certificate（服务器证书）
        S->>C: ④ ServerHelloDone
    end

    rect rgb(220, 252, 231)
        Note over C,S: 第二个 RTT（密钥交换）
        C->>C: 验证证书链（CA签名→根证书）
        C->>S: ⑤ ClientKeyExchange（Pre-Master Secret，用服务器公钥加密）
        C->>S: ⑥ ChangeCipherSpec（后续使用对称加密）
        C->>S: ⑦ Finished（加密，含握手摘要 MAC）
        S->>C: ⑧ ChangeCipherSpec
        S->>C: ⑨ Finished（加密，含握手摘要 MAC）
    end

    Note over C,S: 握手完成（共 2-RTT），双方使用协商的对称密钥加密通信

    C->>S: ⑩ HTTP 请求（加密）
    S->>C: ⑪ HTTP 响应（加密）
```

> **TLS 1.3 优化为 1-RTT：** 将 KeyExchange（ECDHE）移至第一个 RTT，省去第二次往返，显著降低握手延迟。

---

### 证书链验证流程

```mermaid
graph TD
    Root["🏛️ 根证书 Root CA\n（浏览器/OS 预置，自签名）"]
    Inter["📜 中间证书 Intermediate CA\n（由 Root CA 签发）"]
    EndEntity["🔖 服务器证书 End Entity\n（由中间 CA 签发，包含域名）"]

    Root -->|"签发并签名"| Inter
    Inter -->|"签发并签名"| EndEntity

    V1["① 浏览器收到服务器证书"]
    V2["② 找签发者（中间 CA）\n用中间 CA 公钥验证签名"]
    V3["③ 找中间 CA 的签发者（根 CA）\n用根 CA 公钥验证签名"]
    V4["④ 根 CA 在本地信任库中？\n→ 验证通过 ✅"]

    V1 --> V2 --> V3 --> V4

    style Root fill:#fef08a,stroke:#ca8a04
    style Inter fill:#d1fae5,stroke:#16a34a
    style EndEntity fill:#dbeafe,stroke:#2563eb
```

**证书包含的关键字段：** 域名（Subject）、公钥、有效期、签发者（Issuer）、签名算法、CA 数字签名。

---

### HTTP 缓存决策树

```mermaid
flowchart TD
    A["浏览器发起请求"] --> B{"本地有缓存副本?"}
    B -->|无| Z["直接请求服务器，返回 200"]
    B -->|有| C{"强缓存是否有效?"}

    C -->|"Cache-Control: max-age 未过期\n或 Expires 未过期"| D["✅ 强缓存命中\n直接使用缓存，状态码 200（from cache）"]
    C -->|已过期| E{"有协商缓存标识?"}

    E -->|"有 ETag"| F["发送 If-None-Match: ETag值"]
    E -->|"有 Last-Modified"| G["发送 If-Modified-Since: 时间"]
    E -->|都没有| Z

    F --> H{"服务器比对资源是否变化"}
    G --> H

    H -->|"未变化"| I["✅ 协商缓存命中\n304 Not Modified，浏览器用缓存"]
    H -->|"已变化"| J["❌ 返回新资源\n200 + 新缓存响应头"]

    style D fill:#dcfce7,stroke:#16a34a
    style I fill:#dcfce7,stroke:#16a34a
    style J fill:#fee2e2,stroke:#dc2626
```

| 缓存头 | 类型 | 优先级 | 说明 |
|--------|------|--------|------|
| `Cache-Control: max-age=N` | 强缓存 | 最高 | HTTP/1.1，相对时间（秒），推荐 |
| `Expires: <日期>` | 强缓存 | 次之 | HTTP/1.0，绝对时间，受客户端时钟影响 |
| `ETag: "hash"` | 协商缓存 | 高 | 基于内容哈希，精确，有计算开销 |
| `Last-Modified: <日期>` | 协商缓存 | 低 | 基于修改时间，精度只到秒级 |

---

### HTTP/1.1 vs 2 vs 3 队头阻塞对比

```mermaid
graph TD
    subgraph HTTP11["HTTP/1.1 — 请求级别队头阻塞"]
        R1["请求1 → 等待响应1 → 请求2 → 等待响应2\n（管线化未普及，实际串行）"]
    end

    subgraph HTTP2["HTTP/2 — HTTP 层无阻塞，TCP 层仍有"]
        R2["帧1(流A) 帧2(流B) 帧3(流A)…\n多路复用，但一个 TCP 包丢失\n→ 整条连接上的所有流都被阻塞"]
    end

    subgraph HTTP3["HTTP/3 — 彻底解决队头阻塞"]
        R3["基于 QUIC（UDP）\n每个流独立处理丢包重传\n流A丢包不影响流B"]
    end
```

**根本原因：** TCP 保证字节有序到达，一个包丢失会阻塞该连接所有后续数据。HTTP/3 改用 QUIC，在 UDP 上实现可靠传输，但每个流的可靠性是独立的。

---

## 看到什么就先想到这类

- 出现 HTTP 版本对比、HTTP/2、HTTP/3。
- 出现 HTTPS、TLS 握手、证书。
- 出现缓存、Cache-Control、ETag、304。
- 出现 Keep-Alive、队头阻塞。
- 出现 GET vs POST。
