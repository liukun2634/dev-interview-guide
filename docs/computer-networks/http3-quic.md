---
title: HTTP/3 与 QUIC 深度
---

# HTTP/3 与 QUIC 深度

<span class="dig-tag dig-tag--category">网络协议</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 中等</span> <span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点（2026 必备）
**HTTP/3 已是 2026 主流——Cloudflare 70%+ 流量、Google 80%+ 已 HTTP/3**。面试**必问**："为什么 QUIC 能解决 HTTP/2 的 TCP 队头阻塞？" 能讲清 **QUIC = UDP + TLS 1.3 + 多路复用 + 连接迁移 + 0-RTT** 立刻区分中/高级。
:::

## 三代 HTTP 演进

### HTTP/1.1 → HTTP/2 → HTTP/3 关键差异

```text
═══════════════════════════════════════════════════════════════
HTTP/1.1（1997）
═══════════════════════════════════════════════════════════════
   ┌─────────────────────────────┐
   │ Request 1 → wait → Response │   ← 串行（队头阻塞 #1）
   │ Request 2 → wait → Response │
   └─────────────────────────────┘
   优化: Pipelining（少见）+ 多连接（浏览器 6 个）

═══════════════════════════════════════════════════════════════
HTTP/2（2015）over TCP
═══════════════════════════════════════════════════════════════
   ┌─────────────────────────────────────┐
   │ 单 TCP 连接                          │
   │  ├ Stream 1: req/resp                │
   │  ├ Stream 2: req/resp  ← 多路复用!   │
   │  └ Stream N: req/resp                │
   └─────────────────────────────────────┘

   ✅ 解决: HTTP 层队头阻塞
   ❌ 仍存在: TCP 层队头阻塞（TCP 是 in-order 字节流）
       → 1 个包丢失 → 所有 Stream 都等

═══════════════════════════════════════════════════════════════
HTTP/3（2022 RFC 9114）over QUIC over UDP
═══════════════════════════════════════════════════════════════
   ┌─────────────────────────────────────┐
   │ QUIC（UDP 之上）                      │
   │  ├ Stream 1: 独立可靠传输             │
   │  ├ Stream 2: 独立可靠传输 ← 真独立!   │
   │  └ Stream N: 独立可靠传输             │
   └─────────────────────────────────────┘

   ✅ 解决: HTTP 层 + TCP 层队头阻塞
   ✅ 加: 0-RTT 握手 + 连接迁移 + 内建加密
```

### 关键参数对比

| 维度 | HTTP/1.1 | HTTP/2 | **HTTP/3** |
|------|---------|--------|-----------|
| **传输层** | TCP | TCP | **UDP（QUIC）** |
| **加密** | 可选 | 实际强制 TLS | **强制 TLS 1.3，内置 QUIC** |
| **多路复用** | ❌ | ✅ | ✅ |
| **TCP 层队头阻塞** | 有 | **有** | **消除 TCP 字节流级 HOL（仍有同包复用/共享拥塞/QPACK 动态表依赖等边界）** |
| **首字节延迟** | 1-2 RTT + TLS | 1-2 RTT + TLS | **0-1 RTT** |
| **连接迁移** | ❌（IP/端口变 = 断连）| ❌ | **✅ Connection ID（可变长 + 迁移轮换）** |
| **头部压缩** | ❌ | HPACK | **QPACK**（显著降低跨流解码阻塞）|
| **服务器推送** | ❌ | ✅（已废弃）| ✅ |

---

## QUIC 协议核心设计

### QUIC = UDP + TCP 可靠性 + TLS 1.3 + 多路复用

```text
┌─────────────────────────────────────────────┐
│                  HTTP/3                       │
├─────────────────────────────────────────────┤
│                  QUIC                         │
│  - 流（Streams）多路复用                       │
│  - 可靠传输（重传、拥塞控制）                   │
│  - TLS 1.3 内建（不可降级）                    │
│  - 连接迁移（Connection ID）                  │
├─────────────────────────────────────────────┤
│                  UDP                          │
├─────────────────────────────────────────────┤
│                  IP                           │
└─────────────────────────────────────────────┘
```

### QUIC 关键创新

#### 1. 用户态实现（不在内核）

```text
TCP: Linux 内核栈实现
  ↑ 升级困难，需要 OS 更新
  ↑ 中间盒（防火墙、NAT）僵化（Internet ossification）

QUIC: 用户态库实现
  ✅ 应用可独立升级 QUIC 协议版本
  ✅ Google quiche / msquic / quinn / aioquic 多种实现
  ❌ 相比内核高度优化的 TCP，用户态收发与加解密通常带来更高的 CPU 开销
  → 可通过 UDP GSO/GRO、硬件卸载等内核/网卡特性缓解
```

#### 2. Stream（流）独立交付与跨流边界

**TCP 字节流** vs **QUIC 多 Stream**：

```text
TCP（一条字节流）:
   连接 ┌──── byte 1 2 3 [LOST] 5 6 7 ────┐
        客户端必须等 [4] 重传到 → 才能交付 5 6 7

QUIC（多个独立 Stream）:
   Stream A ┌── byte 1 2 [LOST] 4 ──┐ ← 单独等
   Stream B ┌── byte 1 2 3 4 ──────┐ ← 直接交付！
   Stream C ┌── byte 1 2 3 4 ──────┐ ← 不受 A 影响

   → 位于不同 QUIC 包中的流，A 丢包不阻塞 B、C 的应用层交付
```

> **注意边界（并非“绝对零跨流影响”）**：QUIC 消除了 TCP 单字节流排序造成的传输层 HOL，但以下两类跨流耦合依然存在：① 当**同一个 QUIC UDP 数据包同时携带多个 Stream 的帧**时，该包丢失仍会同时影响包内所有 Stream；② 同一 QUIC 连接上的所有 Stream **共享同一套拥塞控制与连接级流控窗口**，丢包引发的降窗/限速会影响整条连接的发送速率。

#### 3. 0-RTT 连接建立

```text
首次连接（1-RTT）:
   Client ──ClientHello + key share ────→ Server
   Client ←──ServerHello + cert ────────  Server
   Client ──app data ───────────────────→ Server
   (相比 TCP+TLS 1.2 的 3-RTT 大幅节省)

复用连接（0-RTT）:
   Client ──ClientHello + early data ────→ Server   ★ 第一包就带数据
   Client ←──response + key ─────────────  Server
```

::: warning ⚠️ 0-RTT 重放攻击

> **重放攻击**：攻击者抓 0-RTT 包后重发 → 重复执行（如重复下单/转账）。
>
> **防御与边界**：
> ① **核心标准是请求语义“可安全重放”**，而非机械限定 GET——即便幂等操作（如覆盖写）被延迟重放，也可能覆盖后续更新，只读请求被重放也可能造成统计偏差或放大服务端开销；
> ② **服务器拒绝不适合 0-RTT 的请求** → 返回 `425 Too Early` 让客户端回退 1-RTT 重试；
> ③ **Anti-replay 机制**：服务端结合时间窗口与去重过滤器/单次票据限制重放。

```nginx
# nginx 配置
ssl_early_data on;
proxy_set_header Early-Data $ssl_early_data;
# 后端见 Early-Data: 1 且请求不可安全重放 → 返 425
```

:::

详见 [HTTP-HTTPS — HTTP/3 关键改进](./http-https#http-3-的关键改进)。

#### 4. 连接迁移（Connection Migration）

**为什么 TCP 做不到**：TCP 连接身份 = `<srcIP, srcPort, dstIP, dstPort>` 四元组。手机 Wi-Fi → 4G → srcIP 变了 → 连接必断。

**QUIC 怎么做到**：用**可变长度的 Connection ID（RFC 9000 规定为 0–20 字节，而非固定 8 字节）**标识连接；同时为了防止网络观察者通过固定 CID 跨网络追踪同一设备，两端会预先通过 `NEW_CONNECTION_ID` 帧下发多个备用 CID，**路径迁移时通常会轮换使用新的 CID**，并由服务端通过 `PATH_CHALLENGE` / `PATH_RESPONSE` 完成新路径地址验证。

```text
0:00  Client@WiFi(192.168.1.5) ──→ QUIC CID=cid_1 ──→ Server
0:30  地铁上切 4G(10.0.0.7)，同时轮换至预协商的备用 CID
0:31  Client@4G(10.0.0.7)     ──→ QUIC CID=cid_2 + 路径验证 ──→ Server
                                  ✅ 同一连接不断开，且避免固定 CID 跨网追踪
```

**实战价值**：在移动 App、车载与弱网频繁切网场景下，可避免重建连接导致的中断与抖动。

#### 5. 拥塞控制（用户态可插拔）

QUIC 各实现支持多种拥塞控制：
- **CUBIC**（默认）— 与 TCP CUBIC 相同算法
- **BBRv2**（Google）— 基于带宽与最小 RTT 建模，控制 pacing rate 与 inflight
- **PRR**（Proportional Rate Reduction）

**关键优势**：拥塞控制是**用户态代码**，可热更新——不必等 Linux 内核升级。

---

## HPACK vs QPACK（头部压缩）

### HPACK（HTTP/2）的痛点

**HPACK 的动态表在单连接上严格按序更新** → 任意一个带头部更新的包丢失，后续所有流的头部解码都必须等待。

### QPACK（HTTP/3）的解决与边界

```text
HPACK: 单连接严格有序动态表
   → 任一前序包丢失，后续全部 Stream 无法解码

QPACK: 分离单向 Encoder / Decoder 控制流 + 静态表扩展
   - Encoder Stream：异步推送动态表更新
   - 仅引用静态表或已确认（acknowledged）动态表项的流：完全不阻塞
   - ⚠️ 边界：若某条请求流的头部引用了尚未到达的动态表项（Encoder Stream 丢包/乱序），
     依赖该表项的这条流依然会阻塞等待，直到对应表项到达（受 SETTINGS_QPACK_BLOCKED_STREAMS 上限约束）
```

> 换句话说，QPACK 大幅缩小了头部压缩导致的跨流阻塞面（并允许编码器通过只引用已确认表项来换取零阻塞），但**在启用动态表投机引用时，依赖未到达表项的流仍会发生阻塞**。

---

## HTTP/3 现状（2026）

### 部署率

| 服务 | HTTP/3 启用 |
|------|------------|
| **Cloudflare** | 70%+ 流量 |
| **Google**（YouTube / Search）| 80%+ |
| **Facebook / Instagram** | 80%+ |
| **Akamai** | 30%+ |
| **AWS CloudFront** | 默认开启 |
| **Azure Front Door** | 默认开启 |
| **国内**（阿里 / 腾讯 / 字节 CDN）| 30-60% |

### 浏览器支持

| 浏览器 | 状态 |
|--------|------|
| Chrome | ✅ 89+ 默认（2021）|
| Firefox | ✅ 88+ 默认 |
| Safari | ✅ 14+ 默认 |
| Edge | ✅ 90+ 默认 |
| 老 IE / Opera Mini | ❌ 退化 HTTP/1.1 / 2 |

### 主流服务器/网关支持

| 软件 | HTTP/3 状态 |
|------|-----------|
| **Nginx** | 1.25+ 实验性 / Plus 稳定 |
| **Caddy** | **默认开启** |
| **Cloudflare quiche** | 生产 |
| **Envoy** | 1.18+ 稳定 |
| **HAProxy** | 2.6+ 支持 |
| **LiteSpeed** | 早期支持 |

### Nginx 配置示例

```nginx
server {
    listen 443 ssl;
    listen 443 quic reuseport;          # ★ HTTP/3 监听 UDP
    http3 on;

    # 告诉客户端: "我支持 HTTP/3，下次直连 QUIC"
    add_header Alt-Svc 'h3=":443"; ma=86400';

    ssl_certificate     cert.pem;
    ssl_certificate_key key.pem;
    ssl_protocols       TLSv1.3;        # ★ HTTP/3 必须 TLS 1.3
}
```

---

## HTTP/3 不适用的场景

| 场景 | 原因 |
|------|------|
| **大量服务器内部通信** | gRPC over HTTP/2 已最优、QUIC CPU 开销大 |
| **超低带宽 IoT** | UDP 包头开销 vs TCP 比例高 |
| **企业网络** | 防火墙常封 UDP 443 |
| **大文件下载**（CDN 边缘）| TCP BBR 已极好 |

**实际**：浏览器 → CDN → 用户的"最后一公里" HTTP/3 收益最大；服务间 RPC 一般不用 HTTP/3。

---

## HTTP/3 + 其他协议生态

### 上游协议演进图

```text
QUIC
├─ HTTP/3                    （Web）
├─ DNS-over-QUIC (DoQ)       （DNS）
├─ WebTransport              （浏览器 ↔ 服务器双向流，替代 WebSocket）
├─ MASQUE                    （over QUIC 隧道，代替 VPN）
└─ MoQ (Media over QUIC)     （低延迟直播）
```

### WebTransport（2024 W3C）

**让浏览器有"原生 QUIC API"**——双向流、可靠+不可靠混合，**是 WebSocket 的下一代**：

```javascript
const transport = new WebTransport('https://example.com/wt');
await transport.ready;

// 可靠流（类似 WebSocket）
const stream = await transport.createBidirectionalStream();
const writer = stream.writable.getWriter();
writer.write(new TextEncoder().encode('hello'));

// 不可靠数据报（实时游戏 / 视频）
transport.datagrams.writable.getWriter()
  .write(new TextEncoder().encode('low latency'));
```

**比 WebSocket 强在**：
- ✅ 多流（不像 WebSocket 单流）
- ✅ 可靠 + 不可靠混合
- ✅ 复用 QUIC 连接（0-RTT）
- ⚠️ 浏览器支持还在普及（Chrome ✅ / Safari ⚠️）

详见 [WebSocket — vs SSE 对比](./websocket)。

---

## HTTP/3 调试与排查

### 浏览器侧

```text
Chrome DevTools → Network → Protocol 列
  h2          → HTTP/2
  h3          → HTTP/3 ★
  http/1.1    → 退化
```

### 命令行

```bash
# curl 测试 HTTP/3（需 curl 7.66+ + libcurl 编译支持）
curl --http3 -v https://cloudflare.com

# 看 Alt-Svc 头（服务器宣告支持 HTTP/3）
curl -I https://cloudflare.com
# Alt-Svc: h3=":443"; ma=86400, h3-29=":443"; ma=86400

# Wireshark 抓 QUIC（需 4.x+ 解密 QLOG 文件）
SSLKEYLOGFILE=/tmp/keys curl --http3 https://example.com
```

---

## 核心机制权衡与条件变化追问

HTTP/3 把传输层从 TCP 切到基于 UDP 的 **QUIC**，核心收益集中在**面向弱网与移动端的“最后一公里”**：消除 TCP 单字节流级队头阻塞、将传输与 TLS 1.3 合并为 1-RTT/0-RTT 建连、基于可变长 CID 的连接迁移，以及用户态可插拔的拥塞控制演进。

**条件变化追问：**
- **用了 HTTP/3 + QUIC 之后，是不是彻底不存在任何跨流阻塞或跨流影响了？** 不是。首先，如果 **QPACK 动态表更新**在 Encoder Stream 上丢包，引用该未到达表项的流会阻塞等待；其次，若**同一个 QUIC 包**承载了多条流的数据帧，该包丢失仍会同时影响这些流；此外，所有流共享同一套**连接级拥塞控制**，丢包触发降速时全连接都会受影响。
- **连接迁移时，为什么不能一直复用同一个固定 Connection ID？** 如果在 Wi-Fi 与蜂窝网络之间保持完全不变的明文 CID，沿途网络观察者就能轻易把不同 IP 的流量关联到同一用户设备；因此 QUIC 允许 0–20 字节可变长 CID，并在迁移时轮换至预先协商的新 CID，同时做 `PATH_CHALLENGE`/`PATH_RESPONSE` 防止地址欺骗。
- **既然 HTTP/3 这么先进，为什么数据中心内部微服务 RPC 往往不切 HTTP/3？** 内网链路丢包极低、几乎不需要连接迁移，TCP 享有成熟的内核协议栈与网卡硬件卸载（TSO/LRO），而 QUIC 用户态实现 CPU 开销偏高且部分企业防火墙/中间件对 UDP 443 限速或拦截；因此内网仍以 HTTP/2（gRPC）为主，HTTP/3 收益集中在客户端到边缘/CDN 的公网链路。
- **0-RTT 的请求只要是幂等接口（如 `PUT` 或 `GET`）就能放心放行吗？** 不能一概而论。幂等性不等于重放安全——旧的 `PUT` 被延迟重放可能覆盖较新的修改，而只读接口重放也可能污染计数、触发风控或放大昂贵查询开销；必须从业务语义评估是否可安全重放，否则返回 `425 Too Early`。

---

## 看到什么就先想到这类

- **"为什么 HTTP/3 用 UDP"** → 解决 TCP 队头阻塞 + 用户态可升级
- **"TCP 队头阻塞"** → 1 个包丢失阻塞所有 Stream
- **"手机网络切换不断连"** → QUIC Connection Migration
- **"首字节延迟最低"** → HTTP/3 + 0-RTT
- **"0-RTT 安全"** → 仅幂等 + Anti-replay
- **"WebSocket 下一代"** → WebTransport
- **"HTTP/2 服务器推送"** → 已废弃，改用 SSE / WebSocket / WebTransport
- **"HTTP/3 浏览器调试"** → DevTools 看 Protocol 列、curl --http3
- **"内部 RPC 要不要 HTTP/3"** → 不用，gRPC over HTTP/2 已最优
- **"什么阻碍 HTTP/3 部署"** → UDP 被防火墙封、CPU 开销
- **"HTTP/3 配置 Nginx"** → 1.25+ + listen 443 quic + Alt-Svc 头
