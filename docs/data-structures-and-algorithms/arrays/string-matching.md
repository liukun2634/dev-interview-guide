---
title: 经典字符串匹配
---

# 经典字符串匹配

<span class="dig-tag dig-tag--category">数组与字符串</span> <span class="dig-tag dig-tag--intermediate">中级</span> <span class="dig-tag dig-tag--hard">进阶</span>

::: tip 核心要点
朴素匹配在最坏情况下退化为 $O(nm)$，根源在于失配后丢弃了已经比较过的字符信息。线性字符串算法通过三条正交路径复用历史信息：**前缀状态回退（KMP）**、**滚动指纹比较（Rabin-Karp）**与**已知匹配区间镜像复用（Z-Algorithm / Manacher）**。若涉及多模式串同时匹配或前缀词典检索，请结合 [AC 自动机](./aho-corasick) 与 [Trie 树](../tree/trie) 阅读。
:::

---

## 一、算法全景与选型地图

### 1. 核心算法对比

| 算法 | 核心思想 | 预处理 | 匹配 / 查询 | 额外空间 | 最坏保证 | 典型场景 |
|---|---|---|---|---|---|---|
| 朴素匹配（Brute Force） | 逐起点核对 | $O(1)$ | $O(nm)$ | $O(1)$ | $O(nm)$ | 极短串、配合首字符 SIMD 快速过滤 |
| **KMP** | 前缀函数 $\pi$，文本指针永不回退 | $O(m)$ | $O(n)$ | $O(m)$ | 严格 $O(n+m)$ | 流式输入、周期/Border 问题、确定性单模式匹配 |
| **Boyer-Moore / Horspool / Sunday** | 从右向左比对 + 坏字符/好后缀跳步 | $O(m + \Sigma)$ | 平均 $O(n/m)$ | $O(m + \Sigma)$ | $O(nm)$* | 大字符集长文本（编辑器查找、日志搜索） |
| **Rabin-Karp（滚动哈希）** | $O(1)$ 滑动窗口多项式指纹 | $O(m)$ | 期望 $O(n+m)$ | $O(1)$ | 碰撞退化 $O(nm)$ | 多等长模式、2D 子矩阵匹配、查重、CDC 内容分块 |
| **Z-Algorithm** | 维护最右 Z-Box `[l, r]` 复用 LCP | — | $O(n+m)$ | $O(n+m)$ | 严格 $O(n+m)$ | 所有后缀与主串的 LCP、简洁模式匹配、周期判定 |
| **Manacher** | 统一奇偶 + 回文中心镜像复用 | $O(n)$ | $O(n)$ | $O(n)$ | 严格 $O(n)$ | 最长回文子串、全位置回文半径统计 |
| **多模式 / 前缀集合** | 自动机 fail 指针 / 字符前缀树 | 见专题 | 见专题 | 见专题 | 严格线性 | 敏感词过滤用 [AC 自动机](./aho-corasick)，词典前缀用 [Trie 树](../tree/trie) |

> 注：标准 Boyer-Moore 加入 Galil 规则后最坏时间可保证 $O(n + m)$；简化版 Horspool 与 Sunday 在高度重复输入下最坏为 $O(nm)$。

### 2. 算法选型地图

```mermaid
flowchart TD
    Q["字符串匹配 / 结构查询需求"] --> Type{"问题类型？"}
    Type -->|"同时匹配多个模式串"| AC["多模式匹配 → AC 自动机<br/>（纯前缀集合检索用 Trie 树）"]
    Type -->|"最长回文子串 / 全位置回文半径"| Man["Manacher 算法 O(n)"]
    Type -->|"单模式精确匹配或前后缀结构"| Need{"核心约束是什么？"}

    Need -->|"严格最坏 O(n+m) / 流式文本 / 求周期与 Border"| KMP["KMP 算法（前缀函数 π）"]
    Need -->|"求每个后缀与主串的 LCP / 推导更直观"| ZAlg["Z-Algorithm（Z-Box [l, r]）"]
    Need -->|"O(1) 子串判等 / 2D 匹配 / 内容分块查重"| RK["Rabin-Karp（双哈希 + 精确校验）"]
    Need -->|"工程大字符集长文本 / O(1) 额外空间"| Eng["Two-Way / Boyer-Moore-Horspool /<br/>Sunday / SIMD 加速"]
```

---

## 二、KMP 算法：前缀函数与不回退原理

### 1. 为什么文本指针永远不需要回退？

设当前正在比对 `text[i]` 与 `pat[j]` 并发生失配。这意味着 **`pat[0 .. j-1]` 与 `text[i-j .. i-1]` 已经完全相等**。

如果我们想把模式串尽量少地向右滑动，使其新前缀依然与 `text` 中刚扫过的后缀对齐，所需保留的合法前缀长度恰好是：**`pat[0 .. j-1]` 中最长的“真前缀 == 真后缀”长度**（即最长 Border 长度），记作前缀函数 $\pi[j - 1]$（也常称 `lps[j - 1]`）。

直接令 `j = pi[j - 1]`，则 `pat[0 .. j-1]` 自动与 `text` 的后缀对齐，随后继续比较 `text[i]` 与新的 `pat[j]` 即可——**`i` 始终单调向右，从未回退**。

### 2. 状态推进与失配回退图解

以模式串 `pat = "ABABAC"`（长度 6）为例，其前缀函数 $\pi = [0, 0, 1, 2, 3, 0]$：
- `pat[0..4] = "ABABA"` 的最长相等真前后缀为 `"ABA"`（长度 3），故 $\pi[4] = 3$。
- 若在 `j = 5`（期望 `'C'`）处失配，只需回退到 `j = pi[4] = 3`（继续比对 `'B'`），无需从头开始。

```mermaid
flowchart LR
    S0(("j=0")) -->|"匹配 'A'"| S1(("j=1"))
    S1 -->|"匹配 'B'"| S2(("j=2"))
    S2 -->|"匹配 'A'"| S3(("j=3"))
    S3 -->|"匹配 'B'"| S4(("j=4"))
    S4 -->|"匹配 'A'"| S5(("j=5"))
    S5 -->|"匹配 'C'"| S6(("j=6<br/>命中"))

    S5 -.->|"失配：j = π[4] = 3"| S3
    S4 -.->|"失配：j = π[3] = 2"| S2
    S3 -.->|"失配：j = π[2] = 1"| S1
    S2 -.->|"失配：j = π[1] = 0"| S0
    S1 -.->|"失配：j = π[0] = 0"| S0
    S6 -.->|"继续找重叠匹配：j = π[5] = 0"| S0
```

**严格 $O(n + m)$ 势能证明**：  
主循环 `i` 从 `0` 递增到 `n - 1`，每轮最多使 `j` 增加 1；内层 `while` 每执行一次 `j = pi[j - 1]`，必然使 `j` 至少减少 1，而 `j` 恒满足 $j \ge 0$。因此整个匹配过程中 `while` 的累计回退次数严格不超过 $n$。构造 $\pi$ 数组的势能分析完全对称，耗时 $O(m)$。

### 3. Java 实现（统一采用 0-indexed `pi[]` 定义）

```java
import java.util.ArrayList;
import java.util.List;

public final class KMP {
    /**
     * pi[k] = pat[0..k] 的最长相等真前后缀长度（0 <= pi[k] <= k）。
     */
    public static int[] buildPrefixFunction(String pat) {
        int m = pat.length();
        int[] pi = new int[m];
        for (int i = 1, j = 0; i < m; i++) {
            while (j > 0 && pat.charAt(i) != pat.charAt(j)) {
                j = pi[j - 1];
            }
            if (pat.charAt(i) == pat.charAt(j)) {
                j++;
            }
            pi[i] = j;
        }
        return pi;
    }

    /**
     * 返回 pat 在 text 中所有出现位置的起始下标（含重叠匹配）。
     */
    public static List<Integer> searchAll(String text, String pat) {
        List<Integer> res = new ArrayList<>();
        int n = text.length(), m = pat.length();
        if (m == 0) {
            for (int i = 0; i <= n; i++) res.add(i);
            return res;
        }
        if (m > n) return res;

        int[] pi = buildPrefixFunction(pat);
        for (int i = 0, j = 0; i < n; i++) {
            while (j > 0 && text.charAt(i) != pat.charAt(j)) {
                j = pi[j - 1];
            }
            if (text.charAt(i) == pat.charAt(j)) {
                j++;
            }
            if (j == m) {
                res.add(i - m + 1);
                // 关键：回退到 pi[m - 1] 而非 0，避免漏掉重叠匹配
                j = pi[j - 1];
            }
        }
        return res;
    }
}
```

### 4. KMP 的周期推论与高频 Off-by-One 陷阱

- **最小循环节判定**：对长度为 $m$ 的串 `s`，令 $p = m - \pi[m - 1]$。若 $\pi[m - 1] > 0$ 且 $m \bmod p == 0$，则 `s` 由长度 $p$ 的最小整周期重复构成（例如 `"ababab"`：$m=6, \pi[5]=4, p=2, 6 \bmod 2 = 0$）。
- **常见 Off-by-One 错误**：
  1. **混用 `pi[]` 与右移版 `next[]`**：教材中常见把 `pi[]` 整体右移一位并设 `next[0] = -1` 的写法，此时回退为 `j = next[j]` 且条件为 `j >= 0`。将两套定义混写会立刻导致 `ArrayIndexOutOfBoundsException` 或死循环。工程与面试中强烈建议固定使用不右移的 `pi[]`。
  2. **建表循环从 `i = 0` 开始**：`pi[0]` 必须为 `0`（真前缀不能等于自身）；若误从 `i = 0` 开始，首轮 `pat[0] == pat[0]` 会把 `pi[0]` 算成 `1`，后续 `j = pi[j - 1]` 陷入死循环。
  3. **命中后把 `j` 重置为 `0`**：在 `"AAAAA"` 中匹配 `"AA"` 时，重置为 `0` 只会返回 `[0, 2]`，漏掉重叠位置 `1` 和 `3`；必须写 `j = pi[j - 1]`。

---

## 三、Rabin-Karp（滚动哈希）

### 1. 多项式滚动哈希机制

将长度 $m$ 的子串视为 $B$ 进制整数并对大质数 $M$ 取模：

$$H(s[0..m-1]) = \left(\sum_{k=0}^{m-1} s[k] \cdot B^{m-1-k}\right) \bmod M$$

当窗口从 $[i, i+m-1]$ 右移一格至 $[i+1, i+m]$ 时，只需预先算好最高位权值 $P = B^{m-1} \bmod M$，即可在 $O(1)$ 内完成更新：

$$H_{\text{next}} = \Big(\big(H_{\text{cur}} - s[i] \cdot P\big) \cdot B + s[i+m]\Big) \bmod M$$

```mermaid
flowchart LR
    W1["当前窗口哈希 H_cur<br/>s[i .. i+m-1]"] --> Sub["扣除离开字符<br/>(H_cur - s[i]·B^(m-1)) mod M"]
    Sub --> Shift["整体左移一位<br/>× B"]
    Shift --> Add["加入新字符并取模<br/>(+ s[i+m]) mod M → H_next"]
    Add --> Cmp{"H_next == H_pat ?"}
    Cmp -->|"否"| Slide["直接滑向下一位置"]
    Cmp -->|"是"| Verify{"逐字符精确核验<br/>regionMatches"}
    Verify -->|"一致"| Hit["确认真实命中"]
    Verify -->|"不一致"| Spurious["伪命中（Hash Collision）<br/>忽略并继续滑动"]
```

### 2. 碰撞防御与取模细节

- **Java 负数取模陷阱**：Java 中 `-3 % 7 == -3`。执行 `H_cur - s[i] * P` 后可能为负，必须写成 `((h - lead) % mod + mod) % mod`，否则窗口哈希会永久偏移。
- **对抗输入与双哈希（Double Hashing）**：
  - 使用单 32 位质数模数时，在 $n = 10^5$ 规模下依据生日悖论碰撞风险不可忽视；
  - 使用无符号 64 位自然溢出（$\bmod 2^{64}$）时，固定底数可被公开的 **Thue-Morse 序列** 在线性长度内确定性构造出碰撞对；
  - **防御方案**：采用两组独立的大质数与底数（如 $(B_1=131, M_1=10^9+7)$ 与 $(B_2=137, M_2=10^9+9)$），或在运行时随机选取底数 $B$，将偶发碰撞概率压至 $\approx 10^{-18}$ 量级。
- **精确校验（Las Vegas 保证）**：只要哈希相等，在单模式查找中必须执行精确字符比对以保证零误报；需注意在极端恶意构造下（每次都碰撞），该核验会使最坏时间退化到 $O(nm)$。

### 3. Java 实现（双哈希 + 精确复核）

```java
import java.util.ArrayList;
import java.util.List;

public final class RabinKarp {
    private static final long B1 = 131L, M1 = 1_000_000_007L;
    private static final long B2 = 137L, M2 = 1_000_000_009L;

    public static List<Integer> searchAll(String text, String pat) {
        List<Integer> res = new ArrayList<>();
        int n = text.length(), m = pat.length();
        if (m == 0) {
            for (int i = 0; i <= n; i++) res.add(i);
            return res;
        }
        if (m > n) return res;

        long pow1 = 1, pow2 = 1;
        for (int i = 0; i < m - 1; i++) {
            pow1 = (pow1 * B1) % M1;
            pow2 = (pow2 * B2) % M2;
        }

        long p1 = 0, p2 = 0, w1 = 0, w2 = 0;
        for (int i = 0; i < m; i++) {
            p1 = (p1 * B1 + pat.charAt(i)) % M1;
            p2 = (p2 * B2 + pat.charAt(i)) % M2;
            w1 = (w1 * B1 + text.charAt(i)) % M1;
            w2 = (w2 * B2 + text.charAt(i)) % M2;
        }

        for (int i = 0; i <= n - m; i++) {
            if (w1 == p1 && w2 == p2 && text.regionMatches(i, pat, 0, m)) {
                res.add(i);
            }
            if (i < n - m) {
                char out = text.charAt(i);
                char in = text.charAt(i + m);
                w1 = (((w1 - out * pow1) % M1 + M1) % M1 * B1 + in) % M1;
                w2 = (((w2 - out * pow2) % M2 + M2) % M2 * B2 + in) % M2;
            }
        }
        return res;
    }
}
```

### 4. 滚动哈希的不可替代工程场景

在一维单模式精确匹配中，Rabin-Karp 的常数往往不如 KMP 或 SIMD 扫描；但它在以下场景优势明显：
- **多等长模式串查找**：把 $k$ 个长度均为 $m$ 的模式串哈希放入 `HashSet`，主串一次滚动即可在期望 $O(n + km)$ 内全部匹配；
- **二维子矩阵匹配**：先对每行做横向滚动哈希，再对列哈希值做纵向滚动，轻松扩展到 2D 网格/像素块查找；
- **内容定义分块（CDC）与查重**：`rsync`、Restic、分布式去重存储使用 Rabin Fingerprint / Gear Hash 在滑动窗口上寻找满足特定低位掩码的边界点；文件头部插入几个字节时，仅首块指纹变化，后续所有数据块边界自动重新对齐，实现高比例增量复用。

---

## 四、Z-Algorithm（Z 函数 / 扩展 KMP）

### 1. 定义与 Z-Box `[l, r]` 复用原理

对于长度为 $L$ 的字符串 $s$，定义 $z[i]$ 为 $s$ 与后缀 $s[i .. L-1]$ 的**最长公共前缀（LCP）长度**（通常处理 $i \ge 1$，约定 $z[0] = 0$ 或 $L$）。

算法维护当前已探测到的**最右匹配区间（Z-Box）** $[l, r]$，满足不变量：

$$s[l .. r] == s[0 .. r - l]$$

当扫描到新位置 $i$ 时，存在三种互斥情形：

```mermaid
flowchart TD
    Start["计算 z[i]，已知当前最右 Z-Box [l, r]<br/>（满足 s[l..r] == s[0..r-l]）"] --> InBox{"i <= r ?"}
    InBox -->|"否（i 在盒外）"| Bruteforce["无历史匹配可复用<br/>从 z[i] = 0 开始逐字符向右扩展"]
    InBox -->|"是（i 落在盒内）"| Mirror["镜像前缀位置 k = i - l<br/>盒内剩余长度 rem = r - i + 1"]
    Mirror --> Case{"z[k] < rem ?"}
    Case -->|"是（完全落在盒内）"| Direct["直接复用：z[i] = z[k]<br/>无需任何字符比较"]
    Case -->|"否（触及或越过右界 r）"| Extend["先继承下界 z[i] = rem<br/>再从 r + 1 开始向右暴力扩展"]
    Bruteforce --> Update{"i + z[i] - 1 > r ?"}
    Extend --> Update
    Update -->|"是"| SetBox["更新最右 Z-Box：<br/>l = i，r = i + z[i] - 1"]
    Update -->|"否"| Keep["保持原 [l, r]"]
```

**线性时间证明**：每次进入 `while` 循环并匹配成功，必然使 `i + z[i] - 1` 严格超过当前 `r` 并推动 `r` 右移至少 1 位。由于 `r` 单调递增且不超过 $L - 1$，整个算法中字符比较总次数严格不超过 $2L$，时间复杂度 $O(L)$。

### 2. 模式匹配、周期应用与分隔符边界

- **单模式匹配**：把模式串与文本拼成 `pat + SENTINEL + text`，计算 Z 数组后，凡是位于文本区且满足 `z[i] == m` 的位置即对应一次精确匹配。
- **分隔符陷阱**：若直接用字符 `'#'` 拼接，当 `pat` 本身包含 `'#'` 时，匹配可能跨越分隔符导致结果错乱。安全写法是使用 `int[]` 存储字符码点并插入越界哨兵 `-1`（不可能等于任何合法 UTF-16 `char`）。
- **最小周期判定**：若存在最小 $i \ge 1$ 满足 `i + z[i] == n` 且 `n % i == 0`，则 $i$ 是最小整周期。
- **对比 KMP**：KMP 只需 $O(m)$ 额外空间，天然支持流式读取文本；Z-Algorithm 拼接写法需 $O(n + m)$ 空间，但它直接输出每个位置与开头的 LCP，在“同时约束前缀与后缀长度”的问题上往往比 KMP 更直观。

### 3. Java 实现（安全哨兵版）

```java
import java.util.ArrayList;
import java.util.List;

public final class ZAlgorithm {
    public static int[] computeZ(int[] s) {
        int n = s.length;
        int[] z = new int[n];
        int l = 0, r = 0;
        for (int i = 1; i < n; i++) {
            if (i <= r) {
                z[i] = Math.min(r - i + 1, z[i - l]);
            }
            while (i + z[i] < n && s[z[i]] == s[i + z[i]]) {
                z[i]++;
            }
            if (i + z[i] - 1 > r) {
                l = i;
                r = i + z[i] - 1;
            }
        }
        return z;
    }

    public static List<Integer> searchAll(String text, String pat) {
        List<Integer> res = new ArrayList<>();
        int n = text.length(), m = pat.length();
        if (m == 0) {
            for (int i = 0; i <= n; i++) res.add(i);
            return res;
        }
        if (m > n) return res;

        // 使用 -1 作为越界哨兵，避免输入包含 '#' 等符号时误匹配
        int[] combined = new int[m + 1 + n];
        for (int i = 0; i < m; i++) combined[i] = pat.charAt(i);
        combined[m] = -1;
        for (int i = 0; i < n; i++) combined[m + 1 + i] = text.charAt(i);

        int[] z = computeZ(combined);
        for (int i = m + 1; i < combined.length; i++) {
            if (z[i] == m) {
                res.add(i - m - 1);
            }
        }
        return res;
    }
}
```

---

## 五、Manacher 算法（线性最长回文子串）

> 如需速查竞赛短模板，可与 [高频进阶模板](../foundations/advanced-templates) 对照阅读；本节展开其对称不变量与坐标换算细节。

### 1. 两个核心变换

1. **奇偶统一 + 越界哨兵**：在原串每两个字符之间及首尾插入 `'#'`，并在最两端分别加上互不相同的哨兵 `'^'` 与 `'$'`。例如：
   - 奇回文 `"aba"` → `"^#a#b#a#$"`（中心在 `'b'`，半径 `p = 3`）；
   - 偶回文 `"abba"` → `"^#a#b#b#a#$"`（中心在中间 `'#'`，半径 `p = 4`）。
   所有回文都变成奇数长度，且两端哨兵保证扩展 `while` 循环永不越界。
2. **回文镜像复用**：维护当前能覆盖到最右端的回文区间 `[2c - r, r]`（中心 `c`，右边界 `r`）。对于新中心 `i`（`i < r`），其关于 `c` 的镜像点为 `mirror = 2 * c - i`，可立即继承半径下界 `Math.min(r - i, p[mirror])`。

```mermaid
flowchart TD
    State["已知最右回文：中心 c，左界 l = 2c - r，右界 r<br/>当前求解位置 i（对称镜像点 mirror = 2c - i）"] --> Check{"i < r ?"}
    Check -->|"否（i 在右界外）"| Init0["p[i] = 0，直接向两侧扩展"]
    Check -->|"是（i 在回文内）"| Mirror{"p[mirror] < r - i ?"}
    Mirror -->|"是（镜像回文严格在 [l, r] 内）"| Exact["由对称性必有 p[i] = p[mirror]<br/>后续扩展一步即停"]
    Mirror -->|"否（镜像回文触及或越过 l）"| Bound["先继承 p[i] = r - i<br/>再从 r + 1 处继续向外试探扩展"]
    Init0 --> Update{"i + p[i] > r ?"}
    Exact --> Update
    Bound --> Update
    Update -->|"是"| Move["更新最右回文：c = i，r = i + p[i]"]
    Update -->|"否"| Keep["保持原 c 与 r"]
```

与 Z-Algorithm 完全一致，每次成功的字符扩展都会使 `r` 严格向右移动 1 位，因此总时间复杂度严格为 $O(n)$，空间复杂度 $O(n)$。

### 2. 原串坐标映射验证（最易错点）

在含开头 `'^'` 的变换串 `t` 中（`t[0] = '^'`, `t[1] = '#'`, `t[2] = s[0]`）：
- 变换串以 `i` 为中心的回文半径 `p[i]`（不含中心本身）**恰好等于原串对应回文子串的长度**；
- 原串起始下标为 **`(i - p[i] - 1) / 2`**。

用两个边界用例快速校验：
- `s = "aba"` → `t = "^#a#b#a#$"`：中心 `i = 4`（`'b'`），`p[4] = 3`，原串起点 `(4 - 3 - 1) / 2 = 0`，子串 `s[0..3) = "aba"`；
- `s = "cbbd"` → `t = "^#c#b#b#d#$"`：中心 `i = 5`（两 `'b'` 间的 `'#'`），`p[5] = 2`，原串起点 `(5 - 2 - 1) / 2 = 1`，子串 `s[1..3) = "bb"`。

> 注意：若你的实现**没有**在最前面加 `'^'`（即 `t[0] = '#'`），起点公式会变成 `(i - p[i]) / 2`。两套公式不可混用。

### 3. Java 实现

```java
public final class Manacher {
    public static String longestPalindrome(String s) {
        if (s == null || s.length() < 2) return s == null ? "" : s;
        int n = s.length();
        char[] t = new char[2 * n + 3];
        t[0] = '^';
        t[1] = '#';
        for (int i = 0; i < n; i++) {
            t[2 * i + 2] = s.charAt(i);
            t[2 * i + 3] = '#';
        }
        t[2 * n + 2] = '$';

        int[] p = new int[t.length];
        int center = 0, right = 0;
        int bestCenter = 0, bestLen = 0;

        for (int i = 1; i < t.length - 1; i++) {
            if (i < right) {
                int mirror = 2 * center - i;
                p[i] = Math.min(right - i, p[mirror]);
            }
            // 两端有 '^' 与 '$' 哨兵，无需额外检查数组边界
            while (t[i + p[i] + 1] == t[i - p[i] - 1]) {
                p[i]++;
            }
            if (i + p[i] > right) {
                center = i;
                right = i + p[i];
            }
            if (p[i] > bestLen) {
                bestLen = p[i];
                bestCenter = i;
            }
        }

        int start = (bestCenter - bestLen - 1) / 2;
        return s.substring(start, start + bestLen);
    }
}
```

---

## 六、工程现实：为什么标准库 `indexOf` / `memmem` 通常不用 KMP？

面试中常被追问：“既然 KMP 是 $O(n + m)$，为什么 Java `String.indexOf`、glibc `memmem` 或 Rust `str::find` 不默认用 KMP？”核心有四个工程原因：

1. **平均跳步远胜逐字扫描**：真实文本（自然语言、JSON、日志、UTF-8）字符集较大，极少出现 `"aaaa...ab"` 式的高度自重复串。KMP 在最好情况下也要逐一读完所有文本字符（$\Omega(n)$）；而 Boyer-Moore-Horspool / Sunday 在失配时按坏字符表整段右跳，平均仅访问 $O(n / m)$ 个字符，呈**亚线性**吞吐。
2. **预处理分配成本高**：大量生产调用的 `pat` 只有 3～20 字节，为它堆分配并构建 `int[m]` 前缀表，其开销与缓存污染往往超过直接扫描文本本身。
3. **现代 CPU 的 SIMD 红利**：AVX2 / SSE2 / NEON 指令可以单条指令并行比较 16～32 字节。先用 SIMD 批量定位模式串首字符（或首尾双字符）出现位置，再核对中间字节，在真实数据上吞吐远超充满数据依赖跳转的 KMP 状态机。
4. **最坏线性与 $O(1)$ 空间可以兼得（Two-Way 算法）**：Crochemore-Perrin 的 **Two-Way 算法** 能在严格 **$O(1)$ 额外空间** 下保证 **$O(n + m)$ 最坏时间**（零动态内存分配，避免像 KMP 那样在底层的 `strstr` 中处理 `malloc` 失败），再叠加坏字符跳表即可兼顾平均速度与最坏防御。

### 主流标准库实现策略速览

| 运行时 / 库 | 典型实现策略 | 核心取舍 |
|---|---|---|
| **Java `String.indexOf`** | 源码层为首字符快速定位 + 朴素验证；HotSpot JIT 编译为 **SIMD Intrinsic** | 零额外分配；极短串极快，靠硬件并行吞吐覆盖绝大多数业务场景 |
| **glibc `strstr` / `memmem`** | 短串用 SIMD / 双字节过滤；长串用 **Two-Way + 坏字符跳步** | 严格 $O(1)$ 额外空间，同时杜绝 $O(nm)$ 拒绝服务攻击 |
| **Rust `str::find`** | 短串 SIMD；长串采用 **Two-Way**（搭配字节位掩码过滤） | 兼顾零分配、安全的最坏时间上界与高平均吞吐 |
| **Python `str.find`** | FastSearch（Boyer-Moore-Horspool + Sunday 变体 + Bloom 位掩码）；长串退化风险由 **Two-Way（CPython 3.10+）** 兜底 | 常见脚本/文本搜索极快，同时修补了历史上的长串最坏退化问题 |

### 高频失效模式速查

| 算法 | 典型错误 | 后果与避坑 |
|---|---|---|
| KMP | `pi[]` 与 `next[]` 定义混用；匹配后 `j = 0` | 越界/死循环，或漏掉重叠匹配；统一使用 0-indexed `pi[]`，命中后 `j = pi[j - 1]` |
| Rabin-Karp | 减法后直接 `% M`；仅用单自然溢出哈希且不复核 | 负余数导致漏解，或被碰撞构造击穿产生误报；双质数取模补正 `+ M` 并精确核验 |
| Z-Algorithm | 直接拼接 `pat + '#' + text` | 输入含 `'#'` 时发生跨边界误匹配；改用 `int[]` + `-1` 越界哨兵 |
| Manacher | 带 `'^'` 哨兵却套用 `(i - p[i]) / 2` | 原串起始下标错位 1 格；带 `'^'` 时必须写 `(i - p[i] - 1) / 2` |
