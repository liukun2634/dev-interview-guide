---
title: 贪心算法
---

# 贪心算法

<span class="dig-tag dig-tag--category">贪心与技巧</span> <span class="dig-tag dig-tag--intermediate">⭐⭐ 中级</span> <span class="dig-tag dig-tag--hot">🔥 高频</span>

::: tip 💡 核心要点
贪心的关键不在于"每次选最优"，而在于能论证**局部最优 → 全局最优**。常见论证方法：交换论证（假设存在更优解，交换后不会更差）。贪心题没有统一模板，但有常见模式：排序后贪心、区间贪心、跳跃贪心。
:::

## 核心思路

**什么时候用贪心？**
- 每一步的选择对后续影响可控
- 动态规划能做但状态太重，贪心可以简化
- 区间调度、资源分配、构造最优序列

**贪心 vs 动态规划：** 贪心每步只看当前最优，不回头。DP 记录所有子问题的最优解。如果贪心能证明正确性，优先用贪心（更简单更快）。

### 贪心可行性判断与证明流程

面试中最怕“凭感觉写了个贪心，结果过不了隐藏用例”。工程与竞赛验证贪心有一套固定排查路径：**先尝试证伪，再严谨证明**。

```mermaid
flowchart TD
    S["提出局部最优贪心猜想"] --> C1["构造极端小样例尝试证伪<br/>如非对称面额 / 超长覆盖区间 / 负权重"]
    C1 --> Q1{"找到反例了吗？"}
    Q1 -->|"找到反例：贪心不成立"| D1{"反例能否靠事后替换挽回？"}
    D1 -->|"能：撤销最差历史选择"| R1["升级为反悔贪心<br/>排序 + 优先队列（堆）"]
    D1 -->|"不能：子问题强耦合"| R2["果断转向动态规划 DP / 搜索"]

    Q1 -->|"未找到反例：进入证明"| P1{"选择证明工具"}
    P1 -->|"排序/配对/调度类"| P2["交换论证（Exchange Argument）<br/>把最优解与贪心首处分歧互换，结果不变差"]
    P1 -->|"步步推进/覆盖类"| P3["数学归纳（Greedy Stays Ahead）<br/>归纳证明每一步贪心边界都不落后于任意解"]
    P2 --> OK["证明成立：确认贪心并检查排序溢出与边界"]
    P3 --> OK
```

### 经典贪心 vs 动态规划边界对照

很多题目只差一个约束条件，就会从 $O(n \log n)$ 贪心滑向必须 DP：

| 问题家族 | 贪心成立的场景 | 贪心失效的反例（必须改用 DP / 其他） | 根本原因 |
|------|------|------|------|
| **零钱兑换** | 规范货币体系（如 `[1, 5, 10, 25]`）凑最少硬币 | **`[1, 3, 4]` 凑 `6`**：贪心先拿 `4` 得到 `4+1+1`（3 枚），最优解为 `3+3`（2 枚） | 非规范面额下，大面额可能破坏剩余子问题的凑法，需用 [完全背包 DP](../dynamic-programming/knapsack-dp) |
| **背包问题** | **分数背包**（物品可拆分）：按单位价值 `v/w` 降序拿满 | **0-1 背包**（物品不可拆）：容量 `5`，物品 `(w=3,v=4)` 与两件 `(w=2,v=3)`，贪心性价比选不出全局最优 | 不可拆导致剩余空间产生“碎片浪费” |
| **区间调度** | **无权**最多不重叠区间：按右端点升序贪心 | **带权**最大收益不重叠区间：早结束的短区间收益极低，晚结束的长区间收益极高 | 目标从计数变为加权求和，需按右端点排序 + 二分 + DP |
| **最短路** | **非负权图** Dijkstra：每次确定距离源点最近的未访问点 | **含负权边图**：绕远路后再走负权边可能比当前最短点更短 | 负权边破坏了“已确定最短距离永不再变小”的单调性，需用 Bellman-Ford |
| **截止时间调度** | 所有任务耗时相同，按收益降序安排 | 耗时与截止时间均不同（如课程表 III / LeetCode 630） | 单纯按截止时间或耗时排序都有反例，需按截止时间排序 + **大顶堆反悔替换耗时最长任务** |

## 常见贪心模式

### 区间贪心

按**结束时间**排序，优先选结束早的（给后续留更多空间）：

```java
// 求最多不重叠区间数
public int maxNonOverlapping(int[][] intervals) {
    Arrays.sort(intervals, (a, b) -> a[1] - b[1]);  // 按结束时间排序（含极大负坐标时改用 Integer.compare(a[1], b[1]) 防溢出）
    int count = 0, end = Integer.MIN_VALUE;
    for (int[] interval : intervals) {
        if (interval[0] >= end) {  // 不重叠
            count++;
            end = interval[1];
        }
    }
    return count;
}
```

**交换论证：为什么是结束时间而不是开始时间？**

这是面试官最爱追问的点。不背结论，能手推的简洁证明：

```
假设最优解是区间序列 OPT = [a₁, a₂, ..., aK]。
贪心解首选区间记为 g（结束最早）。

若 a₁ = g，贪心与 OPT 首选一致，递归中后续子问题 ✓
若 a₁ ≠ g：由于 g.end ≤ a₁.end（g 是结束最早），
         g 不会与 a₂...aK 重叠（因为 a₁ 也不重叠）。
         把 OPT 中的 a₁ 换成 g，得到同样 K 个区间的另一组最优解 ✓

结论：总存在一个最优解首选贪心选择，贪心正确。
```

把替换过程画成时间轴更直观：

```text
OPT:   [==== a1 ====]       [=== a2 ===]   [== a3 ==]
Greedy:  [== g ==]          [=== a2 ===]   [== a3 ==]
                 ^ g.end <= a1.end，替换 a1 绝不会撞上 a2，且为后续留下更大空余
```

**反例证明"为什么不能按开始时间"**：

```
区间 [0, 10], [2, 3], [4, 5]
按开始时间排序 → [0, 10] 在首位，选中后后面都被挡住 → 只选 1 个
按结束时间排序 → [2, 3], [4, 5], [0, 10] → 选 2 个 ✓
```

**交换论证的常见贪心场景：**

| 题型 | 排序依据 | 理由 |
|------|------|------|
| 不重叠区间数 / 活动安排 | 结束时间升序 | 给后续留最多空间 |
| 射爆气球最少箭数（LeetCode 452） | 结束时间升序 | 箭射在最早结束区间的右端点，尽可能顺带刺穿更多重叠气球 |
| 拼接最大数 / 最小数（LeetCode 179） | `(a+b)` vs `(b+a)` 字典序 | 相邻两数交换若使拼接更大则必换，满足严格弱序传递性 |
| 最少会议室（LeetCode 253） | 开始时间升序 + 小顶堆 | 按开始时间扫描，小顶堆维护各会议室最早结束时间以决定复用还是新开 |

### 跳跃贪心

维护当前能到达的最远位置：

```java
// 判断能否到达终点
public boolean canJump(int[] nums) {
    int maxReach = 0;
    for (int i = 0; i < nums.length; i++) {
        if (i > maxReach) return false;  // 到不了这里
        maxReach = Math.max(maxReach, i + nums[i]);
    }
    return true;
}
```

进阶变形 **跳跃游戏 II（LeetCode 45）** 要求最少步数：用 `curEnd` 记录当前这一跳能覆盖的右边界，`nextFarthest` 记录下一跳能到达的最远位置；每次遍历抵达 `curEnd` 时步数加 1 并把 `curEnd` 推进到 `nextFarthest`。这正是**隐式 BFS 分层**的贪心化简，时间 $O(n)$、空间 $O(1)$。

### 环形起点与任务调度贪心

除了区间和跳跃，面试高频还有两类依赖**数学性质剪枝**的贪心：

1. **加油站（LeetCode 134）**：环路上有 `n` 个加油站，加油量 `gas[i]`、开往下一站耗油 `cost[i]`，求能绕环一周的唯一起点。
   - **关键推论**：若从 `start` 出发一路累计油量 `tank >= 0`，首次在站 `i` 处变成 `tank < 0`，那么 **`[start, i]` 之间的任意站点 `k` 都不可能是合法起点**。原因是到达 `k` 时携带的余油 $\ge 0$，连带着余油从 `k` 出发都过不了 `i`，从 `k` 空箱出发更不可能过 `i`。因此可以直接跳过整段，把起点重置为 `i + 1`。
   - 同时统计全环总净油量 `totalTank`：只要 `totalTank >= 0`，环路必然存在合法起点。

```java
public int canCompleteCircuit(int[] gas, int[] cost) {
    int totalTank = 0, curTank = 0, start = 0;
    for (int i = 0; i < gas.length; i++) {
        int diff = gas[i] - cost[i];
        totalTank += diff;
        curTank += diff;
        if (curTank < 0) {
            start = i + 1; // [start, i] 全部排除
            curTank = 0;
        }
    }
    return totalTank >= 0 ? start : -1;
}
```

2. **任务调度器（LeetCode 621）**：相同任务之间必须冷却 `n` 个时间片，求完成全部任务的最短时间。
   - **贪心直觉**：出现频次最高的任务（设频次为 `maxFreq`，并列最高频的任务有 `maxCount` 种）决定了时间轴的骨架。先安排 `maxFreq - 1` 个长度为 `n + 1` 的桶，最后补上最后一轮的 `maxCount` 个任务，框架总长 `(maxFreq - 1) * (n + 1) + maxCount`。
   - 如果其余任务种类极多，把桶内空槽全填满后还有溢出，此时完全不需要任何待命（Idle）时间片，答案直接取 `Math.max(tasks.length, frameLen)`。

### 反悔贪心（排序 + 优先队列）

当简单贪心存在反例、但历史决策之间可以“择优替换”时，用大顶堆或小顶堆维护已选集合实现**反悔贪心**。以 **课程表 III（LeetCode 630）** 为例：每门课有耗时 `duration` 和截止日 `lastDay`，求最多能修完几门课。

- 先按 `lastDay` 升序排列，优先处理截止最早的课程。
- 依次加入课程并把 `duration` 压入大顶堆；若总耗时 `totalTime` 超出当前课程的 `lastDay`，就从堆顶弹出耗时最长的那门课（无论它是旧课还是刚加入的新课）。
- **交换论证直觉**：总课数保持不变，但已占用时间严格变小，为后续课程留出更多余量。

```java
public int scheduleCourse(int[][] courses) {
    Arrays.sort(courses, (a, b) -> Integer.compare(a[1], b[1]));
    PriorityQueue<Integer> maxHeap = new PriorityQueue<>((a, b) -> Integer.compare(b, a));
    int totalTime = 0;
    for (int[] c : courses) {
        totalTime += c[0];
        maxHeap.offer(c[0]);
        if (totalTime > c[1]) {
            totalTime -= maxHeap.poll(); // 反悔：退掉耗时最长的课程
        }
    }
    return maxHeap.size();
}
```

## 例题 1：[分发饼干（LeetCode 455）](https://leetcode.cn/problems/assign-cookies/)

### 题目描述

每个孩子有一个胃口值 `g[i]`，每块饼干有一个尺寸 `s[j]`。当 `s[j] >= g[i]` 时可以满足孩子 i。求最多能满足几个孩子。

### 思路分析

1. 排序：孩子按胃口从小到大，饼干按尺寸从小到大
2. 贪心：用最小的能满足的饼干去满足胃口最小的孩子
3. 双指针遍历两个数组

### 完整代码

```java
public int findContentChildren(int[] g, int[] s) {
    Arrays.sort(g);
    Arrays.sort(s);
    int child = 0, cookie = 0;
    while (child < g.length && cookie < s.length) {
        if (s[cookie] >= g[child]) {
            child++;  // 满足了一个孩子
        }
        cookie++;  // 无论是否满足，这块饼干都用掉了
    }
    return child;
}
```

### 复杂度分析

- **时间**：O(n log n + m log m)，排序为主
- **空间**：O(1)（不计排序空间）

## 例题 2：[跳跃游戏（LeetCode 55）](https://leetcode.cn/problems/jump-game/)

### 题目描述

给定非负整数数组 `nums`，每个元素代表在该位置可以跳的最大长度。判断能否到达最后一个位置。

### 思路分析

1. 维护当前能到达的最远位置 `maxReach`
2. 遍历数组，每个位置更新 `maxReach = max(maxReach, i + nums[i])`
3. 如果某个位置 `i > maxReach`，说明到不了这里，返回 false

### 完整代码

```java
public boolean canJump(int[] nums) {
    int maxReach = 0;
    for (int i = 0; i < nums.length; i++) {
        if (i > maxReach) return false;
        maxReach = Math.max(maxReach, i + nums[i]);
    }
    return true;
}
```

### 复杂度分析

- **时间**：O(n)
- **空间**：O(1)

## 推荐练习

| 题号 | 题名 | 难度 | 一句话提示 |
|------|------|------|------|
| [455](https://leetcode.cn/problems/assign-cookies/) | 分发饼干 | 简单 | 排序 + 双指针贪心 |
| [55](https://leetcode.cn/problems/jump-game/) | 跳跃游戏 | 中等 | 维护最远可达位置 |
| [45](https://leetcode.cn/problems/jump-game-ii/) | 跳跃游戏 II | 中等 | 贪心求最少跳跃次数 |
| [134](https://leetcode.cn/problems/gas-station/) | 加油站 | 中等 | 累计净油量，贪心选起点 |
| [435](https://leetcode.cn/problems/non-overlapping-intervals/) | 无重叠区间 | 中等 | 按结束时间排序，区间贪心 |
| [763](https://leetcode.cn/problems/partition-labels/) | 划分字母区间 | 中等 | 记录每个字母最后出现位置，贪心分割 |
| [122](https://leetcode.cn/problems/best-time-to-buy-and-sell-stock-ii/) | 买卖股票的最佳时机 II | 中等 | 所有上涨段都买入，贪心 |
| [406](https://leetcode.cn/problems/queue-reconstruction-by-height/) | 根据身高重建队列 | 中等 | 按身高降序排列后逐个插入 |

## 面试常问 & 怎么答

### 怎么证明贪心是对的？

最常用的是**交换论证**：假设存在一个不同于贪心的最优解，交换其中一步为贪心选择，证明结果不会更差。如果面试时不确定能否用贪心，可以先说思路再提"可以用交换论证证明"。

### 贪心和动态规划怎么选？

如果问题有**最优子结构**且贪心选择性质成立（局部最优→全局最优），用贪心。如果贪心不成立（比如 0-1 背包），就必须用 DP。面试时如果不确定，先尝试贪心，发现反例再转 DP。

### 区间问题为什么按结束时间排序？

按结束时间排序后，优先选结束早的区间，给后续区间留出最多空间。按开始时间排序不行，因为开始早但结束晚的区间会占用太多空间。

## 看到什么就先想到这类

- "区间调度/最多不重叠区间"→ 按结束时间排序贪心
- "跳跃到终点/最少跳跃次数"→ 维护最远可达位置
- "分配资源使满足数最多"→ 排序后匹配
- "能否到达/覆盖/完成"→ 贪心模拟
- "买卖股票（不限次数）"→ 所有上涨段贪心
