---
title: C++ STL 与现代特性
---

# C++ STL 与现代特性（容器 / Lambda / C++20 / C++23）

<span class="dig-tag dig-tag--category">编程语言</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 中等</span>

::: tip 💡 章节范围
本页覆盖 **C++ 标准库与新版语言特性**：STL 容器（vector/map/unordered_map/set + emplace 等性能要点）、Ranges（C++20）、Lambda 与函数式、C++20 关键特性（Concepts / Coroutines / Modules / format / Ranges）、C++23 新特性（std::expected / std::print / 多维下标）。内存管理见 [C++ 内存管理](./cpp-memory-management)。
:::

## STL 必知必会

### 5 大容器类型

| 类型 | 代表 | 底层 | 复杂度 |
|------|------|------|--------|
| **顺序容器** | `vector` / `array` / `deque` / `list` | 动态数组 / 双端队列 / 链表 | vector 尾部 push O(1)，中间插 O(n) |
| **关联容器** | `set` / `map` / `multiset` / `multimap` | **红黑树** | 查/插/删 O(log n) |
| **无序关联** | `unordered_set` / `unordered_map` | **哈希表** | 平均 O(1)，最坏 O(n) |
| **容器适配器** | `stack` / `queue` / `priority_queue` | 基于其他容器 | - |
| **视图容器** | `std::span`（C++20）/ `std::mdspan`（**C++23**） | 非拥有视图（指向已有连续内存）| 构造与切片 O(1) |

### vector 关键性能

```cpp
struct User {
    std::string name;
    int age;
    User(std::string n, int a) : name(std::move(n)), age(a) {}
};

std::vector<int> nums;
nums.reserve(1000);                 // ★ 预分配，避免反复 realloc 与元素搬移
for (int i = 0; i < 1000; ++i) {
    nums.push_back(i);              // 对 int 等平凡类型，emplace_back(i) 与 push_back(i) 成本等价
}

std::vector<User> users;
users.reserve(100);
users.push_back(User{"Alice", 30}); // 先构造临时 User，再 move 进 vector 并析构临时对象
users.emplace_back("Bob", 25);      // ★ 直接把构造参数转发到 vector 内存中原地构造，省去临时对象
```

::: tip 💡 `emplace_back` vs `push_back` 的真实边界
- **何时有收益**：向容器传入的是**构造参数**（而非已构造好的对象），且元素是构造/移动有成本的非平凡类型（如包含 `std::string`、`std::vector` 的结构体）时，`emplace_back(args...)` 原地构造可省去一次临时对象的构造、移动与析构。
- **何时没有额外收益**：对 `int`、`double`、指针等平凡类型，或者传入的本来就是已有对象 `v.emplace_back(existingUser)` 时，`emplace_back` 与 `push_back` 生成的代码并无本质差异，**不必然少一次构造**。
- **注意陷阱**：`emplace_back` 可以调用 `explicit` 构造函数（例如向 `vector<vector<int>>` 调用 `emplace_back(100)` 会隐式构造一个含 100 个元素的内层 vector，而 `push_back(100)` 会被编译器拒绝），因此传参语义不明时反而应优先 `push_back`。
:::

### unordered_map vs map（C++ 版"HashMap vs TreeMap"）

| 维度 | `std::map` | `std::unordered_map` |
|------|-----------|---------------------|
| **底层** | 红黑树 | 哈希表 |
| **有序** | ✅ key 升序 | ❌ |
| **查询** | O(log n) | 平均 O(1) |
| **内存** | 较低 | 较高（哈希桶 + 链表）|
| **稳定性** | 迭代器稳定 | rehash 后失效 |
| **选型** | 需要有序 / 范围查询 | 纯 KV 高频查 |

### Ranges（C++20，必学）

**STL 算法 + 管道操作，类 Python / Rust iterator**：

```cpp
#include <ranges>
#include <vector>

std::vector<int> v = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10};

// ✨ 函数式管道（取偶数 → 平方 → 取前 3 个）
auto result = v
    | std::views::filter([](int x) { return x % 2 == 0; })
    | std::views::transform([](int x) { return x * x; })
    | std::views::take(3);

for (int x : result) {
    std::cout << x << " ";          // 4 16 36
}
```

**Ranges 优势**：
- ✅ **lazy evaluation**（仅最终遍历时计算）
- ✅ 类型安全 + 编译期错误清晰
- ✅ 替代繁琐的 `begin()/end()` 二参数 API

---

## Lambda 与函数式

```cpp
// 基础
auto add = [](int a, int b) { return a + b; };

// 捕获
int x = 10;
auto by_value   = [x]() { return x; };       // 按值捕获
auto by_ref     = [&x]() { return x; };       // 按引用捕获
auto by_all_val = [=]() { return x; };        // 全部按值
auto by_all_ref = [&]() { return x; };        // 全部按引用
auto init       = [y = 100]() { return y; };  // C++14 init capture

// 泛型 lambda（C++14）
auto generic = [](auto a, auto b) { return a + b; };
generic(1, 2);          // 推导 int
generic(1.5, 2.5);      // 推导 double

// 模板 lambda（C++20）
auto typed = []<typename T>(T a, T b) { return a + b; };
```

::: warning ⚠️ Lambda 按引用捕获悬挂引用

> Lambda 异步执行时如果按引用捕获了局部变量，**变量销毁后 lambda 才执行 → 悬挂引用**：
>
> ```cpp
> void bad() {
>     int x = 10;
>     std::thread t([&x]() {
>         std::cout << x;          // ★ 可能在 x 销毁后访问
>     });
>     t.detach();
> }
> ```
>
> 修复：按值捕获，或用 `std::shared_ptr` 共享所有权。

:::

---

## C++20 重要特性 {#c-20-重要特性-必背}

### 1. Concepts — 替代 SFINAE

```cpp
// ❌ C++17 之前：SFINAE 模板技巧（晦涩）
template<typename T,
         typename = std::enable_if_t<std::is_integral_v<T>>>
T add(T a, T b) { return a + b; }

// ✅ C++20 Concepts：可读性飞跃
template<std::integral T>
T add(T a, T b) { return a + b; }

// 或用 requires 子句
template<typename T>
requires std::integral<T> && (sizeof(T) >= 4)
T add(T a, T b) { return a + b; }

// 编译错误信息清晰
add("hello", "world");  // ❌ 报错: 'const char*' does not satisfy 'integral'
```

### 2. Coroutines（协程）

**C++20 提供协程关键字**（`co_await` / `co_yield` / `co_return`），但**标准库支持有限**——通常配合 **cppcoro / Boost.Asio** 用：

```cpp
#include <coroutine>

// 简化生成器示例（实际需自定义 promise_type）
generator<int> fib() {
    int a = 0, b = 1;
    while (true) {
        co_yield a;          // ★ 暂停 + 返回 a
        auto tmp = a;
        a = b;
        b = tmp + b;
    }
}

for (int n : fib() | std::views::take(10)) {
    std::cout << n << " ";   // 0 1 1 2 3 5 8 13 21 34
}
```

**适用场景**：异步 I/O、生成器、协作多任务（替代回调地狱）。

### 3. Modules — 替代 `#include`

```cpp
// math.cppm（模块接口文件）
export module math;
export int add(int a, int b) { return a + b; }
export double pi = 3.14159;

// main.cpp
import math;
int main() {
    std::cout << add(1, 2);
    std::cout << pi;
}
```

**优势**：
- ✅ 避免每个翻译单元重复词法/语法解析大型头文件，在头文件密集型工程中通常能显著缩短全量与增量构建时间（实际幅度取决于模块边界划分与依赖图）
- ✅ 真正隔离（不污染宏命名空间）
- ⚠️ **生态尚未成熟**（构建系统与第三方库适配仍在推进）

### 4. std::format — 类 Python f-string

```cpp
#include <format>

auto s = std::format("Hello, {}! You are {} years old.", "Alice", 30);

// 格式化数字
std::format("{:.2f}", 3.14159);          // "3.14"
std::format("{:>10}", "right");          // 右对齐
std::format("{:0>5}", 42);                // "00042"
```

替代 `printf` / `iostream`，**类型安全 + 编译期检查**。

### 5. Ranges（前面已讲）

---

## C++23 关键新特性

### std::expected — 显式值/错误返回（C++23）

```cpp
#include <expected>

// ★ 建议加上 [[nodiscard]]：std::expected 本身默认不强制调用方必须检查返回值
[[nodiscard]] std::expected<User, std::string> findUser(int id) {
    if (id < 0) return std::unexpected("invalid id");
    return User{id, "Alice"};
}

auto result = findUser(42);
if (result) {
    std::cout << result->name;          // 成功（未检查直接 *result 属于 UB）
} else {
    std::cerr << result.error();        // 错误信息
}
```

**优势与边界**：
- ✅ **把错误类型显式编入函数签名**，且无需异常栈展开，适合禁用异常的嵌入式/实时系统或错误高频路径；同时支持 `.and_then()` / `.transform()` / `.or_else()` 链式处理。
- ⚠️ **默认不强制调用方处理错误**：与 Rust 的 `#[must_use]` 不同，C++ 直接丢弃 `findUser(42);` 的返回值语法上合法，标准库也未要求忽略它必须报错；必须配合函数级 **`[[nodiscard]]`**、编译器告警（`-Werror=unused-result`）与团队代码规范落地，且未判断 `has_value()` 就解引用 `*result` 会触发未定义行为（不确定时应使用 `.value()` 或 `.value_or()`）。

### std::print（C++23）

```cpp
#include <print>
std::print("Hello, {}!\n", "World");       // 类 Python print
std::println("x = {}", 42);                 // 自动加换行
```

### 多维下标

```cpp
matrix[i, j] = 1.0;       // C++23 起合法
//           ↑ 之前必须 matrix[i][j]
```

---

