---
title: C++ 刷题基础命令
---

# C++ 刷题基础命令

<span class="dig-tag dig-tag--category">通用方法</span> <span class="dig-tag dig-tag--easy">⭐ 入门</span> <span class="dig-tag dig-tag--hot">🔥 高频</span>

::: tip 💡 核心要点
C++ 刷题的优势在于 STL 很强，但前提是你真的会用。`vector`、`sort`、`unordered_map`、`deque`、`priority_queue`、`lower_bound` 这几个工具要做到见题就能写出来。
:::

## 概念

- C++ 刷题最重要的是 STL 组合能力，而不是自己手写所有基础结构。
- 绝大多数面试题需要的都是 `vector`、字符串、哈希表、队列、堆、二分库函数。
- 如果是笔试或 ACM 模式，快读设置也要变成默认动作。

## 怎么处理

1. 开题先写好标准模板，至少包含 `bits/stdc++.h`、快读和常用类型别名。
2. 数组类问题优先用 `vector`，哈希类问题优先想 `unordered_map` 或 `unordered_set`。
3. 排序、二分、前缀和、堆这些工具优先用 STL，不要重复造轮子。
4. 每做完一题，把这题实际用到的 STL 记到自己的清单里。

## STL 容器选型决策图

面试白板或限时笔试中，选错容器轻则代码难写、重则直接 TLE。按操作需求顺着下面路径决策即可：

```mermaid
flowchart TD
    S["需要什么数据操作？"] --> Q1{"核心访问模式"}
    Q1 -->|"按下标随机访问 / 尾部追加"| V["vector<br/>连续内存，缓存最友好"]
    Q1 -->|"头尾两端高效增删 / 单调队列"| DQ["deque<br/>分段连续块，O(1) 头尾操作"]
    Q1 -->|"动态维护最大/最小值或 Top K"| PQ["priority_queue<br/>二叉堆，O(log n) 进出堆"]
    Q1 -->|"键值查找 / 频次统计 / 去重"| Q2{"是否需要按键有序<br/>或查前驱后继？"}
    Q2 -->|"是：有序遍历 / lower_bound"| MAP["map / set（红黑树）<br/>稳定 O(log n)，不怕哈希冲突"]
    Q2 -->|"否：只要 O(1) 平均查询"| UMAP["unordered_map / unordered_set<br/>提前 reserve() 防 rehash"]
    UMAP --> Q3{"是否存在极端卡哈希数据？"}
    Q3 -->|"是：Codeforces 等对抗测试"| CH["传入 SplitMix64 自定义哈希"]
    Q3 -->|"否：常规面试 / LeetCode"| DEF["直接使用默认哈希即可"]
```

## STL 容器底层与复杂度速查

| 容器 | 底层实现 | 查找 / 插入 / 删除 | 迭代器失效规律 | 刷题与工程要点 |
|------|------|------|------|------|
| **`vector<T>`** | 连续动态数组（GCC 2× 扩容） | 随机访问 $O(1)$；尾插均摊 $O(1)$；中间插删 $O(n)$ | 扩容时**所有**迭代器、指针、引用全部失效；不扩容时仅插入点之后失效 | 已知规模时 `reserve(n)` 避免反复搬迁与拷贝 |
| **`deque<T>`** | 中控 `map` 数组 + 固定大小分段缓冲区 | 随机访问 $O(1)$；头尾插删 $O(1)$ | 头尾插入会使所有**迭代器**失效，但指向已有元素的引用通常仍有效；中间插删全失效 | `queue` 与 `stack` 的默认底层容器，单调队列首选 |
| **`map` / `set`** | 红黑树（自平衡 BST） | 查找 / 插入 / 删除严格 $O(\log n)$ | 插入**不使任何**迭代器失效；删除仅使被删节点迭代器失效 | 支持 `lower_bound` / `upper_bound`、有序遍历；需要重复键时用 `multiset`（删除单个元素要传迭代器 `erase(it)`，传值会全删） |
| **`unordered_map` / `unordered_set`** | 拉链法哈希表 | 平均 $O(1)$；极端哈希冲突退化为 **$O(n)$** | 触发 `rehash` 时所有迭代器失效，但元素指针与引用保持有效 | 大数据前先 `mp.reserve(n)` 减少 rehash；`mp[k]` 读取不存在的键会**自动插入默认值 0**，只读查询用 `find` 或 `contains`（C++20） |
| **`priority_queue`** | 基于 `vector` 的二叉堆（默认大顶堆） | `top()` $O(1)$；`push` / `pop` $O(\log n)$ | 无迭代器 | 不支持按值删除任意元素，常用**懒删除**配合哈希表或额外堆 |

## 高频命令

### 输入输出模板

```cpp
#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false); // 断开 cin/cout 与 C 标准流 stdio 的同步锁
    cin.tie(nullptr);            // 解除 cin 对 cout 的自动 flush 绑定

    int n;
    cin >> n;
    cout << n << '\n';           // 用 '\n' 替代 endl，避免每次输出都强制刷盘
    return 0;
}
```

> **快读注意事项**：开启 `sync_with_stdio(false)` 后**严禁混用** `cin`/`cout` 与 `scanf`/`printf`，否则输出顺序错乱；交互题需要显式 `cout << flush` 或 `endl` 才能把缓冲发给评测机。

### vector 与排序

```cpp
vector<int> nums = {4, 2, 7, 1};
nums.reserve(100); // 预分配容量，size 仍为 4，避免后续扩容搬移
sort(nums.begin(), nums.end());
reverse(nums.begin(), nums.end());

// 二分查找：严格左闭右开 [begin, end)
auto it1 = lower_bound(nums.begin(), nums.end(), 4); // 第一个 >= 4 的位置
auto it2 = upper_bound(nums.begin(), nums.end(), 4); // 第一个 >  4 的位置
if (it1 != nums.end()) {
    int pos = static_cast<int>(it1 - nums.begin());
}
```

### 字符串处理

```cpp
string s = "abcde";
char ch = s[2];
string sub = s.substr(1, 3); // 从下标 1 开始取长度 3（不是结束下标！），结果为 "bcd"
reverse(s.begin(), s.end());
int val = stoi("123");       // 转 int；大整数用 stoll("10000000000")
string text = to_string(42);
```

### 哈希表与集合

```cpp
unordered_map<int, int> countMap;
countMap.reserve(1024);      // 预估元素数，降低 rehash 次数
countMap[3]++;
bool exists = countMap.find(3) != countMap.end(); // C++20 可直接 countMap.contains(3)

unordered_set<int> seen;
seen.insert(5);
bool hasFive = seen.count(5) > 0;
```

### 队列、双端队列、栈

```cpp
queue<int> q;
q.push(1);
q.push(2);
int front = q.front();
q.pop();

deque<int> dq;
dq.push_back(3);
dq.push_front(1);
dq.pop_back();

stack<int> st;
st.push(5);
int top = st.top();
st.pop();
```

### 优先队列

```cpp
priority_queue<int> maxHeap; // 默认大顶堆（底层比较器 less<int>）
maxHeap.push(5);
maxHeap.push(1);
int largest = maxHeap.top(); // 5

priority_queue<int, vector<int>, greater<int>> minHeap; // 小顶堆
minHeap.push(5);
minHeap.push(1);
int smallest = minHeap.top(); // 1
```

#### 经典大坑：`priority_queue` 与 `std::sort` 自定义比较器方向相反

这是 C++ 面试手写代码排名前三的失误点：
- **`std::sort(begin, end, comp)`**：当 `comp(a, b) == true` 时，把 `a` 排在 `b` **前面**。因此 `a.cost < b.cost` 得到升序，队首是最小值。
- **`priority_queue<T, vector<T>, Comp>`**：底层是**大顶堆**，当 `comp(a, b) == true` 时，含义是“`a` 的优先级**低于** `b`”，所以 `b` 会浮到堆顶！因此想让 `cost` 更小的元素先出堆（小顶堆），比较器反而要写 **`a.cost > b.cost`**。

```cpp
struct Task {
    int id;
    int cost;
};

// std::sort 按 cost 升序：谁小谁在前
sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) {
    return a.cost < b.cost;
});

// priority_queue 按 cost 小顶堆：comp(a, b) 为 true 表示 a 优先级更低（沉下去）
auto cmp = [](const Task& a, const Task& b) {
    return a.cost > b.cost; // ★ 方向与 sort 完全相反！
};
priority_queue<Task, vector<Task>, decltype(cmp)> minTaskHeap(cmp);
```

## C++17 / 20 面试高频提效语法

掌握以下现代写法，能让白板代码缩短三分之一并减少样板错误：

```cpp
// 1. 结构化绑定（C++17）：遍历 map 或解包 pair/tuple 告别 .first/.second
unordered_map<string, int> freq = {{"go", 3}, {"cpp", 5}};
for (const auto& [lang, cnt] : freq) {
    cout << lang << ": " << cnt << '\n';
}

// 2. emplace_back：在容器内存原地构造对象，省去临时对象拷贝/移动
vector<pair<int, int>> edges;
edges.emplace_back(1, 2); // 等价于 push_back(make_pair(1, 2))，更简洁高效

// 3. 泛型 Lambda 递归（C++14+）：零 std::function 堆分配开销，笔试写 DFS 极快
auto dfs = [&](auto&& self, int u, int parent) -> int {
    int sz = 1;
    for (int v : adj[u]) {
        if (v != parent) sz += self(self, v, u);
    }
    return sz;
};
int total = dfs(dfs, 0, -1);

// 4. C++20 std::ranges 简化容器算法调用（支持直接传容器而非 begin/end）
// std::ranges::sort(nums);
// auto it = std::ranges::lower_bound(nums, target);
```

## 常见 UB、溢出与卡常陷阱

| 陷阱 | 反例代码 | 后果与根因 | 正确写法 |
|------|------|------|------|
| **`size_t` 无符号减法下溢** | `for (int i = 0; i < v.size() - 1; ++i)` | `v` 为空时 `v.size()` 是 `size_t(0)`，减 1 绕回 `18446744073709551615`，触发死循环越界 | `for (int i = 0; i + 1 < static_cast<int>(v.size()); ++i)` |
| **32 位移位溢出（UB）** | `long long mask = 1 << k;`（`k >= 31`） | 字面量 `1` 默认是 32 位 `int`，左移 31 位及以上属于未定义行为 | `long long mask = 1LL << k;`（无符号用 `1ULL << k`） |
| **`INT_MIN` 取反溢出（UB）** | `int x = INT_MIN; int y = -x;` | 补码下 `INT_MIN = -2147483648`，正数上限只有 `2147483647`，取反直接溢出 | `long long y = -static_cast<long long>(x);` |
| **比较器未满足严格弱序** | `[](int a, int b) { return a <= b; }` | `comp(x, x)` 必须为 `false`，写 `<=` 在 `std::sort` 内可能直接越界段错误 | 永远使用 `<` 或 `>`，绝不写 `<=` / `>=` |
| **极端数据卡 `unordered_map`** | 直接用 `unordered_map<int, int>` 跑对抗数据 | libstdc++ 默认整数哈希是恒等函数，按固定质数桶模数构造输入会退化为 $O(n^2)$ TLE | 传入基于 SplitMix64 的自定义随机哈希结构 |

### 防卡哈希的 `CustomHash` 模板

```cpp
struct CustomHash {
    static uint64_t splitmix64(uint64_t x) {
        x += 0x9e3779b97f4a7c15ULL;
        x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
        x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
        return x ^ (x >> 31);
    }
    size_t operator()(uint64_t x) const {
        static const uint64_t FIXED_RANDOM =
            chrono::steady_clock::now().time_since_epoch().count();
        return splitmix64(x + FIXED_RANDOM);
    }
};

unordered_map<long long, int, CustomHash> safeMap;
```

## 典型实例

| 场景 | 常用命令 | 典型题 |
|------|------|------|
| 排序后二分 | `sort`, `lower_bound`, `upper_bound` | 搜索插入位置、在排序数组中查找元素的第一个和最后一个位置 |
| 频次统计 | `unordered_map` + `reserve` | 两数之和、前 K 个高频元素 |
| 滑动窗口 | `deque`（单调队列） | 滑动窗口最大值 |
| Top K / 贪心调度 | `priority_queue` + 自定义比较器 | 第 K 大元素、合并 K 个升序链表、会议室 II |
| 有序动态集合 | `map` / `multiset` + `lower_bound` | 日程表冲突检测、数据流区间统计 |

## 刷题时最容易错的点

1. 忘记 `ios::sync_with_stdio(false); cin.tie(nullptr);` 或在循环中频繁输出 `endl`，大输入输出场景直接 TLE。
2. 把 `map` 和 `unordered_map` 混用，不清楚 $O(\log n)$ 红黑树与均摊 $O(1)$ 哈希表在有序查询和抗冲突上的差别。
3. 写 `priority_queue` 自定义比较器时照搬 `std::sort` 的 `<` 方向，导致大顶堆与小顶堆完全写反。
4. `lower_bound` 返回的是迭代器而非下标，且未检查 `it != nums.end()` 就直接解引用导致越界。
5. 直接写 `i < v.size() - 1` 引发 `size_t` 无符号下溢，或忘记把 `1 << k` 写成 `1LL << k` 触发有符号溢出。