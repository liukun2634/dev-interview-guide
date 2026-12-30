---
title: 位运算技巧
---

# 位运算技巧

<span class="dig-tag dig-tag--category">贪心与技巧</span> <span class="dig-tag dig-tag--intermediate">⭐⭐ 中级</span> <span class="dig-tag dig-tag--hot">🔥 高频</span>

::: tip 💡 核心要点
位运算把集合、奇偶性、去重、状态切换压缩成常数级操作。面试中最常考的是异或性质（`a ^ a = 0`）和 `n & (n-1)` 消除最低位 1。掌握这两个技巧能解决大部分位运算题。
:::

## 核心思路

**什么时候用位运算？**
- 找只出现一次的数字（异或）
- 统计二进制中 1 的个数
- 判断是否是 2 的幂
- 状态压缩（用二进制表示集合）

## 常用位运算技巧

计算机底层统一用**二进制补码**表示有符号整数（`-x = ~x + 1`），理解补码与按位逻辑的关系，就能把零散的位运算公式串联成一个体系：

```mermaid
flowchart TD
    S["补码与常用位运算速查"] --> G1["最低位 1 操作"]
    S --> G2["异或线性性质"]
    S --> G3["掩码与子集枚举"]
    S --> G4["移位与优先级边界"]

    G1 --> G1A["n & (n - 1)<br/>消除最低位 1：计 1 个数 / 判 2 的幂"]
    G1 --> G1B["n & -n（补码 ~n + 1）<br/>提取 lowbit：树状数组 / 分组异或"]

    G2 --> G2A["a ^ a = 0 且 a ^ 0 = a<br/>消去成对元素，求单次出现数"]
    G2 --> G2B["结合 lowbit 分组异或<br/>拆出 2 个只出现 1 次的数"]

    G3 --> G3A["单位置 1 / 清 0 / 翻转<br/>mask |= 1 &lt;&lt; i / &amp;= ~(1 &lt;&lt; i) / ^= 1 &lt;&lt; i"]
    G3 --> G3B["非空子集枚举<br/>for (sub = mask; sub &gt; 0; sub = (sub - 1) &amp; mask)"]

    G4 --> G4A["逻辑右移 &gt;&gt;&gt; 高位补 0<br/>算术右移 &gt;&gt; 保留符号位"]
    G4 --> G4B["&amp; ^ | 优先级低于 == !=<br/>位运算表达式务必加括号"]
```

| 操作 | 代码 | 作用 |
|------|------|------|
| 判断奇偶 | `(x & 1) == 1` | 1 奇数，0 偶数（注意括号） |
| 去掉最低位 1 | `x & (x - 1)` | Brian Kernighan 算法 |
| 保留最低位 1 | `x & (-x)` | lowbit，树状数组常用 |
| 异或去重 | `a ^ a = 0` | 成对抵消，剩下的是单独的 |
| 判断 2 的幂 | `x > 0 && (x & (x - 1)) == 0` | 2 的幂只有一个 1 |
| 读取/置 1/清 0 第 `i` 位 | `(x >> i) & 1` / `x \| (1 << i)` / `x & ~(1 << i)` | 状态压缩与权限位掩码 |
| 交换两数 | `a ^= b; b ^= a; a ^= b;` | 不用临时变量（注意同一地址 `a == b` 会清零，面试少用） |

## 异或性质

```java
// 异或的三个关键性质
// 1. a ^ 0 = a（恒等）
// 2. a ^ a = 0（自反）
// 3. 满足交换律和结合律

// 应用：数组中只有一个数出现一次，其他都出现两次
int result = 0;
for (int num : nums) {
    result ^= num;  // 成对的抵消为 0，剩下单独的
}
```

### 异或的线性性质与高频变形

异或本质上是二进制每一位的**模 2 不进位加法**，各位彼此独立，因此能推广出两道面试高频中等题：

1. **两个只出现 1 次的数（LeetCode 260，分组异或）**：
   - 先把全部元素异或，成对元素抵消，最终得到 `xor = a ^ b`。因为 `a != b`，`xor` 至少有一位为 `1`。
   - 用 `diff = xor & -xor` 提取 `xor` 的最低位 `1`（即使 `xor == Integer.MIN_VALUE`，补码 `-Integer.MIN_VALUE` 仍是 `Integer.MIN_VALUE`，不会出错）。
   - `a` 和 `b` 在 `diff` 这一位上必然一个是 `0`、一个是 `1`。据此把原数组分成两组分别做全员异或，成对的数必定落入同一组并抵消，两组结果正好分别是 `a` 和 `b`。

```java
public int[] singleNumberIII(int[] nums) {
    int xor = 0;
    for (int num : nums) {
        xor ^= num;
    }
    int diff = xor & -xor; // a 与 b 在这一二进制位上不同
    int a = 0, b = 0;
    for (int num : nums) {
        if ((num & diff) == 0) {
            a ^= num;
        } else {
            b ^= num;
        }
    }
    return new int[]{a, b};
}
```

2. **其余出现 3 次、仅一个出现 1 次（LeetCode 137，逐位模 $k$）**：
   - 异或是模 2 抵消；当干扰元素出现 3 次（或一般化为 $k$ 次）时，对 32 个二进制位分别统计 `1` 的总次数并对 3 取模，余数为 `1` 的位组合起来就是目标答案。

```java
public int singleNumberII(int[] nums) {
    int ans = 0;
    for (int i = 0; i < 32; i++) {
        int bitSum = 0;
        for (int num : nums) {
            bitSum += (num >>> i) & 1;
        }
        if (bitSum % 3 != 0) {
            ans |= (1 << i);
        }
    }
    return ans;
}
```

## n & (n-1) 技巧

```java
// n & (n-1) 每次消除 n 的最低位 1
// 例：n = 12 (1100)
//     n-1 = 11 (1011)
//     n & (n-1) = 8 (1000)  消除了最低位的 1

// 统计 1 的个数
int count = 0;
while (n != 0) {
    n = n & (n - 1);
    count++;
}
```

## x & (-x) 与 lowbit（树状数组基石）

这是上表里“保留最低位 1”的详细展开。面试问“树状数组怎么快速跳到上一个区间”时，答案就是它。

**原理：为什么 `x & (-x)` 能素出最低位 1？**

```
以 x = 12 为例（int，补码表示）：
x  =  00000000 00000000 00000000 00001100
-x =  11111111 11111111 11111111 11110100   (~x + 1)
x & -x = 00000000 00000000 00000000 00000100 = 4 = 最低位 1 的权值
```

补码 `-x = ~x + 1` 的性质：`~x` 把所有位取反，加 1 使得原本 x 的最低位 1 及其右边的 0 **复原**为原样，而更高位全部取反。与原值相与，只有那一位同时为 1。

**三大应用：**

```java
// 1）树状数组（BIT）的核心。lowbit(i) = i 负责管理的区间长度
int lowbit(int x) { return x & -x; }

void update(int i, int delta) {
    for (; i <= n; i += lowbit(i)) tree[i] += delta;   // ★ 向上跳到父亲
}
int query(int i) {
    int sum = 0;
    for (; i > 0; i -= lowbit(i)) sum += tree[i];      // ★ 向下跳到前个区间
    return sum;
}

// 2）枚举二进制中所有 1 的位置（状压 DP 常用）
for (int s = mask; s > 0; s -= s & -s) {
    int bit = s & -s;       // bit 是最低位 1 的权值
    int idx = Integer.numberOfTrailingZeros(bit);  // 转为位置下标
    // process(idx);
}

// 3）枚举状压 DP 中某状态的所有子集
for (int sub = mask; sub > 0; sub = (sub - 1) & mask) {
    // sub 是 mask 的一个非空子集
}
```

**口诀：看到 `x & -x` 就要能说出**：“BIT 的 lowbit、枚举位、枚举子集这三个场景都用它。”面试官问到“树状数组为什么能 O(log n)”时，答案就是“lowbit 跳跃 → 每次取掉一个二进制位 → 最多 log n 位”。

## 位运算优先级与移位陷阱

面试手写位运算代码，逻辑往往没错，栽跟头几乎都在**运算符优先级**和**有符号补码移位**上：

| 陷阱 | 反例写法 | 实际执行 / 后果 | 正确写法 |
|------|------|------|------|
| **`&` / `^` / `\|` 优先级低于 `==` / `!=`** | `if (x & 1 == 0)` | C/C++ 会静默解析为 `x & (1 == 0)` 恒为 0；Java 直接报类型错误 | `if ((x & 1) == 0)`（**位运算一律加括号**） |
| **加减优先级高于移位** | `int mid = l + (r - l) >> 1;` | 被解析为 `(l + (r - l)) >> 1`，等于 `r >> 1` 彻底算错 | `int mid = l + ((r - l) >> 1);` |
| **负数算术右移 `>>` 死循环** | `while (n != 0) { cnt += n & 1; n >>= 1; }` | 负数高位持续补 `1`，`-1 >> 1` 仍是 `-1`，陷入死循环 | 用 `n >>>= 1`（Java 逻辑右移）或 `n &= (n - 1)` |
| **移位位数超宽** | `int mask = 1 << 32;` | Java 按低 5 位取模得到 `1 << 0 = 1`；C++ 直接触发未定义行为（UB） | 超过 30 位时使用 `1L << k`（C++ 用 `1ULL << k`） |
| **负数 `>> 1` 不等于 `/ 2`** | `-3 >> 1` | 算术右移向下取整得到 `-2`，而整数除法 `-3 / 2` 向零取整为 `-1` | 涉及负数除法老实写 `/ 2`，不要用右移代替 |

## 工程中的位运算应用

1. **权限位掩码（Linux `chmod` / RBAC / 特性开关）**：
   用单个整数的每一位表示一项独立权限或开关，存储紧凑且一次 CPU 指令即可完成复合鉴权：

```java
static final int READ  = 1 << 0; // 001
static final int WRITE = 1 << 1; // 010
static final int EXEC  = 1 << 2; // 100

int perm = READ | WRITE;            // 授权：合并多个权限位
boolean canWrite = (perm & WRITE) != 0; // 鉴权：检查目标位是否为 1
perm &= ~WRITE;                     // 撤权：取反后按位与，清除 WRITE 位
perm ^= EXEC;                       // 切换开关：有则关、无则开
```

2. **状态压缩与子集枚举复杂度**：
   当集合元素数量 $n \le 20$ 时，可用整数 `mask` 的每一位表示元素是否被选中（如旅行商 TSP、任务分配）。外层遍历全部 $2^n$ 个 `mask`、内层用 `sub = (sub - 1) & mask` 枚举其所有子集时，精确总操作数为 **$O(3^n)$**（远小于朴素估算的 $O(4^n)$）：每个元素在 `(mask, sub)` 中只有 3 种合法状态（不在 `mask`、在 `mask` 但不在 `sub`、同时在两者中），由二项式定理得 $\sum_{k=0}^{n} \binom{n}{k} 2^k = 3^n$。更多实战见 [进阶 DP（状态压缩）](../dynamic-programming/advanced-dp)。

3. **海量集合去重与压缩结构（延伸阅读）**：
   - 当 ID 集合达到亿级且需要精确交、并、差集（如用户标签圈选、倒排索引）时，朴素位图过于稀疏浪费内存，工业界普遍采用分段自适应压缩结构，详见 [RoaringBitmap 位图压缩](../arrays/roaring-bitmap)。
   - 当只需以极低内存做“元素一定不存在 / 可能存在”的概率过滤（如防缓存穿透、LSM-Tree SSTable 过滤）时，结合多哈希函数与位数组，详见 [布隆过滤器（Bloom Filter）](../hash/bloom-filter)。

## 例题 1：[只出现一次的数字（LeetCode 136）](https://leetcode.cn/problems/single-number/)

### 题目描述

给定非空整数数组 `nums`，除了某个元素只出现一次以外，其余每个元素均出现两次。找出只出现一次的元素。要求线性时间、常数空间。

### 思路分析

1. 异或性质：`a ^ a = 0`，`a ^ 0 = a`
2. 把所有数异或起来，成对的抵消为 0，剩下的就是答案
3. 一次遍历，O(1) 空间

### 完整代码

```java
public int singleNumber(int[] nums) {
    int result = 0;
    for (int num : nums) {
        result ^= num;
    }
    return result;
}
```

### 复杂度分析

- **时间**：O(n)
- **空间**：O(1)

## 例题 2：[位 1 的个数（LeetCode 191）](https://leetcode.cn/problems/number-of-1-bits/)

### 题目描述

给定一个无符号整数 `n`，返回其二进制表示中 1 的个数。

### 思路分析

1. 用 `n & (n - 1)` 每次消除最低位的 1
2. 消除几次就有几个 1
3. 比逐位检查更高效（只循环 1 的个数次）

### 完整代码

```java
public int hammingWeight(int n) {
    int count = 0;
    while (n != 0) {
        n = n & (n - 1);
        count++;
    }
    return count;
}
```

### 复杂度分析

- **时间**：O(k)，k 为 1 的个数
- **空间**：O(1)

## 推荐练习

| 题号 | 题名 | 难度 | 一句话提示 |
|------|------|------|------|
| [136](https://leetcode.cn/problems/single-number/) | 只出现一次的数字 | 简单 | 全员异或，成对抵消 |
| [191](https://leetcode.cn/problems/number-of-1-bits/) | 位 1 的个数 | 简单 | `n & (n-1)` 消除最低位 1 |
| [231](https://leetcode.cn/problems/power-of-two/) | 2 的幂 | 简单 | `n > 0 && (n & (n-1)) == 0` |
| [268](https://leetcode.cn/problems/missing-number/) | 丢失的数字 | 简单 | 异或 0~n 和数组所有元素 |
| [338](https://leetcode.cn/problems/counting-bits/) | 比特位计数 | 简单 | DP：`dp[i] = dp[i & (i-1)] + 1` |
| [461](https://leetcode.cn/problems/hamming-distance/) | 汉明距离 | 简单 | 异或后数 1 的个数 |
| [137](https://leetcode.cn/problems/single-number-ii/) | 只出现一次的数字 II | 中等 | 逐位统计 mod 3 |
| [260](https://leetcode.cn/problems/single-number-iii/) | 只出现一次的数字 III | 中等 | 异或后按某一位分组 |

## 面试常问 & 怎么答

### 为什么 `n & (n-1)` 能消除最低位的 1？

`n-1` 会把 n 的最低位 1 变成 0，同时把它右边的 0 全变成 1。与 n 做 AND 后，最低位 1 及其右边全部清零，左边不变。例：`1100 & 1011 = 1000`。

### 异或有什么性质？

三个核心性质：①自反 `a ^ a = 0`，②恒等 `a ^ 0 = a`，③交换律结合律。由此推导：数组中所有数异或，成对出现的抵消为 0，只出现一次的留下来。

### 位运算和算术运算的性能差异？

位运算直接对应 CPU 指令，一个时钟周期完成。但在面试中不要为了微优化把清晰的代码改成位运算，除非题目明确要求。位运算的价值在于解决特定问题（如异或去重），而非性能优化。

## 看到什么就先想到这类

- "只出现一次的数字"→ 异或
- "二进制中 1 的个数"→ `n & (n-1)`
- "是否是 2 的幂"→ `n & (n-1) == 0`
- "丢失/重复的数字"→ 异或 / 位统计
- "状态压缩/子集枚举"→ 位掩码
