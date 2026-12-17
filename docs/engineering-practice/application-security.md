---
title: 应用安全与供应链防御
---

# 应用安全与供应链防御

应用安全不能靠上线前跑一遍漏扫工具或在网关挂一个 WAF 兜底。真实生产渗透往往是**多环叠加**：一个对外暴露的 SSRF 拿到云实例元数据里的短期凭证，或一次未做对象归属校验的接口被遍历拖库，又或者一个被投毒的构建依赖在 CI 里直接把发布密钥外传。工程上需要用纵深防御（Defense in Depth）把风险拆解到每一层并限制单点失陷后的爆炸半径。

## 一、纵深防御架构与边界划分

网络传输加密、TLS 握手与 DDoS 缓解详见 [网络安全](../computer-networks/network-security)，本篇聚焦应用层身份鉴权、服务端代码缺陷、密钥全生命周期以及软件供应链与运行时安全。

```mermaid
flowchart LR
  subgraph L1["1. 边缘与网关层"]
    E1["TLS / mTLS<br/>WAF 规则与限流<br/>请求体大小与超时限制"]
  end

  subgraph L2["2. 认证与授权层"]
    E2["OIDC / OAuth 2.1（PKCE）<br/>短 TTL Token + 可撤销机制<br/>对象级权限（BOLA 防护）"]
  end

  subgraph L3["3. 业务与数据层"]
    E3["参数化查询与白名单<br/>出口代理防 SSRF<br/>KMS 信封加密与脱敏日志"]
  end

  subgraph L4["4. 供应链与运行时层"]
    E4["锁文件哈希与私有源隔离<br/>SBOM + 制品签名（SLSA）<br/>最小镜像与非 root 运行"]
  end

  L1 --> L2 --> L3 --> L4
```

核心设计准则：
- **默认拒绝（Default Deny）**：路由鉴权、出口网络、跨租户数据访问均默认拒绝，只显式放行最小集合。
- **信任边界显式化**：任何来自客户端、URL 参数、HTTP Header、第三方 Webhook 甚至内部消息队列的字段，在进入解释器（SQL、Shell、HTML、URL 发起器、文件路径）前都视为不可信输入。

## 二、认证与授权的真实工程陷阱

### 1. Session 与 JWT 的撤销现实

许多团队为了“无状态扩展”将所有会话改造成纯 JWT，上线后才遇到三个现实问题：用户修改密码或发现账号被盗后旧 Token 依然可用；管理员回收员工权限后需等待 Token 自然过期；单点登出无法生效。

**生产折中架构**：
- **短生命周期 Access Token（5~15 分钟）+ 有状态可撤销 Refresh Token**：Access Token 负责高频接口的本地验签，控制单次泄漏窗口；Refresh Token 持久化在服务端（Redis/DB），支持即时吊销。
- **Refresh Token Rotation 与重放检测**：每次刷新签发新的 Refresh Token 并立即作废旧值；如果已被消费的旧 Refresh Token 再次出现，说明令牌已被窃取并发生并发使用，服务端应**立即吊销该会话整个 Token Family**，迫使合法用户重新登录。
- **高敏操作强制实时核验**：修改密码、绑定 MFA、大额转账等场景不单凭 JWT 声明放行，需核对服务端用户版本戳（如 `token_version`）或触发二次认证。

### 2. OAuth 2.1 与 OIDC 关键防线

OAuth 2.1 整合了多年实战踩坑经验，废弃了极易泄漏令牌的 **Implicit Flow** 和 **Resource Owner Password Credentials（密码模式）**，并强制要求以下机制：
- **全客户端强制 PKCE（Proof Key for Code Exchange）**：客户端生成随机 `code_verifier`，先发摘要 `code_challenge` 获取授权码，换取 Token 时再提交明文 `code_verifier` 校验，防止授权码在重定向途中被恶意应用截获重放。
- **`state` 与 `nonce` 各司其职**：`state` 绑定浏览器会话，防 **Login CSRF**（攻击者诱导受害者访问带攻击者授权码的回调链接，把受害者浏览器静默登录到攻击者账号，进而窃取受害者后续保存的数据或支付方式）；OIDC 的 `nonce` 嵌入签名后的 ID Token，防令牌重放。
- **严格校验 `redirect_uri` 与 JWT Header**：回调地址必须**精确字符串匹配**（严禁前缀匹配或允许开放重定向跳转）；验签时必须由服务端固定允许的算法白名单（禁止依赖 JWT 头部自带的 `alg`，规避 `alg: none` 与将公钥误作 HMAC 密钥的 RS256→HS256 算法混淆漏洞），同时校验 `iss`、`aud`、`exp`、`nbf`。

### 3. BOLA / IDOR（对象级越权）

OWASP API Security Top 10 常年居首的漏洞不是 SQL 注入，而是 **BOLA（Broken Object Level Authorization，旧称 IDOR）**。

**经典事故**：订单详情接口 `GET /api/v1/orders/{orderId}` 在网关或注解层配置了 `@PreAuthorize("hasRole('USER')")`（安全框架配置见 [Spring Security](../web-and-frameworks/spring-security)）。用户 A 正常登录后拥有 `USER` 角色，但只要把路径中的 `orderId` 从 `10086` 改成 `10087`，就能直接拉取甚至取消用户 B 的订单。角色校验只回答了“能不能调这个接口”，**没有回答“能不能操作这条记录”**。

**根治策略**：
1. 在数据查询与更新语句中强制拼接主体/租户作用域（如 `WHERE id = ? AND tenant_id = ? AND owner_id = ?`），或通过 ORM 全局租户过滤器兜底，避免每个接口手工写 `if (order.ownerId != currentUser)` 时遗漏。
2. 对外暴露的资源标识优先使用不可预测的随机 ID（如 UUIDv4/ULID）降低枚举风险，但**不可预测 ID 只是纵深缓解，绝不能替代服务端归属权校验**。

### 4. RBAC、ABAC 与 ReBAC 权限模型对比

| 模型 | 判定依据 | 典型场景 | 优势 | 局限与盲区 |
|------|----------|----------|------|------------|
| **RBAC**（基于角色） | 用户 → 角色 → 权限 | 后台管理系统、常规 B2B 职能权限 | 结构直观，易于审计与缓存 | 细粒度数据权限下会出现“角色爆炸”（如每个项目建一套角色） |
| **ABAC**（基于属性） | 主体、资源、环境属性策略表达式 | 按部门、密级、时间窗、IP 地域动态控制 | 表达力强，无需预建大量角色 | 策略间冲突难以静态审计，排障成本高 |
| **ReBAC**（基于关系） | 主体与资源间的关系图（如 Google Zanzibar） | 在线文档协作、代码仓库、文件夹继承权限 | 天然契合对象级与层级继承授权 | 需维护关系图存储与一致性缓存，架构复杂度高 |

## 三、高频服务端漏洞与最小修复对照

| 漏洞类型 | 常见攻击面 | 生产真实危害 | 根本防线 |
|----------|------------|--------------|----------|
| **SQL 注入** | 字符串拼接 SQL、动态排序/筛选列 | 拖库、篡改余额、高权限账号下写文件执行命令 | 参数化查询（值）+ 严格白名单映射（列名/表名/排序方向） |
| **SSRF** | Webhook、URL 预览、头像抓取、HTML 转 PDF | 访问云元数据 `169.254.169.254` 窃取 IAM 凭证、探测内网 Redis/K8s | 出口代理白名单 + 连接级 IP 校验 + 禁重定向 + 云端启用 IMDSv2 |
| **XSS** | 富文本渲染、未转义错误页、DOM `innerHTML` | 窃取非 HttpOnly 凭据、冒充用户发起管理操作 | 按输出上下文自动转义 + 严格 CSP（`nonce`）+ `HttpOnly` Cookie |
| **CSRF** | 依赖浏览器自动携带 Cookie 的状态变更接口 | 诱导受害者点击外部页面静默发起转账或改密 | `SameSite=Lax/Strict` + Anti-CSRF Token + 严格 CORS 配置 |
| **不安全反序列化** | Java `ObjectInputStream`、Python `pickle`、旧版 Fastjson/YAML | 构造 Gadget 链直接远程代码执行（RCE） | 改用 JSON/Protobuf 等无类型执行能力的纯数据格式 + 严格 Schema |
| **路径穿越** | 文件下载/解压（Zip Slip）直接拼接文件名 | `../../etc/passwd` 任意文件读取或覆写启动脚本 | 规范化路径后校验安全根目录前缀 + 拒绝符号链接逃逸 |

### 关键漏洞代码对照

#### 1. SQL 注入：参数化值 vs 动态标识符白名单

参数化查询（Prepared Statement）只适用于**数据值**，无法用于表名、列名和 `ORDER BY` 子句。动态排序必须做白名单映射：

```go
// Unsafe：直接拼接排序字段，攻击者可注入子查询或布尔盲注
query := fmt.Sprintf("SELECT id, total FROM orders WHERE user_id = $1 ORDER BY %s %s", sortCol, sortDir)

// Safe：用户值走参数绑定，标识符走显式白名单映射
allowedSort := map[string]string{
    "created_at": "created_at",
    "total":      "total",
}
col, ok := allowedSort[sortCol]
if !ok {
    return errors.New("invalid sort column")
}
dir := "ASC"
if strings.EqualFold(sortDir, "DESC") {
    dir = "DESC"
}
query := "SELECT id, total FROM orders WHERE user_id = $1 ORDER BY " + col + " " + dir
rows, err := db.QueryContext(ctx, query, userID)
```

#### 2. SSRF：防范 DNS Rebinding 与 302 重定向绕过

很多应用在发请求前先调一次 `net.LookupIP(host)` 检查是否为内网 IP，通过后再把 URL 交给 HTTP Client。这存在两个致命绕过：
- **DNS Rebinding**：攻击者控制恶意域名 TTL=0，第一次解析返回公网 IP 绕过校验，几毫秒后 HTTP Client 实际建连时的第二次解析返回 `169.254.169.254` 或 `127.0.0.1`。
- **HTTP 302 重定向**：首次请求攻击者公网域名通过校验，对方返回 `302 Location: http://169.254.169.254/latest/meta-data/`，默认客户端自动跟随进入内网。

正确做法是在**自定义 `DialContext` 建连阶段直接校验已解析出的目标 IP**（拒绝私网 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、环回 `127.0.0.0/8`、链路本地 `169.254.0.0/16` 及对应 IPv6 段 `::1`、`fc00::/7`、`fe80::/10`），并禁用自动重定向（或对每一跳重新做完整校验）：

```go
client := &http.Client{
    Timeout: 5 * time.Second,
    CheckRedirect: func(req *http.Request, via []*http.Request) error {
        return http.ErrUseLastResponse // 禁止自动跟随重定向
    },
    Transport: &http.Transport{
        DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
            host, port, err := net.SplitHostPort(addr)
            if err != nil {
                return nil, err
            }
            ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
            if err != nil {
                return nil, err
            }
            for _, ip := range ips {
                if isBlockedIP(ip.IP) { // 拒绝私网/环回/云元数据/多播段
                    return nil, fmt.Errorf("blocked destination ip: %s", ip.IP)
                }
            }
            // 使用本次已校验通过的具体 IP 直接建立连接，消除二次 DNS 解析窗口
            return (&net.Dialer{Timeout: 3 * time.Second}).DialContext(
                ctx, network, net.JoinHostPort(ips[0].IP.String(), port),
            )
        },
    },
}
```

在云基础设施侧，应同时在宿主机强制开启 **IMDSv2**（要求先发 `PUT` 请求获取会话 Token 才能读元数据，使普通 `GET` 型 SSRF 失效），并通过独立出口代理与 Kubernetes `NetworkPolicy` 限制业务 Pod 的横向出网权限。

#### 3. 路径穿越：规范化后做目录边界断言

```python
from pathlib import Path

BASE_DIR = Path("/srv/uploads").resolve()

# Unsafe：filename = "../../etc/passwd" 会直接逃逸目录
# target = BASE_DIR / filename

# Safe：先完整解析符号链接与 ..，再验证是否严格位于 BASE_DIR 之下
target = (BASE_DIR / filename).resolve()
if not target.is_relative_to(BASE_DIR):
    raise ValueError("path traversal detected")
```

#### 4. CORS 与 Cookie 配置反模式

切勿为了“方便联调”把请求头的 `Origin` 原样反射进 `Access-Control-Allow-Origin` 并同时设置 `Access-Control-Allow-Credentials: true`——这等价于允许任意恶意网站携带受害者的登录 Cookie 跨域读取敏感 API 响应。跨域放行必须维护精确的白名单集合。

## 四、密钥管理与零停机轮换

### 1. 消除长期静态密钥与信封加密

- **零硬编码与身份联邦**：禁止将数据库密码、第三方 API Secret 写入源码、Dockerfile `ENV` 或 ConfigMap。云上服务优先使用 **Workload Identity / IRSA（OIDC 联邦）** 换取分钟级自动刷新的临时凭证，数据库访问可由 Vault 动态生成带租约的临时账号。
- **信封加密（Envelope Encryption）**：直接把海量业务数据送进 KMS 加解密既慢又贵。标准做法是：KMS 托管根密钥 **KEK**（Key Encryption Key，永不离开硬件安全模块），每次加密在应用侧生成独立的数据密钥 **DEK**（Data Encryption Key）完成本地高速对称加密（如 AES-256-GCM），随后仅调用 KMS 用 KEK 加密 DEK，将“业务密文 + 加密后的 DEK + KEK 版本号”一并落库。

### 2. 双密钥零停机轮换流程

生产环境直接原地覆盖 JWT 签名密钥、Webhook HMAC 密钥或数据库密码，会导致全集群正在流转的令牌与长连接瞬间大面积校验失败。零停机轮换必须引入 **多版本校验窗口（Key ID / `kid`）** 分四阶段推进：

```mermaid
sequenceDiagram
  participant KMS as KMS / 配置中心
  participant APP as 应用集群（多实例滚动生效）
  participant CLI as 客户端 / 调用方

  Note over KMS,APP: 阶段 1（稳态）：签发用 K1，验签集 = [K1]
  KMS->>APP: 阶段 2：下发新密钥 K2 加入验签集 [K1, K2]（仍用 K1 签发）
  Note over APP: 确认所有实例均已加载 K2，避免灰度节点验签失败
  KMS->>APP: 阶段 3：切换签发密钥为 K2，验签集保持 [K1, K2]
  APP-->>CLI: 新签发带 kid=K2 的凭据；旧 kid=K1 凭据仍可正常验证
  Note over APP,CLI: 等待超过旧凭据最大 TTL（或所有旧连接重建完毕）
  KMS->>APP: 阶段 4：从验签集移除 K1，仅保留 [K2]
  Note over KMS: 吊销并审计归档 K1，完成零停机轮换
```

### 3. 凭据泄漏应急处置

当扫描告警发现私钥、云 AK/SK 或数据库密码意外进入 Git 仓库、CI 构建日志或 ELK 检索平台时，**绝对不要先花时间尝试清洗 Git 历史或删日志**：
1. **立即吊销并轮换**：公开仓库上的 AWS/GitHub 凭据通常在**几分钟内**就会被自动化爬虫扫走并用于挖矿或横向渗透，第一时间作废旧凭据是唯一能止血的动作。
2. **审计泄漏窗口**：核查泄漏时间点至吊销完成期间的云审计日志（CloudTrail）、数据库登录与慢查询记录，排查是否已被创建后门账号或持久化角色。
3. **溯源与防复发**：修复日志脱敏过滤器（屏蔽 `Authorization`、`Cookie`、`password` 字段）、配置结构化字段白名单，最后再清理历史快照。

## 五、软件供应链与运行时安全

现代应用 70% 以上的代码来自开源依赖与基础镜像，攻击者越来越多地绕过业务代码直接攻击构建与分发链路。

### 1. 依赖完整性与投毒防御

- **锁定传递依赖与摘要校验**：所有语言必须提交完整锁文件（`package-lock.json`、`go.sum`、`Cargo.lock`、`poetry.lock`），并在 CI 中强制只读安装（如 `npm ci`、`pip install --require-hashes`），防止构建期间隐式拉取被篡改的小版本。
- **防御依赖混淆（Dependency Confusion）**：如果公司内部私有包命名为 `corp-auth`（版本 `1.2.0`），攻击者在公网 npm/PyPI 注册同名包 `corp-auth` 且发布版本 `99.0.0`，未隔离的包管理器可能优先拉取公网恶意包并执行安装脚本。对策：
  - 统一使用受控的作用域前缀（如 `@corp/*`）并配置私有仓库代理，禁止该命名空间回退到公网源；
  - CI 构建环境禁用不必要的安装生命周期脚本（如 `npm ci --ignore-scripts`），或在无外网、无生产凭据的沙箱中构建。
- **自动化漏洞告警分级**：区分“构建期/测试期依赖”与“线上可达路径依赖”（Reachability Analysis），避免被数百条无实际调用路径的低危 CVE 淹没，导致真正的高危 RCE 漏洞被忽略。

### 2. SBOM 与不可变签名制品（Sigstore / SLSA）

- **SBOM（Software Bill of Materials）**：在 CI 构建镜像或二进制时同步产出标准清单（SPDX / CycloneDX）并归档。当爆发 Log4Shell、XZ Utils 这类跨生态高危漏洞时，可在分钟级精准检索全公司受影响的服务清单，而非人工逐仓排查。
- **不可变部署与签名校验**：
  - 生产部署清单应锁定镜像的内容摘要（`image@sha256:...`），而非可被原地覆盖的可变标签（`:latest` 或 `:v1.2`），发布流水线实践见 [测试策略与可靠交付](./testing-and-delivery)。
  - 结合 **Sigstore（Cosign）** 与 **SLSA Provenance** 在受控 CI 环境中通过 OIDC 短时身份对制品签名并附带构建溯源证明（记录源码 Commit、构建流水线与参数）；在集群侧通过准入控制器（如 Kyverno / OPA Gatekeeper）校验签名，拦截未经授权构建或被篡改的镜像上线。

### 3. 最小化镜像与运行时最小权限

即便应用层存在 RCE 漏洞，收紧容器运行时权限依然可以大幅阻断攻击者提权、下载木马与横向移动（容器与编排基础见 [Docker](./docker) 与 [Kubernetes](./kubernetes)）：

- **多阶段构建与 Distroless/Scratch 镜像**：最终运行镜像剔除编译器、`curl`、`wget`、`nc` 甚至 `/bin/sh`，消除攻击者反弹 Shell 与探测内网的工具链。
- **Kubernetes Pod 安全基线**：
  ```yaml
  securityContext:
    runAsNonRoot: true
    runAsUser: 10001
    readOnlyRootFilesystem: true
    allowPrivilegeEscalation: false
    capabilities:
      drop: ["ALL"]
    seccompProfile:
      type: RuntimeDefault
  ```
- **临时写目录显式挂载**：开启 `readOnlyRootFilesystem: true` 后，将必要的临时文件或缓存目录单独挂载为限制大小的 `emptyDir`（并配置 `noexec`），既阻止攻击者落地可执行木马，又能防止日志写满宿主机根分区。
