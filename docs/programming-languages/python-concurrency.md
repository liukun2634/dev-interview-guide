---
title: Python 并发
---

# Python 并发（GIL / asyncio / Free-Threaded）

<span class="dig-tag dig-tag--category">编程语言</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 中等</span> <span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 章节范围
本页覆盖 **Python 并发模型**：GIL 原理、Python 3.13 Free-Threaded（首次正式可关 GIL）、asyncio + await + TaskGroup（3.11+）、IO 密集 vs CPU 密集选型、multiprocessing。语法基础见 [Python 基础](./python-fundamentals)。
:::

## GIL 与 Free-Threaded（2026 必背 Top 题）

### GIL（Global Interpreter Lock）是什么

**GIL** = CPython 全局互斥锁——**任何时刻只允许 1 个 OS 线程执行 Python 字节码**。

```text
4 核 CPU + 4 个执行纯 Python 字节码的线程（标准 GIL 构建）

❌ 表现：
   同一时刻只有 1 个线程持有 GIL 执行 Python 字节码
   其他 3 个线程排队等待 GIL
   → 纯 Python 计算密集型任务开多线程通常无法提速，反而引入切换开销

✅ 但以下两类场景多线程依然有效：
   1. I/O 密集型：等待网络/磁盘 I/O 时会释放 GIL
   2. 释放 GIL 的原生扩展：NumPy / OpenCV / Pillow / 加密库等在 C/C++/Rust 层执行计算时可主动释放 GIL，实现真正多核并行
```

### GIL 的影响

| 任务类型 | 标准 CPython 多线程效果 | 替代 / 演进方案 |
|----------|-----------|---------|
| **纯 Python CPU 密集**（循环计算、对象解析）| **受 GIL 串行化限制**，多核难以加速 | `multiprocessing` / `ProcessPoolExecutor`、Cython / PyO3（Rust）扩展、或使用 Python 3.13+/3.14 free-threaded 构建 |
| **原生扩展 CPU 密集**（NumPy 矩阵运算、OpenCV、加解密）| **可实现多核并行**（底层 C/C++/Rust 代码主动释放 GIL） | 结合线程池或原生库内部并行 |
| **IO 密集**（网络 / 文件）| **有效**（IO 等待时让出 GIL）| 也可用 `asyncio` |
| **混合** | 视纯 Python 占比与扩展释锁比例而定 | 压测剖析后选型 |

### Python 3.13+ Free-Threaded — 移除 GIL 的演进

**Python 3.13（2024.10）实验性引入 Free-Threaded（No-GIL）构建**，并在 **Python 3.14** 起进入受支持（supported，仍为可选构建）阶段：

```bash
# 编译时启用
./configure --disable-gil
make
python3.13t                    # ★ 带 't' 后缀的可执行文件为 Free-Threaded 构建

# 或通过 uv / pyenv 安装 free-threaded 版本
pyenv install 3.13.0t
```

```python
# 运行时确认
import sys
print(sys._is_gil_enabled())   # False = Free-Threaded
```

**不同负载下的性能特征**（具体收益须按目标业务基准测试验证，而非套用固定倍数）：

| 场景 | 标准 GIL 构建 | Free-Threaded 构建 |
|------|----------|----------------|
| 多线程纯 Python CPU 密集 | 受 GIL 限制，难以随核数扩展 | 摆脱 GIL 串行化，可利用多核并行（受锁竞争、内存带宽与分配器影响） |
| `asyncio` Web 服务（I/O 为主） | 单线程事件循环，通常不受 GIL 制约 | 差异不大，瓶颈仍在网络/数据库 I/O |
| 单线程纯 Python 执行 | 无额外原子引用计数与细粒度锁成本 | 存在一定单线程额外开销（随版本持续优化） |

::: warning ⚠️ Free-Threaded 当前限制

> ① **生态适配中**：主流科学计算库正逐步跟进，但仍有不少 C 扩展默认声明需要 GIL（导入时会自动重新启用 GIL，除非显式关闭）
> ② **单线程性能存在开销**：引用计数无锁/原子化与对象内部加锁带来一定单线程成本
> ③ **GC 与线程安全行为变化**：无 GIL 后不再有“单条字节码天然原子”的隐性保护，业务共享数据结构需显式加锁
> ④ **按版本演进评估**：Python 3.13 为实验阶段，3.14 起正式进入受支持的可选构建阶段，生产落地前需核对全部依赖轮子与压测数据

:::

---

## asyncio — 异步 IO 核心

### asyncio 不是多线程

```text
asyncio = 单线程 + 协作式多任务（cooperative multitasking）

  ┌──────────────────────────────────────┐
  │  Event Loop（单线程）                  │
  │                                        │
  │  Task 1: ─── await sleep(2) ─────     │
  │                  ↓ 让出                │
  │  Task 2:        ─── 执行 ──── await db │
  │                                  ↓     │
  │  Task 3:                       ─── 执行 │
  └──────────────────────────────────────┘

  GIL 不影响——本就单线程
```

### 基础语法

```python
import asyncio

async def fetch(url: str) -> str:
    print(f"start {url}")
    await asyncio.sleep(2)            # ★ 非阻塞睡眠
    print(f"done {url}")
    return f"data from {url}"

# ❌ 同步顺序执行: 4 秒
async def main_seq():
    a = await fetch("A")
    b = await fetch("B")

# ✅ 并发执行: 2 秒
async def main_concurrent():
    results = await asyncio.gather(
        fetch("A"),
        fetch("B"),
    )

# 运行
asyncio.run(main_concurrent())
```

### asyncio 关键 API

```python
# 创建任务（立即执行）
task = asyncio.create_task(fetch("A"))

# 等待多个
results = await asyncio.gather(t1, t2, t3)

# 超时控制
async with asyncio.timeout(5):       # Python 3.11+
    await long_operation()

# 取消任务
task.cancel()
try:
    await task
except asyncio.CancelledError:
    pass

# 信号量（限流）
sem = asyncio.Semaphore(10)
async def limited_fetch(url):
    async with sem:                   # 最多 10 并发
        return await fetch(url)
```

### TaskGroup（Python 3.11+，必背）

```python
# ✅ 结构化并发（异常自动传播 + 自动取消其他任务）
async def main():
    async with asyncio.TaskGroup() as tg:
        t1 = tg.create_task(fetch("A"))
        t2 = tg.create_task(fetch("B"))
        t3 = tg.create_task(fetch("C"))
    # 离开 with 时所有任务必完成
    # 任一异常 → 其他自动取消 + 抛出 ExceptionGroup
    print(t1.result(), t2.result(), t3.result())
```

**比 gather() 强在**：异常处理更安全 + 结构化生命周期。

### asyncio 常见陷阱

```python
# ❌ 阻塞调用阻塞整个 Event Loop
async def bad():
    time.sleep(2)                     # ★ 同步 sleep 阻塞 loop！其他 task 都等
    requests.get("...")               # ★ 同步 HTTP 阻塞！

# ✅ 用异步库
async def good():
    await asyncio.sleep(2)
    async with httpx.AsyncClient() as c:
        await c.get("...")

# ✅ 同步代码用 to_thread 跑
async def callBlocking():
    result = await asyncio.to_thread(blocking_function, arg1)
```

---

