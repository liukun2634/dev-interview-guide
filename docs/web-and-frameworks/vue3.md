---
title: Vue 3 核心原理与选型
---

# Vue 3 核心原理与选型

<span class="dig-tag dig-tag--category">Web 与框架</span> <span class="dig-tag dig-tag--hard">深入</span>

::: tip 核心要点
Vue 3 的性能与开发体验建立在两条并行的设计主线上：**运行时基于 `Proxy` 的细粒度依赖追踪**（精准定位受影响的副作用，避免整棵组件树盲目重算），以及**编译期模板静态分析驱动的靶向虚拟 DOM 更新**（通过静态提升、PatchFlags 与 Block Tree 将 Diff 复杂度从全树节点数降至动态节点数）。理解这两条主线的协作方式，就能看透 Vue 3 与 React 的核心工程权衡。
:::

---

## 1. 响应式系统深潜

### 1.1 Proxy + Reflect 为什么优于 Object.defineProperty

Vue 2 使用 `Object.defineProperty` 递归劫持对象已有属性的 getter/setter，存在三个结构性局限：无法拦截属性的新增与删除（需要 `Vue.set`）、无法原生监听数组下标赋值与 `length` 变化（需要重写 7 个数组变异方法）、初始化时必须深度遍历整棵对象树。

Vue 3 改用 ES6 `Proxy` 代理整个对象本身，并配合 `Reflect` 完成默认行为转发：

```ts
function createReactive<T extends object>(target: T): T {
  return new Proxy(target, {
    get(target, key, receiver) {
      // 关键：把 receiver 传给 Reflect.get，确保 getter 内部的 this 指向 Proxy
      const res = Reflect.get(target, key, receiver)
      track(target, key)
      // 惰性代理：只有真正读取到嵌套对象时才递归包装，降低初始化开销
      return typeof res === 'object' && res !== null ? createReactive(res) : res
    },
    set(target, key, value, receiver) {
      const oldVal = Reflect.get(target, key, receiver)
      const result = Reflect.set(target, key, value, receiver)
      if (!Object.is(oldVal, value)) {
        trigger(target, key)
      }
      return result
    },
    deleteProperty(target, key) {
      const hadKey = Object.prototype.hasOwnProperty.call(target, key)
      const result = Reflect.deleteProperty(target, key)
      if (hadKey && result) trigger(target, key)
      return result
    },
  })
}
```

**为什么必须用 `Reflect.get(target, key, receiver)` 而不能直接写 `target[key]`？**

假设原对象存在计算属性 getter：`get fullName() { return this.first + this.last }`。如果直接返回 `target[key]`，getter 执行时的 `this` 会绑定到原始对象 `target`，导致 `this.first` 和 `this.last` 绕过 `Proxy`、无法触发 `track`。通过 `Reflect.get(target, key, receiver)` 将 `this` 绑定回代理对象 `receiver`，嵌套读取才会完整进入依赖图。

### 1.2 依赖数据结构与 track / trigger 链路

Vue 3 运行时维护全局三层嵌套结构：`WeakMap<target, Map<key, Set<ReactiveEffect>>>`（Vue 3.4+ 在底层引入了基于版本计数与双向链表的 `Dep` 优化以减少 `Set` 频繁删建，逻辑等价于下述映射关系）：

- **外层 `WeakMap`**：以原始目标对象 `target` 为键。当组件卸载、对象不再被业务代码引用时，GC 可直接回收该对象及其全部依赖表，避免内存泄漏。
- **中层 `Map`**：以属性名 `key` 为键，精确区分同一对象的不同字段。
- **内层 `Dep`（依赖集合）**：保存所有依赖该字段的副作用函数（组件渲染函数、`computed`、`watch`）。

```mermaid
flowchart TD
    A["读取响应式数据 state.count"] --> B["Proxy get 拦截器"]
    B --> C{"activeEffect 是否存在"}
    C -->|"否 (非追踪上下文)"| D["直接返回属性值"]
    C -->|"是"| E["track(target, key)"]
    E --> F["targetMap: WeakMap&lt;target, depsMap&gt;"]
    F --> G["depsMap: Map&lt;key, Dep&gt;"]
    G --> H["Dep 收集当前 ReactiveEffect"]

    I["修改响应式数据 state.count = 2"] --> J["Proxy set 拦截器"]
    J --> K{"Object.is(oldVal, newVal)"}
    K -->|"值未变"| L["跳过通知"]
    K -->|"值变化"| M["trigger(target, key)"]
    M --> G
    G --> N["取出受影响的 ReactiveEffect 列表"]
    N --> O{"是否存在自定义 scheduler"}
    O -->|"有 (组件渲染 / computed / watch)"| P["交给调度器 (标脏或入微任务队列)"]
    O -->|"无"| Q["同步立即执行 effect.run()"]
```

**分支切换与依赖清理（Cleanup）**：若渲染逻辑包含 `state.ok ? state.text : 'fallback'`，当 `state.ok` 变为 `false` 后，后续修改 `state.text` 不应再触发重渲染。每次副作用重新执行前会清理旧依赖关联并按本次实际读取路径重新收集（Vue 3.4+ 通过 `trackId` 版本比对复用未变依赖，避免反复删除重建集合）。

### 1.3 ref、reactive、computed 与 watch 机制对比

| API | 底层实现 | 适用数据 | 惰性求值与缓存 | 典型使用边界 |
|-----|----------|----------|----------------|--------------|
| `ref` | `RefImpl` 类（通过 `value` getter/setter 触发 `track`/`trigger`；若传入对象内部自动转 `reactive`） | 原始值与对象均可 | 否 | 官方推荐作为默认首选，整体替换引用（如 `list.value = newList`）不丢响应性 |
| `reactive` | `Proxy` 直接代理对象 | 普通对象、数组、`Map`、`Set` | 否 | 适合强内聚表单/状态对象；整体重新赋值或直接解构会断开响应式链接 |
| `computed` | 内部封装带 `dirty` 标志位和 `scheduler` 的 `ReactiveEffect` | 派生纯计算状态 | **是**（依赖变化只标脏，读取 `.value` 才重算） | 替代模板内复杂表达式；切忌在 getter 内写异步请求或修改外部状态 |
| `watch` | 显式监听 getter / `ref` / 数组，自定义 `scheduler` 比对新旧值 | 需要 `oldVal` 或精确触发条件的副作用 | 默认惰性（可配 `immediate: true`） | 路由参数变化拉取接口、表单字段防抖保存 |
| `watchEffect` | 立即运行回调，自动收集**同步执行期间**读取到的全部依赖 | 多依赖联动副作用 | 否（立即执行） | 依赖项明确且无需旧值时更简洁，但 `await` 之后读取的依赖不会被追踪 |

#### 为什么解构 `reactive` 会丢失响应性？`toRefs` 如何解决？

```ts
const state = reactive({ count: 0, title: 'demo' })

// 错误：解构出的是普通数字 0（按值拷贝），不再经过 Proxy 的 get/set
let { count } = state
count++ // 不会触发视图更新，也不会修改 state.count

// 正确：toRefs 为每个属性生成一个 ObjectRefImpl，其 getter/setter 转发回原 Proxy
const { count: countRef } = toRefs(state)
countRef.value++ // 实际执行 state.count++，响应式链接完整保留
```

#### `computed` 的惰性脏标记（Dirty Flag）与 3.4+ 值未变短路

1. 首次读取 `double.value` 时，执行计算函数并收集上游依赖（如 `count`），将缓存写入 `_value` 并置 `_dirty = false`。
2. 当 `count.value++` 触发 `trigger` 时，`computed` 的自定义 `scheduler` **不会立刻重新计算**，而是将 `_dirty = true` 并通知依赖该 `computed` 的下游副作用。
3. 直到组件渲染或代码真正再次读取 `double.value` 时才重算。在 Vue 3.4+ 中，若重算出的新值与旧值 `Object.is` 相等（例如 `const isEven = computed(() => count.value % 2 === 0)`，或布尔阈值未翻转），则不再触发下游组件重渲染。

---

## 2. 编译时驱动的虚拟 DOM 与 Diff 优化

通用虚拟 DOM（如早期 React）面临一个根本矛盾：**模板里 80% 的节点是静态不变的，但每次更新都要重新创建整棵 VNode 树并递归逐层比对**。Vue 3 利用单文件组件模板受限的语法边界，在**编译期**提取出“哪些节点永远不变、哪些节点的哪个属性会变”，让运行时直接跳过静态子树。

```mermaid
flowchart LR
    T["SFC 模板 (.vue)"] --> P["编译器静态分析"]
    P --> O1["1. 静态提升<br/>Static Hoisting"]
    P --> O2["2. 补丁位掩码<br/>PatchFlags"]
    P --> O3["3. 区块树收集<br/>Block Tree + dynamicChildren"]

    O1 --> R["运行时 Render"]
    O2 --> R
    O3 --> R

    R --> U["组件状态变更更新"]
    U --> D{"是否稳定 Block"}
    D -->|"是"| F["直接遍历扁平 dynamicChildren<br/>按 PatchFlag 靶向更新 DOM"]
    D -->|"否 (v-for 列表)"| L["双端预处理 + LIS 最长递增子序列<br/>最小化 DOM 移动次数"]
```

### 2.1 四大协同优化机制

1. **静态提升（Static Hoisting）**
   - 纯静态节点被提升到 `render` 函数外部，仅在模块加载时创建一次 VNode，后续重渲染直接复用引用。
   - 当连续静态节点超过阈值（默认 20 个）时，编译器进一步合并为 `createStaticVNode`，挂载时直接通过 `innerHTML` 一次性插入，大幅降低 VNode 内存与创建成本。

2. **PatchFlags（位掩码靶向更新）**
   - 编译器为动态 VNode 打上整型位掩码（如 `1 /* TEXT */`、`2 /* CLASS */`、`4 /* STYLE */`、`8 /* PROPS */` 并附带 `dynamicProps: ['id']`）。
   - 运行时 `patchElement` 通过按位与 `if (patchFlag & PatchFlags.TEXT)` 直接修改 `el.textContent`，彻底跳过 `props` 全量遍历对比。

3. **Block Tree 与 `dynamicChildren`**
   - 单个模板根节点（以及每个 `v-if` 分支、`v-for` 节点）作为一个 **Block**。创建 Block 时开启栈收集，将内部所有带 PatchFlag 的后代节点（无论嵌套多深）展平记录到 `block.dynamicChildren` 数组中。
   - 更新时，渲染器不再深度递归整棵子树，而是线性遍历 `dynamicChildren`。**Diff 复杂度从 $O(\text{模板总节点数})$ 降为 $O(\text{动态节点数})$**。
   - **为什么 `v-if` / `v-for` 必须自立为子 Block？** 因为它们会改变 DOM 树结构，不能并入父 Block 的固定下标数组；子 Block 自身作为父 Block 的一个动态项参与协调。

4. **Keyed Diff 中的双端预处理与最长递增子序列（LIS）**
   对于动态增删重排的 `v-for` 列表（无法靠固定位置比对），Vue 3 的 `patchKeyedChildren` 分五步执行：
   - **步骤 1-2（头尾同步）**：分别从头部和尾部向中间逐一比对相同 `key` 节点，快速收缩中间乱序区间。
   - **步骤 3-4（纯新增/纯删除快路径）**：若旧序列或新序列已走完，直接批量挂载或卸载剩余节点。
   - **步骤 5（未知乱序段 + LIS）**：
     - 为新列表中间段建立 `keyToNewIndexMap`，遍历旧列表中间段卸载不存在的节点、修补可复用节点，并记录映射数组 `newIndexToOldIndexMap`（新位置对应的旧下标）。
     - 若检测到节点顺序发生交叉（`moved = true`），对 `newIndexToOldIndexMap` 计算**最长递增子序列（LIS，贪心 + 二分查找，$O(n \log n)$）**。
     - **核心收益**：LIS 中的节点彼此相对顺序已经是正确的，**完全不需要移动 DOM**；算法倒序遍历新列表，仅挂载新节点并移动不在 LIS 中的节点，使昂贵的真实 DOM 移动操作达到理论最少。

---

## 3. Composition API、生命周期与异步调度

### 3.1 `<script setup>` 与 Composables 的心智模型

`<script setup>` 是编译期语法糖：顶层声明的变量、函数和导入组件自动暴露给模板，免去手写 `return` 对象，并借助编译宏（`defineProps`、`defineEmits`、`defineModel`、`defineExpose`）在编译阶段生成类型与运行时校验代码，不增加额外运行时包袱。

| 维度 | Vue 3 Composables | Vue 2 Mixins | React Hooks |
|------|-------------------|--------------|-------------|
| 执行时机 | `setup()` 在组件创建时**仅执行一次** | 选项合并到组件实例 | **每次组件重渲染**都会重新执行 |
| 调用顺序限制 | **无限制**（可在条件/循环中调用，但不建议把生命周期钩子放异步回调后） | 无 | **严格限制**（不可在条件/循环中调用，因依赖 Fiber 链表下标对齐） |
| 闭包过期问题 | 极少（`ref.value` 始终指向最新引用） | 无 | 常见（`useEffect`/`useCallback` 漏写依赖引发 Stale Closure） |
| 来源与命名冲突 | 显式解构重命名，来源清晰、TS 推导完整 | 多 Mixin 隐式合并，属性来源不明、易覆盖冲突 | 显式返回值解构，来源清晰 |
| `props` 读取注意 | 不可直接解构 `props`（除非启用 Vue 3.5+ Reactive Props Destructure 或用 `toRefs`） | 通过 `this.prop` 访问 | 每次渲染拿到最新 `props` 对象，可直接解构 |

**为什么 Vue Composable 没有“不能写在 `if` 里”的 Hook 顺序规则？**
React 函数组件无独立实例状态槽，必须依赖每次渲染时 Hook 调用次序严格一致来按索引读取 Fiber 节点上的状态链表。而 Vue 组件的 `setup()` 只运行一次，状态直接存在于闭包的 `ref`/`reactive` 对象中，后续更新由响应式依赖图精确驱动，不需要重新运行 `setup()` 来找回状态。

### 3.2 `nextTick` 微任务批处理与调度队列

如果在同一次点击回调里循环执行 100 次 `count.value++`，Vue 不会重渲染 100 次 DOM：

```mermaid
sequenceDiagram
    participant Code as "业务代码 (同步栈)"
    participant Proxy as "响应式 trigger"
    participant Sched as "调度器 queueJob"
    participant Micro as "微任务队列 (Promise.then)"
    participant DOM as "真实 DOM"

    Code->>Proxy: count.value = 1
    Proxy->>Sched: queueJob(renderJob) 去重入队
    Sched->>Micro: 注册单次 flushJobs 微任务
    Code->>Proxy: count.value = 2 ... 100
    Proxy->>Sched: renderJob 已在队列，忽略重复入队
    Code->>Micro: nextTick(cb) 追加回调到同一微任务链后
    Note over Code: 同步脚本执行完毕，释放调用栈
    Micro->>Sched: flushJobs() 按组件父子 ID 升序执行
    Sched->>DOM: 执行一次 patch 更新真实 DOM
    Micro->>Code: 执行 nextTick(cb)，此时可安全读取新 DOM 尺寸
```

**调度执行顺序细节**：
1. `flush: 'pre'` 的 `watch` 回调（默认）：在组件 DOM 更新前执行，保证状态在渲染前就绪。
2. 组件 `renderJob`：按组件创建 `uid` 从小到大排序（**先父后子**），避免父组件更新导致子组件白白渲染两次，且若父组件销毁了子组件可跳过无效更新。
3. `flush: 'post'` 的 `watch` / `watchPostEffect` 与 `nextTick` 回调：此时真实 DOM 已完成更新，可安全读取 `el.scrollHeight` 或初始化依赖 DOM 尺寸的第三方图表库。

---

## 4. Vue 3 vs React 工程选型与实战避坑

### 4.1 Vue 3 vs React 工程权衡对比

| 维度 | Vue 3 | React (19 + React Compiler) |
|------|-------|-----------------------------|
| 更新触发模型 | **推拉结合的细粒度响应式**：数据变更直接定位受影响组件，无需父组件重渲染 | **不可变数据 + 自顶向下协调**：默认父渲染触发子渲染，靠 `memo`/React Compiler 剪枝 |
| 视图编写方式 | SFC 模板（HTML 超集，编译优化空间大）+ 可选 JSX | 纯 JSX（JavaScript 完全表达力，抽象自由度最高） |
| 状态管理 | **Pinia**（官方唯一推荐，轻量、原生 TS、无 mutation 样板） | **Zustand** / **Redux Toolkit** / **Jotai**（生态多元，需团队统一规范） |
| 全栈 / SSR 元框架 | **Nuxt 3/4**（Nitro 引擎、开箱约定强） | **Next.js**（RSC 生态与边缘能力最成熟，但心智复杂度也更高） |
| 性能下限与上限 | 默认性能下限高，中小型团队不易写出严重全树重渲染 | 架构弹性大，配合并发特性与 RSC 适合超大型复杂交互与多端复用 |
| 团队适配倾向 | 追求高交付效率、偏好清晰约定与低心智负担的中后台/业务研发团队 | 强 JavaScript/TS 工程化团队、需要深度自定义抽象或 React Native 跨端 |

关于 React 的 Fiber 调度与 Hooks 细节，可对照阅读 [React](./react) 与 [浏览器渲染与前端性能](./browser-and-performance)。

### 4.2 常见生产性能与内存陷阱

1. **大数据集误用深层响应式导致内存与 CPU 暴涨**
   - **现象**：将包含 5 万条记录的表格数组、ECharts/Three.js 实例存入 `ref()` 或 `reactive()`，首屏卡顿数秒、内存翻倍。
   - **根因**：深层 Proxy 包装会对每个访问到的子对象建代理、挂 `WeakMap` 依赖，而第三方类实例内部私有字段（`#private`）经 Proxy 转发还可能抛出 `TypeError`。
   - **解法**：不可变大数组使用 `shallowRef`（仅追踪 `.value` 整体替换，需要局部刷新时调 `triggerRef`）；第三方实例使用 `markRaw` 标记跳过代理。

2. **`v-for` 使用数组下标 `index` 做 `key` 引发状态错位**
   - **现象**：在列表头部插入或删除一项后，输入框里的用户输入、复选框勾选态粘到了错误行上。
   - **根因**：按 `index` 复用节点时，Diff 认为下标 `0` 还是原来的组件实例，保留了本地非受控 DOM 状态。
   - **解法**：始终使用稳定的业务唯一标识（如 `item.id`）；同时避免在同一元素上混写 `v-if` 与 `v-for`（Vue 3 中 `v-if` 优先级高于 `v-for`，会导致 `v-if` 中访问不到迭代变量报错，应在外层 `<template v-for>` 包裹或先用 `computed` 过滤）。

3. **`watchEffect` 中异步 `await` 之后依赖丢失**
   - **现象**：`watchEffect(async () => { const cfg = await fetchCfg(); doWork(state.filter) })` 里修改 `state.filter` 后不再重新触发。
   - **根因**：依赖收集依赖同步调用栈中的全局 `activeEffect`。遇到第一个 `await` 后函数交出控制权，`activeEffect` 被弹出，后续微任务恢复执行时读取的响应式属性无法被追踪。
   - **解法**：在 `await` 之前同步读取全部需要的响应式值，或改用显式源的 `watch([() => state.filter], ...)`。

4. **异步竞态与组件外副作用泄漏**
   - **竞态覆盖**：快速切换搜索词时，先发出的慢请求后返回覆盖了新结果。应在 `watch` / `watchEffect` 的 `onCleanup`（Vue 3.5+ 支持 `onWatcherCleanup`）中调用 `AbortController.abort()` 取消旧请求。
   - **内存泄漏**：在组件外（如全局 Store 或独立模块）创建的 `watch`/`computed` 不会随组件卸载自动停止，必须包裹在 `effectScope()` 中并在适当时机调用 `scope.stop()` 批量释放依赖。
