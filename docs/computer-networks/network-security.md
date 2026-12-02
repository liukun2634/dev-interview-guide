---
title: 网络安全
---

# 网络安全

## 概念

网络安全是面试高频话题，主要考查常见攻击方式及其防御。核心知识点：XSS、CSRF、中间人攻击、SQL 注入、TLS/SSL。

## XSS（跨站脚本攻击）

### 原理

攻击者向网页注入恶意脚本（JavaScript），当其他用户访问该页面时脚本执行，可以窃取 Cookie、劫持会话、篡改页面。

### 三种类型

| 类型 | 方式 | 存储位置 | 示例 |
|------|------|----------|------|
| 反射型 | URL 参数中注入脚本 | 不存储 | `search?q=<script>alert(1)</script>` |
| 存储型 | 提交恶意内容存入数据库 | 数据库 | 评论中嵌入 `<script>` |
| DOM 型 | 客户端 JS 直接操作 DOM | 不经过服务器 | `document.innerHTML = location.hash` |

**危害程度：** 存储型 > 反射型 > DOM 型

### 防御

| 方法 | 说明 |
|------|------|
| 输出编码 | 将 `<` `>` `"` `'` 转义为 HTML 实体 |
| CSP（Content Security Policy） | 限制页面可加载的脚本来源 |
| HttpOnly Cookie | Cookie 加 HttpOnly 标志，JS 无法读取 |
| 输入校验 | 服务端对用户输入做白名单过滤 |

```http
# CSP 示例
Content-Security-Policy: default-src 'self'; script-src 'self' https://cdn.example.com
```

## CSRF（跨站请求伪造）

### 原理

攻击者构造恶意请求，利用用户已登录的身份（Cookie 自动携带）执行未授权操作。

```
1. 用户登录 bank.com（浏览器存了 Cookie）
2. 用户访问恶意页面 evil.com
3. evil.com 构造请求：<img src="https://bank.com/transfer?to=attacker&amount=10000">
4. 浏览器自动携带 bank.com 的 Cookie → 转账成功！
```

### 防御

| 方法 | 说明 |
|------|------|
| CSRF Token | 表单中嵌入随机 Token，服务端验证 |
| SameSite Cookie | `Set-Cookie: SameSite=Strict` 阻止跨站携带 Cookie |
| Referer/Origin 检查 | 验证请求来源 |
| 双重 Cookie | Cookie + 请求参数中同时携带 Token |

**SameSite 属性：**
- `Strict`：完全禁止跨站携带 Cookie（最安全，但从外部链接进入也不携带）
- `Lax`：允许 GET 导航请求携带（默认值，兼顾安全和可用性）
- `None`：允许跨站携带（需配合 Secure，即 HTTPS）

### XSS vs CSRF

| 对比项 | XSS | CSRF |
|--------|-----|------|
| 攻击方式 | 注入脚本到目标网站 | 利用用户身份发送请求 |
| 信任对象 | 用户信任网站（网站被注入恶意代码） | 网站信任用户（用户的请求被伪造） |
| 需要 | 目标网站有注入漏洞 | 用户已登录目标网站 |
| 防御核心 | 输出编码 + CSP | CSRF Token + SameSite |

## SQL 注入

### 原理

攻击者通过输入恶意 SQL 片段，篡改查询逻辑：

```sql
-- 正常查询
SELECT * FROM users WHERE username = 'alice' AND password = '123456'

-- 注入攻击（密码输入: ' OR 1=1 --)
SELECT * FROM users WHERE username = 'alice' AND password = '' OR 1=1 --'
-- OR 1=1 永真，-- 注释掉后面的内容，绕过密码验证
```

### 防御

| 方法 | 说明 |
|------|------|
| 参数化查询 | ✅ 最有效。用 `?` 占位符，数据库区分代码和数据 |
| ORM 框架 | JPA/MyBatis 的 `#{}` 自动参数化 |
| 输入校验 | 对用户输入做白名单或格式校验 |
| 最小权限 | 数据库账号只给必要权限 |

```java
// ✅ 参数化查询（安全）
PreparedStatement stmt = conn.prepareStatement("SELECT * FROM users WHERE id = ?");
stmt.setInt(1, userId);

// ❌ 字符串拼接（危险）
String sql = "SELECT * FROM users WHERE id = " + userId;
```

## 中间人攻击（MITM）

### 原理

攻击者在客户端和服务端之间拦截和篡改通信：

```
客户端 ←→ 攻击者 ←→ 服务端
```

攻击者可以窃听明文通信、篡改数据、伪造身份。

### 防御

| 方法 | 说明 |
|------|------|
| HTTPS | 加密传输，攻击者无法解密 |
| 证书验证 | 浏览器验证服务端证书，防止伪造 |
| HSTS | 强制 HTTPS，防止降级攻击 |
| 证书钉扎（Certificate Pinning） | APP 内置服务端证书指纹，防止 CA 被攻破 |

```http
# HSTS — 告诉浏览器未来只用 HTTPS 访问
Strict-Transport-Security: max-age=31536000; includeSubDomains
```

## SSRF（服务端请求伪造）

**SSRF（Server-Side Request Forgery）** 是 OWASP 2021 Top 10 **新晋第一**——AI / 云原生时代漏洞最普遍的攻击。

### 攻击原理

```
应用提供"URL 预览 / 图片代理 / Webhook"等功能:

  用户输入 url=http://example.com/image.png
  服务端: fetch(url) → 返回内容给用户
                ↓ 攻击者改成:
  url=http://169.254.169.254/latest/meta-data/iam/security-credentials/
      ↑ AWS 元数据服务，拿到云服务器临时凭证 → 控制整个云账号

  url=http://127.0.0.1:6379/  → 攻击内网 Redis（未授权）
  url=http://10.0.0.5:8500/    → Consul 配置中心
  url=file:///etc/passwd        → 读本地文件
  url=gopher://...              → Redis/MySQL 协议攻击
```

### 防御清单（5 层防线）

| 防线 | 做法 |
|------|------|
| **协议与端口白名单** | 只允许 `http`/`https`（并按需限制 80/443 等端口），禁止 `file`/`gopher`/`dict`/`ftp` |
| **解析校验并绑定连接 IP（防 DNS Rebinding / TOCTOU）** | **不能“先查一次 DNS 校验 IP，再把域名交回 HTTP 客户端重新解析”**——攻击者可通过短 TTL 在两次解析间切换为内网地址（DNS Rebinding / TOCTOU）。必须在自定义 Resolver / Dial 钩子中完成解析与 IP 校验后，**直接将实际 TCP 连接绑定到已校验的那个 IP**，同时保留原域名作为 HTTP `Host` 头与 TLS **SNI**（以及证书主机名校验） |
| **覆盖 IPv4 + IPv6 + 代理边界** | 拦截所有非公网地址：包括 IPv4 环回/私网/链路本地/云元数据（`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`）、**IPv6**（`::1`、`fc00::/7`、`fe80::/10`、IPv4-mapped IPv6 如 `::ffff:127.0.0.1`），并审查出向代理配置（防止通过内网 HTTP 代理绕过本机校验） |
| **逐跳校验重定向** | 禁用无条件自动跟随重定向，或手动拦截 `301/302/303/307/308`，对每一跳 `Location` 重新执行协议、DNS 解析、IP 校验与连接绑定 |
| **云元数据加固与网络层隔离** | AWS 强制开启 IMDSv2（要求 PUT 获取 Session Token，GET 型 SSRF 无法读取），并在网络层通过出向防火墙 / K8s `NetworkPolicy` 隔离敏感内网段 |

::: warning ⚠️ 黑名单字符串与分离式 DNS 校验都会被绕过

> 攻击者不仅会用 `127.1`、`0x7f.0x0.0x0.0x1`、十进制 IP、IPv6 映射地址绕过正则黑名单，还会利用 **DNS Rebinding（TOCTOU）** 或 **302 重定向到内网** 绕过“先解析校验、再按域名请求”的防御。**生产必须做到：逐跳校验重定向 + 校验全部 IPv4/IPv6 与代理 + 将实际连接直接绑定到已校验 IP（同时保留正确 Host/SNI）+ 网络层出向隔离**。

:::

## XXE（XML 外部实体注入）

```xml
<?xml version="1.0"?>
<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<foo>&xxe;</foo>      ← 解析后 &xxe; 被替换为 /etc/passwd 内容
```

**防御**：所有 XML 解析器**禁用外部实体**：

```java
// Java DocumentBuilderFactory
DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
dbf.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
dbf.setFeature("http://xml.org/sax/features/external-general-entities", false);
dbf.setXIncludeAware(false);
dbf.setExpandEntityReferences(false);
```

**现代趋势**：直接换 JSON / Protobuf 替代 XML。

## 反序列化漏洞（Java/PHP）

**Java 反序列化** 曾是 2015-2020 年最严重的漏洞类别（Apache Struts、Fastjson 著名 CVE）。

### Java 反序列化漏洞原理

```java
ObjectInputStream ois = new ObjectInputStream(networkInput);
Object o = ois.readObject();   // ← 攻击点

// 攻击者发送精心构造的字节流 → 反序列化时
// 触发 readObject() 中的恶意逻辑（如 Runtime.exec("rm -rf /")）
```

**经典攻击链**：CommonsCollections（Apache Commons Collections 库）、Fastjson（autoType 漏洞）、Shiro（默认密钥）。

### 防御

| 方案 | 说明 |
|------|------|
| **不要反序列化不可信数据** | 最根本的防御 |
| **白名单类**（JEP 290 ObjectInputFilter）| JDK 9+ 提供过滤 API |
| **换用 JSON**（Jackson/Gson）| 不要用 ObjectInputStream / fastjson autoType |
| **Fastjson 升级到 v2** | autoType 默认禁用 |

## JWT 攻击专题

详见 [Spring Security — JWT 顶门 5 大坑](../web-and-frameworks/spring-security#jwt-顶门-5-大坑-必背)。

## mTLS（双向 TLS）— K8s / 微服务必备

**传统 TLS（单向）只校验服务器身份**——浏览器看证书确认网站是真的，**服务器不验证客户端身份**。

**mTLS（mutual TLS / 双向 TLS）**：**服务器也校验客户端证书**——客户端必须出示有效证书才能建立连接。

### 应用场景

| 场景 | 为什么用 mTLS |
|------|-------------|
| **微服务间通信** | 服务 A 调服务 B，B 要确认对方真的是 A（而非伪造）|
| **K8s Service Mesh**（Istio / Linkerd）| Pod 间通信自动 mTLS，零信任网络 |
| **金融 / 政务 API** | 合规要求双向认证 |
| **零信任网络**（Zero Trust）| 取代传统"内网即信任" |
| **IoT 设备** | 设备出厂烧 cert，云端验设备身份 |

### mTLS 握手流程

```text
Client                                              Server
  │                                                   │
  ├─ ClientHello + supported certs ──────────────────→│
  │                                                   │
  │←─ ServerHello + Server Cert + CertificateRequest ─┤  ★ 请求客户端证书
  │                                                   │
  ├─ Client Cert + CertVerify（用私钥签 handshake）──→│
  │                                                   │
  │   ★ 双方互相验证证书链 + 签名                       │
  │                                                   │
  ├─ Application Data ←─────────────────────────────→│
```

### 实战：Spring Boot 启用 mTLS

```yaml
# application.yml
server:
  ssl:
    enabled: true
    key-store: classpath:server.jks
    key-store-password: changeit
    # ★ mTLS 关键
    client-auth: need              # need = 强制 / want = 可选
    trust-store: classpath:ca.jks  # 校验客户端证书的 CA
    trust-store-password: changeit
```

```java
// 业务代码拿到客户端证书
@GetMapping("/secure")
public String secure(HttpServletRequest req) {
    X509Certificate[] certs = (X509Certificate[])
        req.getAttribute("javax.servlet.request.X509Certificate");
    String clientCN = certs[0].getSubjectX500Principal().getName();
    return "Hello " + clientCN;
}
```

### Istio Service Mesh 自动 mTLS（K8s 最佳实践）

```yaml
# Istio: 全集群默认 mTLS
apiVersion: security.istio.io/v1beta1
kind: PeerAuthentication
metadata:
  name: default
  namespace: istio-system
spec:
  mtls:
    mode: STRICT     # ★ 强制 mTLS，业务零修改
```

**优势**：业务代码完全不知 mTLS 存在，Sidecar 自动处理 + 证书自动轮换。

详见 [微服务治理 — Service Mesh 与 Istio](../engineering-practice/microservice-governance#service-mesh-与-istio)。

### mTLS 性能与运维成本

| 维度 | 影响 |
|------|------|
| **CPU 开销** | 比单向 TLS +10-15%（多一次签名 / 验证）|
| **延迟** | +1-2ms（多 1 个 RTT 的握手内容）|
| **证书管理** | **最大痛点**——客户端证书签发 / 分发 / 轮换 / 撤销 |
| **CA 设计** | 通常用 **Vault / cert-manager / SPIFFE** 自动化 |

::: warning ⚠️ mTLS 不是银弹

> 一次 mTLS 不够——**还要做应用层授权**（JWT / OAuth）。mTLS 解决"对方是不是我认识的服务"，**不解决"这个用户能做这个操作"**。生产用 mTLS（认证）+ JWT / RBAC（授权）双层。

:::

## 后量子密码学（PQC）— 2024 NIST 标准

**问题**：当前 TLS 用 RSA / ECDSA 等基于"大整数分解 / 椭圆曲线离散对数"的算法。**Shor 算法（量子计算）能多项式时间破解** → 量子计算机商用后所有现存 HTTPS 流量裸奔。

**威胁时间表**：
- **Now-Harvest, Later-Decrypt 攻击**：攻击者**今天**截获加密流量保存，**未来**用量子计算机解密（如外交 / 国安数据）→ **现在就必须迁移**
- 量子计算机预计 2030-2040 达到破解 RSA-2048 的规模

### NIST 2024 标准化的 PQC 算法

**2024.8 NIST 正式发布 3 个标准**：

| 算法 | 类型 | 用途 | 基于 |
|------|------|------|------|
| **ML-KEM**（FIPS 203）| 密钥封装 | **替代 ECDH / RSA 密钥交换** | Module-Lattice（CRYSTALS-Kyber）|
| **ML-DSA**（FIPS 204）| 数字签名 | **替代 RSA / ECDSA 签名** | Module-Lattice（CRYSTALS-Dilithium）|
| **SLH-DSA**（FIPS 205）| 数字签名（基于哈希）| 长期高安全签名 | Hash-based（SPHINCS+）|

**对比传统算法**：

| 算法 | 公钥大小 | 签名大小 | 速度 | 量子抗性 |
|------|---------|---------|------|---------|
| RSA-2048 | 256 B | 256 B | 中 | ❌ |
| ECDSA P-256 | 32 B | 64 B | 快 | ❌ |
| **ML-KEM-768** | **1184 B** | - | 快 | ✅ |
| **ML-DSA-65** | **1952 B** | **3309 B** | 快 | ✅ |

**主要代价**：公钥与签名体积显著增大（例如从 ECDSA P-256 的 32 B 公钥 / 64 B 签名增大到 ML-KEM-768 的 1184 B 公钥、ML-DSA-65 的 1952 B 公钥与 3309 B 签名）→ TLS 握手报文增大，可能触发额外分片/往返，对弱网移动与 IoT 设备影响较明显。

### 2026 部署现状

| 厂商 | 状态 |
|------|------|
| **Cloudflare** | 2024 起所有 TLS 1.3 默认 **混合**（X25519 + ML-KEM-768）|
| **Google Chrome** | 116+ 实验性支持 X25519-Kyber768（后续推进至标准化 X25519MLKEM768） |
| **AWS** | KMS / S3 等服务支持 PQC 混合密钥交换或签名 |
| **Microsoft** | Azure 持续推进 PQC TLS 与密钥服务支持 |
| **OpenSSL** | 3.5+ 原生支持标准 PQC 算法 |
| **国密** | 同步推进抗量子密码研究与标准演进 |

### Hybrid Mode（混合模式 — 当前主流）

**为什么混合**：纯 PQC 算法刚完成标准化，工程实现与长期密码学分析仍在积累期——因此同时结合**传统算法 + PQC**，必须同时攻破两者才会危及机密性。

```text
TLS 1.3 ClientHello:
  key_share:
    - X25519（经典 ECDH）
    - X25519MLKEM768（混合 = X25519 + ML-KEM-768）

服务器选择 X25519MLKEM768 → 两个都安全才行
```

### PQC 迁移权衡与条件变化追问

面向“先截获、后解密（Harvest now, decrypt later）”威胁，NIST 已发布 **ML-KEM**（FIPS 203）、**ML-DSA**（FIPS 204）与 **SLH-DSA**（FIPS 205）标准，工程上当前主流采用 **Hybrid Mode（如 X25519 + ML-KEM-768）** 平滑过渡。

**条件变化追问：**
- **为什么现在优先部署 PQC 密钥交换（ML-KEM），而证书签名（ML-DSA）推进相对更慢？** “先截获、后解密”立刻威胁今天传输的长期机密数据，所以必须尽早保护密钥协商；而身份认证签名只在握手当下验证身份，只要在实用化量子计算机出现前完成签名切换即可，且 PQC 证书链体积大幅膨胀对现有中间盒与握手分片影响更大。
- **开启混合模式后，如果部分老旧防火墙或负载均衡器握手失败怎么办？** 混合 `ClientHello`（含 ML-KEM 公钥）可能超过单个 TCP MSS（~1460B）被拆成多个包，某些老旧 DPI/中间盒解析不完整会导致断连；需要灰度观测握手失败率、升级 TLS 终止网关并保留回退到经典 X25519 的兼容路径。

## 攻击类型横向速查

| 攻击 | 攻击点 | 核心防御 |
|------|------|---------|
| **XSS** | 浏览器执行未过滤的脚本 | 输出编码 + CSP + HttpOnly Cookie |
| **CSRF** | 浏览器自动带上身份凭证 | CSRF Token + SameSite Cookie |
| **SQL 注入** | 字符串拼接 SQL | **参数化查询**（PreparedStatement）|
| **SSRF** | 服务端代用户访问任意 URL | 协议白名单 + 逐跳重定向校验 + 解析校验并绑定连接 IP（防 DNS Rebinding） |
| **XXE** | XML 解析器解析外部实体 | 禁用 doctype 和外部实体 |
| **反序列化** | readObject 触发恶意代码 | 不反序列化不可信数据 |
| **MITM** | 网络中间人窃听/篡改 | HTTPS + HSTS + 证书钉扎 |
| **DDoS** | 大流量打挂服务 | CDN + WAF + 限流 + 弹性扩容 |
| **暴力破解** | 暴力试密码 | 限流 + 验证码 + 密码强度 |
| **撞库** | 用其他网站泄露的账号试 | MFA + 异常登录告警 |

## CORS（跨域资源共享）

### 同源策略

浏览器安全策略：协议 + 域名 + 端口三者完全相同才是同源。**注意不要把同源策略误解为“浏览器绝不发出跨域请求”**：对于简单跨域请求（如表单提交、简单 `GET`/`POST` 等），浏览器**仍可能将请求发往目标服务端并产生副作用**（这正是 CSRF 能生效的原因）；同源策略主要**限制跨域脚本读取响应内容与访问对方 DOM/存储**，而对带自定义头或非简单方法的请求则会先触发 CORS 预检（OPTIONS）。

```
https://example.com:443  vs  http://example.com:80    ← 不同源（协议不同）
https://example.com      vs  https://api.example.com   ← 不同源（域名不同）
https://example.com      vs  https://example.com:8080  ← 不同源（端口不同）
```

### CORS 机制

服务端通过响应头允许跨域：

```http
Access-Control-Allow-Origin: https://frontend.example.com
Access-Control-Allow-Methods: GET, POST, PUT, DELETE
Access-Control-Allow-Headers: Content-Type, Authorization
Access-Control-Allow-Credentials: true
```

### 简单请求 vs 预检请求

| 类型 | 条件 | 流程 |
|------|------|------|
| 简单请求 | GET/POST/HEAD + 允许的 Content-Type + 无自定义 Header | 浏览器直接发送请求；若响应未带允许的 CORS 头，浏览器**拦截脚本读取响应**（请求本身已到达服务端） |
| 预检请求 | PUT/DELETE/PATCH、`Content-Type: application/json` 或自定义 Header | 先发 OPTIONS 预检 → 服务端允许后才发实际请求 |

```
预检流程：
客户端 → OPTIONS /api/users → 服务端返回允许的方法和头部
客户端 → PUT /api/users → 实际请求
```

## 面试常问 & 怎么答

### Q1: XSS 和 CSRF 的区别？

XSS 是向网站注入恶意脚本（用户信任网站），防御靠输出编码和 CSP；CSRF 是利用用户已登录的身份伪造请求（网站信任用户），防御靠 CSRF Token 和 SameSite Cookie。XSS 能偷 Cookie，CSRF 只能借用 Cookie。

### Q2: 如何防止 SQL 注入？

最有效的方法是参数化查询（PreparedStatement），让数据库区分代码和数据。ORM 框架的 #{} 也是参数化。永远不要用字符串拼接 SQL。

### Q3: HTTPS 如何防止中间人攻击？

HTTPS 通过 TLS 加密通信内容（攻击者无法解密），通过证书验证服务端身份（攻击者无法伪造）。配合 HSTS 防止降级到 HTTP。

### Q4: CORS 是什么？为什么需要？

CORS 是浏览器的跨源访问授权机制。同源策略默认限制脚本读取跨源响应（以及在非简单请求前要求预检），CORS 允许服务端通过响应头显式声明哪些源可以读取响应或发起特定跨源请求。前后端分离（前端 3000 端口，后端 8080 端口）属于不同源，因此需要服务端配置 CORS；同时注意简单跨源请求仍可能到达服务端，权限控制与防 CSRF 仍须在服务端落实。

### Q5: 什么是 HSTS？

HSTS（HTTP Strict Transport Security）告诉浏览器该网站只能通过 HTTPS 访问。即使用户输入 http:// 或被重定向到 HTTP，浏览器也会自动改为 HTTPS，防止 SSL 剥离攻击。

## 看到什么就先想到这类

- 出现 XSS、脚本注入、CSP。
- 出现 CSRF、跨站请求伪造、SameSite。
- 出现 SQL 注入、参数化查询。
- 出现中间人攻击、HSTS、证书钉扎。
- 出现跨域、CORS、同源策略、预检请求。
