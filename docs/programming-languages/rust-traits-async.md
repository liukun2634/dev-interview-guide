---
title: Rust 进阶
---

# Rust 进阶（Result / Trait / async / Tokio）

<span class="dig-tag dig-tag--category">编程语言</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐⭐ 中高</span>

::: tip 💡 章节范围
本页覆盖 **Rust 高阶抽象**：错误处理（Result + ? + anyhow/thiserror）、Trait（接口 + 泛型 + Trait Object + Send/Sync）、async/await + Tokio。所有权基础见 [Rust 所有权](./rust-ownership)。
:::

## 错误处理 — Result + ?

### `Result<T, E>`

```rust
use std::fs::File;
use std::io::{self, Read};

fn read_file(path: &str) -> Result<String, io::Error> {
    let mut f = File::open(path)?;           // ★ ? 等价于 if err return Err
    let mut s = String::new();
    f.read_to_string(&mut s)?;
    Ok(s)
}

// 等价于
fn read_file_verbose(path: &str) -> Result<String, io::Error> {
    let mut f = match File::open(path) {
        Ok(f) => f,
        Err(e) => return Err(e),
    };
    // ...
    Ok(s)
}
```

### anyhow / thiserror（生产标准）

```rust
// 应用层：anyhow 简化错误
use anyhow::{Result, Context};

fn process() -> Result<()> {
    let data = std::fs::read_to_string("config.toml")
        .context("failed to read config")?;  // ★ 加上下文
    Ok(())
}

// 库层：thiserror 定义错误类型
use thiserror::Error;

#[derive(Error, Debug)]
pub enum MyError {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("parse error at line {line}")]
    Parse { line: usize },
}
```

---

## Trait — 接口 + 泛型

```rust
trait Animal {
    fn name(&self) -> String;
    fn sound(&self) -> String;

    // 默认实现
    fn introduce(&self) -> String {
        format!("I'm {}, I say {}", self.name(), self.sound())
    }
}

struct Dog { name: String }

impl Animal for Dog {
    fn name(&self) -> String { self.name.clone() }
    fn sound(&self) -> String { "Woof".to_string() }
}

// 泛型 + trait bound
fn greet<T: Animal>(a: &T) {
    println!("{}", a.introduce());
}

// 或用 impl Trait
fn greet2(a: &impl Animal) { ... }

// 多个 trait bound
fn print_clone<T: Animal + Clone + Debug>(a: T) { ... }

// where 子句更清晰
fn complex<T, U>(a: T, b: U)
where
    T: Animal + Clone,
    U: Debug + Send + Sync,
{ ... }
```

### Trait Object（动态分发）

```rust
// 类似多态
fn animals(list: Vec<Box<dyn Animal>>) {
    for a in &list {
        println!("{}", a.introduce());
    }
}

let zoo: Vec<Box<dyn Animal>> = vec![
    Box::new(Dog { name: "Rex".into() }),
    // Box::new(Cat { ... }),
];
animals(zoo);
```

#### 反例：为什么不是所有 Trait 都能写成 `dyn Trait`（对象安全 / `dyn` 兼容性）

Trait Object 底层是一对胖指针 `(data_ptr, vtable_ptr)`，vtable 的函数槽位必须在编译期固定，因此不满足对象安全（Rust 新版术语称 **dyn compatibility**）的 Trait 无法转为 `dyn Trait`：

```rust
// ❌ 反例：包含泛型方法或按值返回 Self，不是 dyn-compatible
trait BadStore {
    fn save<T: std::fmt::Debug>(&self, item: T); // 泛型方法：每个 T 都要单态化，无法放进固定 vtable
    fn duplicate(&self) -> Self;                 // 返回 Self：擦除类型后调用方不知道返回值大小
}

// fn use_store(s: &dyn BadStore) {} // ❌ 编译报错：the trait `BadStore` cannot be made into an object

// ✅ 改法 1：用具体类型/Trait Object 参数替代方法泛型，用 Box<dyn Trait> 替代返回 Self
trait DynStore {
    fn save_debug(&self, item: &dyn std::fmt::Debug);
    fn clone_box(&self) -> Box<dyn DynStore>;

    // ✅ 改法 2：把仅限具体类型调用的泛型辅助方法标上 `where Self: Sized`，将其排除在 vtable 之外
    fn save_typed<T: std::fmt::Debug>(&self, item: T)
    where
        Self: Sized,
    {
        self.save_debug(&item);
    }
}
```

> **选型边界**：如果实现类型集合是封闭且已知的（例如解析器 AST 或几种固定消息体），用 `enum` + `match` 比 `Box<dyn Trait>` 更快（静态分发、无堆分配且不受对象安全限制）；只有在插件/扩展点等开放集合场景才用 `dyn Trait`。

### 关键 Trait

| Trait | 作用 |
|-------|------|
| `Clone` / `Copy` | 复制 |
| `Debug` / `Display` | 格式化输出 |
| `PartialEq` / `Eq` | 相等比较 |
| `Iterator` | 迭代器 |
| `From` / `Into` | 类型转换 |
| `Drop` | 析构（类似 C++ ~T()）|
| **`Send`** | **能跨线程发送**（编译期检查）|
| **`Sync`** | **能跨线程共享引用** |

```rust
// Send + Sync 自动派生（auto trait）
struct ThreadSafe { x: i32, y: String }   // 自动 Send + Sync

struct ThreadUnsafe { x: Rc<i32> }         // Rc 非 Send + Sync
// → 编译器拒绝跨线程发送
```

---

## async/await + Tokio

### 基础

```rust
async fn fetch(url: &str) -> Result<String> {
    let resp = reqwest::get(url).await?;
    let body = resp.text().await?;
    Ok(body)
}

#[tokio::main]                              // ★ runtime macro
async fn main() {
    let body = fetch("https://example.com").await.unwrap();
    println!("{}", body);
}
```

### 并发执行

```rust
use futures::future::join_all;

let urls = vec!["a", "b", "c"];

// 顺序执行
for url in &urls {
    fetch(url).await?;                      // 串行
}

// 并发执行
let tasks: Vec<_> = urls.iter().map(|u| fetch(u)).collect();
let results = join_all(tasks).await;         // ★ 并发

// 或用 tokio::join!（编译期已知数量）
let (a, b, c) = tokio::join!(
    fetch("a"),
    fetch("b"),
    fetch("c"),
);
```

### Select 多路

```rust
use tokio::select;

select! {
    a = fetch("a") => println!("{:?}", a),
    b = fetch("b") => println!("{:?}", b),
    _ = tokio::time::sleep(Duration::from_secs(1)) => println!("timeout"),
}
```

#### 反例：`tokio::select!` 的取消安全（Cancellation Safety）陷阱

Rust 的 `Future` 是惰性状态机——**当 `select!` 中任意分支率先就绪时，其余未完成的分支会被直接 `drop`**，执行流永久停在上一次 `.await` 挂起点。如果被丢弃的 Future 已经消费了一部分外部 I/O 状态，就会出现半完成状态损坏：

```rust
use bytes::BytesMut;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

// ❌ 反例：在循环的 select! 内直接调用非取消安全的 read_exact
async fn broken_loop(mut stream: TcpStream, mut rx: mpsc::Receiver<Vec<u8>>) -> std::io::Result<()> {
    loop {
        let mut header = [0u8; 4]; // 局部缓冲每次重开
        tokio::select! {
            // 若底层已读出 2 字节、等待后 2 字节时，rx.recv() 先触发：
            // read_exact 的 Future 被 drop，已读出的 2 字节随之永久丢失 → 后续 TCP 帧边界全部错位！
            res = stream.read_exact(&mut header) => {
                res?;
                // 处理 4 字节帧头...
            }
            Some(msg) = rx.recv() => {
                stream.write_all(&msg).await?;
            }
        }
    }
}

// ✅ 修复：使用取消安全的 read_buf，并把累积缓冲 buf 放在循环外持久保存
async fn cancel_safe_loop(mut stream: TcpStream, mut rx: mpsc::Receiver<Vec<u8>>) -> std::io::Result<()> {
    let mut buf = BytesMut::with_capacity(4096);
    loop {
        tokio::select! {
            // read_buf 是 cancel-safe：若本次未就绪就被取消，不会丢失已读入 buf 的历史字节
            n = stream.read_buf(&mut buf) => {
                if n? == 0 { break; }
                while buf.len() >= 4 {
                    let header = buf.split_to(4);
                    // 按完整 4 字节帧头安全解析...
                    let _ = header;
                }
            }
            Some(msg) = rx.recv() => {
                stream.write_all(&msg).await?;
            }
        }
    }
    Ok(())
}
```

> **排查清单**：凡是写进 `loop { tokio::select! { ... } }` 的分支，都先核对文档中的 **Cancel safety** 说明。`mpsc::Receiver::recv`、`AsyncReadExt::read_buf`（配合外部缓冲）和 `Framed::next` 是取消安全的；而 `read_exact`、`read_line`、多步 `.await` 自定义 `async fn` 默认不是——若必须复用后者，应在循环外用 `tokio::pin!` 固定 Future，跨轮次继续 poll 而非每次重建丢弃。

### Tokio runtime 类型

| Runtime | 用途 |
|---------|------|
| `#[tokio::main]` | 多线程 runtime（默认 = CPU 核数）|
| `#[tokio::main(flavor = "current_thread")]` | 单线程 runtime |
| `tokio::spawn(async {})` | spawn task（必须在 runtime 内）|

::: warning ⚠️ Rust async 的真实痛点与边界（vs Go）

> ① **runtime 不是标准库**——必须选 Tokio（事实标准）/ smol 等异步运行时，且生态高度绑定 Tokio。
> ② **同步阻塞会饿死执行器线程（并非语法不能调同步函数）**——Rust `async fn` 语法上**完全可以直接调用同步函数**（如内存计算、JSON 解析）；真正的问题是在 `async fn` 中调用**同步阻塞操作**（如 `std::thread::sleep`、`std::fs::read`、跨 `.await` 持 `std::sync::Mutex` 或长耗时 CPU 计算）会卡住 Tokio worker 线程，饿死同线程上的其他任务。解决方式是改用异步原语（`tokio::time::sleep` / `tokio::fs`）或把阻塞/重计算卸载到 **`tokio::task::spawn_blocking`**（`block_in_place` 仅在多线程 runtime 且数据无法满足 `'static` 约束时谨慎使用，单线程 runtime 下调用会 panic）。反向的“函数着色”则是：同步函数不能直接 `.await`，必须经由 runtime 的 `block_on` 桥接。
> ③ **async fn in trait** 1.75 稳定了静态分发用法，但 `dyn Trait` 异步动态分发仍常需 `#[async_trait]` 或显式 `Pin<Box<dyn Future>>`。
> ④ **生命周期 + `Send` 边界 + 取消安全** 调试门槛明显高于 Go 的有栈协程。

:::

---

