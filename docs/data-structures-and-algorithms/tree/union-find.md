---
title: 并查集（迁移说明）
search: false
outline: false
prev: false
next: false
---

# 并查集（Union-Find）

::: tip 💡 本专题已合并至图与搜索板块
为避免内容重复，全站唯一的完整并查集专题（包含基础模板、复杂度边界、迭代防栈溢出写法、典型例题与**带权并查集 / 除法求值**）已统一维护在 **[图与搜索 → 并查集](../graph-search/union-find)**。
:::

## 一句话摘要

并查集（Disjoint Set Union, DSU）用于高效维护**动态连通性**：支持查询两个元素是否属于同一集合（`find`）与合并两个集合（`union`）。将**路径压缩**与**按秩/按大小合并**结合后，单次操作均摊复杂度为 $O(\alpha(n))$。

## 完整内容直达

- **[标准模板、复杂度证明与迭代防栈溢出实现](../graph-search/union-find#通用思考框架)**
- **[典型例题：LC 547 省份数量与延伸题单](../graph-search/union-find#典型例题)**
- **[进阶变体：带权并查集（LC 399 除法求值）](../graph-search/union-find#带权并查集-lc-399-除法求值)**
- **[常见陷阱与面试高频追问](../graph-search/union-find#面试常问-怎么答)**

