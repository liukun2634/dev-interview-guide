---
title: 计算机网络
---

# 计算机网络

这一章按协议栈分层组织，从网络模型基础到应用层协议逐层递进。每一节都给出核心原理和面试常问。

## 怎么使用这一章

1. 先看网络模型，建立分层思维。
2. 再看传输层（TCP/UDP）和应用层（HTTP/HTTPS、HTTP/3 与 QUIC、DNS），掌握最高频的面试知识点。
3. 最后看 WebSocket、网络安全、CDN 与网络故障排查工具链，把协议原理落到线上排障。

## 分类地图

| 类别 | 概念 | 核心内容 | 面试频率 |
|------|------|------|------|
| [网络模型](./network-model) | OSI 七层 vs TCP/IP 四层 | 每层职责与常见协议 | 中 |
| [TCP 与 UDP](./tcp-udp) | 传输层核心协议 | 三次握手、四次挥手、可靠传输 | 高 |
| [HTTP 与 HTTPS](./http-https) | 应用层最重要的协议 | HTTP 版本演进、TLS 握手、缓存机制 | 高 |
| [HTTP/3 与 QUIC](./http3-quic) | 基于 UDP 的新一代传输与应用协议 | QUIC 解决 TCP 队头阻塞、TLS 1.3 集成、0-RTT、连接迁移 | 高 |
| [DNS](./dns) | 域名解析系统 | 解析流程、递归 vs 迭代、DNS 缓存 | 中 |
| [WebSocket](./websocket) | 全双工通信协议 | 握手升级、vs 轮询/SSE、心跳保活 | 中 |
| [gRPC 与 Protobuf](./grpc-protobuf) | 基于 HTTP/2 的高性能 RPC 协议 | HTTP/2 帧映射、四种流模式、Varint/ZigZag、K8s L7 负载均衡 | 高 |
| [网络安全](./network-security) | 常见攻击与防御 | TLS/SSL、XSS、CSRF、中间人攻击 | 高 |
| [CDN 与负载均衡](./cdn-load-balancing) | 网络架构优化 | CDN 回源、负载均衡算法 | 中 |
| [网络故障排查](./network-troubleshooting) | 线上网络慢/不通的排查工具链 | ping/mtr、ss/nc、curl --trace、tcpdump/Wireshark 抓包 | 高 |

## 反例自测入口

读完任意专题后，试着脱离正文回答下面 5 个高频线上问题——答不上来的地方直接点进对应页面精读：

- **K8s 扩了 10 个 Pod，gRPC 流量仍全打在 1 台上**：为什么基于 L4 的 ClusterIP 会让长连接 HTTP/2 负载均衡彻底失效？ → [gRPC 与 Protobuf](./grpc-protobuf)
- **服务端出现上万 `CLOSE_WAIT` 却不是 `TIME_WAIT`**：两者分别对应谁的责任？为什么 `CLOSE_WAIT` 往往指向代码连接泄漏？ → [TCP 与 UDP](./tcp-udp)
- **升级 HTTP/2 后弱网丢包反而更卡**：应用层多路复用为何仍会被传输层 TCP 队头阻塞拖住？QUIC 怎么解决？ → [HTTP/3 与 QUIC](./http3-quic)
- **Protobuf 里一个 `int32` 存 `-1` 占了 10 字节**：Varint 补码与 ZigZag 编码差异在哪里？为什么删除字段必须加 `reserved`？ → [gRPC 与 Protobuf](./grpc-protobuf)
- **`ping` 通但 `curl` 超时，或偶发 3 秒建连抖动**：如何用 `ss`、`mtr`、`curl --trace` 和 `tcpdump` 定位 SYN 队列溢出或 DNS 退避？ → [网络故障排查](./network-troubleshooting)

## 建议顺序

1. 先看 [网络模型](./network-model)，建立协议栈的分层思维。
2. 再看 [TCP 与 UDP](./tcp-udp)，掌握传输层核心机制与状态机。
3. 然后看 [HTTP 与 HTTPS](./http-https)、[HTTP/3 与 QUIC](./http3-quic) 与 [gRPC 与 Protobuf](./grpc-protobuf)，打通现代 Web 与微服务通信协议。
4. 再看 [DNS](./dns) 和 [网络安全](./network-security)。
5. 最后看 [WebSocket](./websocket)、[CDN 与负载均衡](./cdn-load-balancing) 和 [网络故障排查](./network-troubleshooting)，把协议知识串成线上定位能力。
