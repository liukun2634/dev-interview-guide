---
title: Python 并发
---

# Python 并发（GIL / asyncio / Free-Threaded）

<span class="dig-tag dig-tag--category">编程语言</span> <span class="dig-tag dig-tag--medium">中等</span> <span class="dig-tag dig-tag--hot">高频</span>

::: tip 💡 章节范围
本页覆盖 **Python 并发模型与底层机制**：GIL 字节码切换与释锁条件、Free-Threaded Python（PEP 703，3.13–3.14 No-GIL 架构与代价）、`threading` / `multiprocessing` / `asyncio` 选型边界、Event Loop 调度与 `TaskGroup` 取消语义。语法基础见 [Python 基础](./python-fundamentals)。
:::

## GIL 与 Free-Threaded {#gil-与-free-threaded-2026-必背-top-题}

### GIL 的本质与切换机制

**GIL（Global Interpreter Lock）** 是标准 CPython 解释器中的全局互斥锁：**任意时刻只允许 1 个 OS 线程执行 Python 字节码**。它存在的核心原因不是解释器不会调度线程，而是 CPython 长期以**非原子引用计数（`ob_refcnt`）**管理所有对象内存——若为每个对象加细粒度锁，单线程性能与 C 扩展编写复杂度会急剧恶化。

**GIL 如何切换（eval-breaker 机制）**：
- CPython 3.2+ 摒弃了早期“每 100 条字节码强行切换”的策略，改为基于时间间隔（`sys.getswitchinterval()` 默认 **5ms**）：等待线程超时后设置 `gil_drop_request` 标志；持有 GIL 的线程在字节码主循环的 **eval-breaker 检查点**（函数调用、循环回边等）发现标志后主动释放 GIL 并通知条件变量。
- **多核争抢退化（GIL Battle）**：多核 CPU 上运行多个纯 Python 计算线程时，操作系统会把它们同时调度到不同核心，导致反复唤醒、争抢条件变量与缓存行抖动，总耗时常常**慢于单线程**。
- **何时主动释放 GIL**：
  1. **阻塞 I/O 系统调用**：socket 读写、文件 I/O、`time.sleep()` 在进入内核前都会释放 GIL；
  2. **原生扩展释锁区**：NumPy、OpenCV、Pillow、zlib、OpenSSL 及 Rust PyO3（`py.allow_threads`）在 C/C++/Rust 纯计算区通过 `Py_BEGIN_ALLOW_THREADS` 释放 GIL，可实现真正多核并行。

### Free-Threaded Python（PEP 703，Python 3.13–3.14）

**Python 3.13** 首次引入实验性 Free-Threaded（No-GIL）构建（可执行文件带 `t` 后缀，如 `python3.13t`），**Python 3.14** 起进入官方受支持（supported，仍为可选构建）阶段。

移除 GIL 并非简单删掉一把锁，而是四项底层机制协同改造的结果：

| 底层机制 | 解决什么问题 | 代价与边界 |
|---------|------------|-----------|
| **Biased Reference Counting（偏向引用计数）** | 避免单线程频繁原子操作 `ob_refcnt`：对象归属线程修改本地非原子计数，跨线程修改走原子共享计数 | 增加对象头元信息与跨线程回收合并成本 |
| **Immortal Objects（永生对象，PEP 683）** | `None`、`True`、小整数、静态类型对象跳过引用计数增减，消除全局热点缓存行争用 | 少量固定内存常驻 |
| **mimalloc 分配器 + 容器临界区锁** | 替代原依赖 GIL 的 `pymalloc`，为 `list`/`dict` 等内置容器提供对象级细粒度锁（critical sections） | 细粒度加锁带来一定单线程执行开销（3.14 较 3.13 显著收窄） |
| **Stop-The-World 循环 GC** | 保证无 GIL 时循环引用垃圾回收遍历对象图的一致性 | 周期 GC 阶段仍存在短暂停顿 |

```bash
# 使用 uv 安装并运行 Free-Threaded Python（3.13t / 3.14t）
uv python install 3.14t
uv run --python 3.14t python -c "import sys; print(sys._is_gil_enabled())"  # False
```

::: warning ⚠️ Free-Threaded 生产落地边界
1. **C 扩展回退机制**：导入未声明 `Py_MOD_GIL_NOT_USED` 的旧 C 扩展时，解释器会自动重新启用 GIL 并打印告警（可用 `PYTHON_GIL=0` 或 `-X gil=0` 强制压测，但旧扩展可能崩溃）。
2. **隐性线程安全假设失效**：传统 GIL 下 `d[k] = v`、`cnt += 1` 虽不绝对安全，但很多竞态被字节码串行掩盖；No-GIL 下所有跨线程共享可变状态必须显式使用 `threading.Lock` 或 `queue.Queue`。
3. **收益取决于负载**：多线程纯 Python CPU 密集型任务可随核数扩展；而以网络 I/O 为主的 `asyncio` 服务本就单线程事件循环，切换 No-GIL 几乎无收益，反而可能承担单线程额外开销。
:::

---

## 四种并发模型深度对比与选型

```mermaid
flowchart TD
    Start["确定业务瓶颈类型"] --> Q1{"是否 CPU 密集?"}
    Q1 -->|"否 (网络/磁盘 I/O 密集)"| Q2{"并发连接数 > 数百<br/>且依赖支持 async 驱动?"}
    Q2 -->|"是"| Async["asyncio 单线程事件循环<br/>极低内存占用, 需防阻塞调用"]
    Q2 -->|"否 (阻塞 SDK / 中低并发)"| ThreadIO["threading / ThreadPoolExecutor<br/>I/O 等待释放 GIL, 代码心智低"]

    Q1 -->|"是"| Q3{"热路径是否由释放 GIL 的<br/>C/Rust 扩展执行 (NumPy 等)?"}
    Q3 -->|"是"| ThreadNative["threading + 原生扩展<br/>共享内存零序列化, 真正多核"]
    Q3 -->|"否 (纯 Python 计算)"| Q4{"可部署 3.14t 且所有<br/>C 扩展兼容 No-GIL?"}
    Q4 -->|"是"| FreeThread["Free-Threaded threading<br/>共享内存多核并行, 需显式加锁"]
    Q4 -->|"否 (标准 CPython)"| MultiProc["multiprocessing / ProcessPoolExecutor<br/>独立进程与 GIL, 注意 fork/pickle 成本"]
```

| 维度 | `threading`（标准 GIL） | `threading`（Free-Threaded） | `multiprocessing` | `asyncio` |
|------|------------------------|-----------------------------|-------------------|-----------|
| 调度方式 | OS 抢占式 | OS 抢占式 | OS 抢占式（多进程） | 用户态协作式（`await` 让权） |
| 纯 Python 多核并行 | 否（受 GIL 串行） | **是** | **是**（每进程独立 GIL） | 否（单线程） |
| 单并发内存成本 | ~MB 级线程栈 | ~MB 级线程栈 | **高**（独立解释器进程） | **极低**（KB 级协程帧） |
| 数据共享与通信 | 共享堆内存 | 共享堆内存（需显式锁） | 管道/Queue（`pickle` 序列化）或 `shared_memory` | 同线程共享，无数据竞争但有 `await` 重入风险 |
| 典型陷阱 | CPU 密集越开越慢 | 第三方扩展未适配、隐性竞态 | `fork` 继承父进程锁死锁、大对象序列化慢 | 误调同步 I/O 饿死整个 Event Loop |

**`multiprocessing` 启动模式坑（Linux 生产高发）**：
- `fork` 会原样复制父进程地址空间；若父进程已启动多线程（如日志线程、gRPC、数据库连接池），子进程只会保留调用 `fork` 的那一条线程，其他线程持有的互斥锁**永远无人释放**，直接死锁。
- Python 3.12+ 在多线程环境 `fork` 会发出 `DeprecationWarning`，**Python 3.14 在非 macOS 的 POSIX 平台将默认启动方式从 `fork` 改为 `forkserver`**。跨进程传递大数组优先用 `multiprocessing.shared_memory` 避免 `pickle` 拷贝。

---

## asyncio — 异步 IO 核心

### Event Loop 协作式调度原理

`asyncio` 是**单线程 + OS I/O 多路复用（Linux `epoll` / macOS `kqueue` / Windows `IOCP`）+ 协作式协程**：协程只有在 `await` 挂起点才把控制权交回 Event Loop，因此一段同步阻塞调用会立即冻结同线程内全部其他 Task。

```mermaid
flowchart LR
    subgraph Loop["Event Loop（单线程主循环）"]
        Ready["Ready Queue<br/>就绪协程回调队列"] -->|"取出执行"| Run["运行当前 Task<br/>直到遇到 await"]
        Run -->|"await 网络/文件 I/O"| Sel["注册 fd 到 Selector<br/>(epoll / kqueue / IOCP)"]
        Run -->|"await asyncio.sleep"| Timer["最小堆定时队列<br/>(Scheduled Heap)"]
        Sel -->|"I/O 就绪事件"| Ready
        Timer -->|"定时到期"| Ready
    end

    Run -->|"误调 time.sleep / requests"| Freeze["阻塞整个主循环<br/>所有 Task 饥饿超时"]
    Run -->|"await asyncio.to_thread(fn)"| Pool["后台线程池执行同步函数<br/>完成后 call_soon_threadsafe 唤醒"]
    Pool -->|"结果就绪"| Ready
```

### 结构化并发：TaskGroup vs `gather`

Python 3.11 引入 `asyncio.TaskGroup` 与 `asyncio.timeout`，解决了早期 `asyncio.gather` 在异常传播与孤儿任务清理上的结构性缺陷。

```python
import asyncio

async def fetch(name: str, delay: float) -> str:
    await asyncio.sleep(delay)
    return f"{name}:ok"

async def main() -> None:
    sem = asyncio.Semaphore(10)  # 限制对下游的最大并发度

    async def bounded_fetch(name: str, delay: float) -> str:
        async with sem:
            return await fetch(name, delay)

    # 结构化并发：离开 async with 时所有子任务必然已结束或被取消
    async with asyncio.timeout(5.0):
        async with asyncio.TaskGroup() as tg:
            t1 = tg.create_task(bounded_fetch("A", 0.5))
            t2 = tg.create_task(bounded_fetch("B", 0.8))

    print(t1.result(), t2.result())
```

| 对比维度 | `asyncio.gather(...)` | `asyncio.TaskGroup`（3.11+） |
|---------|-----------------------|------------------------------|
| 单个任务抛异常 | 默认不取消其余任务，容易留下后台孤儿任务继续写库 | **自动取消组内全部未完成任务**并等待其清理退出 |
| 多异常汇总 | 只抛出第一个异常，吞掉后续失败 | 统一抛出 `ExceptionGroup`，配合 `except*` 分类处理 |
| 动态追加任务 | 调用时必须一次性传齐 | 在 `async with` 块内可动态 `tg.create_task()` |

### 取消语义与 `CancelledError` 陷阱

取消是 `asyncio` 生产故障的头号来源：调用 `task.cancel()` 不会立刻杀掉协程，而是安排在下一次 `await` 恢复点向协程内注入 `asyncio.CancelledError`。

```python
# ❌ 陷阱 1：吞掉 CancelledError，导致 asyncio.timeout / TaskGroup 卡死无法退出
async def broken_worker() -> None:
    while True:
        try:
            await do_work()
        except BaseException:        # CancelledError 继承自 BaseException！
            log.warning("ignored")   # 吞掉取消信号，任务变成僵尸死循环

# ✅ 正确：仅在需要清理时捕获 CancelledError，清理完毕必须重新 raise
async def safe_worker() -> None:
    try:
        await do_work()
    except asyncio.CancelledError:
        await flush_metrics()        # 注意清理本身应设超时，防止清理阶段永久阻塞
        raise                        # 必须重新抛出，保持取消传播完整
```

- **保留后台任务强引用**：仅调用 `asyncio.create_task(bg())` 而不保存返回值时，Event Loop 只持有弱引用，GC 可能在任务执行一半时直接销毁它！必须存入 `background_tasks: set[asyncio.Task]` 并绑定 `task.add_done_callback(background_tasks.discard)`。
- **阻塞调用治理**：同步数据库驱动（如 `psycopg2`）、同步 HTTP（`requests`）、重 JSON 解析/正则都会卡死 Event Loop。I/O 阻塞函数用 `await asyncio.to_thread(fn, ...)` 下沉到默认线程池；CPU 密集计算下沉到 `loop.run_in_executor(process_pool, fn, ...)`。

---

## 常见失效场景与排障

| 失效现象 | 典型根因 | 定位与修复 |
|---------|---------|-----------|
| `asyncio` 接口 P99 偶发飙升到数秒，CPU 并不满 | 某条路径误调了同步 `requests` / 文件读写 / 大对象序列化，卡住 Event Loop | 开发/预发开启 `PYTHONASYNCIODEBUG=1`（默认对 >100ms 回调告警），改异步驱动或 `to_thread` |
| 后台 `create_task` 偶发莫名消失且无异常日志 | 未持有返回的 `Task` 强引用，中途被 GC 回收 | 用全局 `set` 保存 Task 并在 done callback 中移除，同时检查 `task.exception()` |
| `asyncio.timeout` 触发后接口仍卡住不返回 | 业务代码用 `except BaseException:` 吞掉了 `CancelledError`，或在 `finally` 中同步阻塞 | 只捕 `Exception`；捕获 `CancelledError` 清理后必须 `raise` |
| 多线程纯 Python 服务在 8 核机器上反而比单线程慢 | 标准 CPython 的 GIL Battle（多核条件变量争抢与缓存抖动） | 改用 `ProcessPoolExecutor`、迁移热路径到原生扩展，或验证 Python 3.14t No-GIL 构建 |
| `multiprocessing` 子进程卡死无输出 | 多线程父进程使用 `fork` 继承了已被持有的底层锁 | 显式设置 `multiprocessing.set_start_method("spawn")` 或 `"forkserver"` |


