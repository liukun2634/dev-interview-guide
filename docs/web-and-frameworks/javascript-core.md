---
title: JavaScript 核心与异步运行机制
---

# JavaScript 核心与异步运行机制

<span class="dig-tag dig-tag--category">前端与全栈基础</span> <span class="dig-tag dig-tag--medium">⭐⭐⭐ 中等</span> <span class="dig-tag dig-tag--hot">🔥🔥🔥 高频</span>

::: tip 💡 核心要点
无论使用 React、Vue 还是 Node.js，线上疑难 Bug（闭包内存泄漏、回调丢失 `this`、状态更新时序错乱、并发请求打爆下游）大多直接落到 JavaScript 的**作用域与原型模型**、**`this` 绑定规则**以及**事件循环与 Promise 调度**上。理解运行时机制，比背诵 API 更能应对变体追问。
:::

---

## 1. 执行上下文、作用域链与闭包

### 1.1 执行上下文与变量提升

JavaScript 引擎执行全局代码或调用函数时，会创建对应的**执行上下文（Execution Context）**并压入调用栈（Call Stack），分为两个阶段：

1. **创建阶段**：初始化变量环境（`var` 与函数声明）、词法环境（`let`/`const`/`class`）、外部词法环境引用（`Outer`）以及 `this` 绑定。
2. **执行阶段**：逐行赋值并执行代码。

| 声明方式 | 作用域 | 提升行为 | 重复声明 |
|---------|--------|---------|---------|
| `var` | 函数作用域 / 全局 | 声明提升并初始化为 `undefined` | 允许（后覆盖前） |
| `let` / `const` | 块级作用域 `{}` | 声明提升但不初始化，进入**暂时性死区（TDZ）**，声明前访问抛 `ReferenceError` | 禁止（`SyntaxError`） |
| `function foo() {}` | 函数/块级（严格模式） | 声明与函数体整体提升 | 非严格模式下行为复杂，建议避免 |

### 1.2 词法作用域 vs 动态 `this`

这是 JavaScript 中最容易混淆的一组概念：

- **作用域链是静态的（词法作用域）**：函数查找自由变量时，沿着**函数定义时**所处的外层词法环境（内部槽 `[[Environment]]`）逐级向外查找，**与函数在哪里被调用无关**。
- **`this` 是动态的（除箭头函数外）**：普通函数的 `this` 在**函数被调用时**根据调用方式动态决定，与定义位置无关。

```javascript
const label = 'global';

function printLabel() {
  // label 按词法作用域查找（定义在全局，永远读到 'global'）
  // this 按调用点动态决定
  return `${label} | ${this?.label}`;
}

const box = {
  label: 'box',
  run() {
    const label = 'local-in-run';
    return printLabel.call(this);
  },
};

console.log(box.run()); // "global | box"
```

### 1.3 闭包与内存生命周期

当内部函数引用了外层词法环境中的变量，并且该内部函数在其外层函数返回后依然可达（例如被返回、挂到事件监听或定时器上），外层词法环境中被捕获的变量就不会随外层执行上下文出栈而销毁——这就是**闭包（Closure）**。

**闭包的 GC 生命周期**：只有当所有持有该外层词法环境引用的内部函数都不可达时，被捕获的变量才会被垃圾回收。

#### 常见闭包内存泄漏反例

**反例 1：定时器或 DOM 事件监听未解绑**

```javascript
// ❌ 反例：组件卸载后未清理监听与定时器，hugeReport 和 DOM 节点持续驻留内存
function mountDashboard(container, hugeReport) {
  const onResize = () => {
    container.dataset.rows = String(hugeReport.rows.length);
  };
  window.addEventListener('resize', onResize);

  const timerId = setInterval(() => {
    console.log('active rows:', hugeReport.rows.length);
  }, 5000);

  // ✅ 修复：返回清理函数，在组件卸载时显式解绑并置空大对象引用
  return () => {
    window.removeEventListener('resize', onResize);
    clearInterval(timerId);
  };
}
```

**反例 2：同作用域闭包共享词法环境，意外捕获大对象**

现代 JS 引擎（如 V8）通常会裁剪未被任何内部函数引用的外层变量，但**同一个外层函数作用域内创建的多个闭包共享同一份 Context 对象**。一旦某个短生命周期闭包（甚至死代码分支或 `eval`）捕获了大对象，另一个长期存活的闭包也会间接把它钉在内存中：

```javascript
// ❌ 反例：keepAlive 本身没用到 hugeBuffer，但与 logSize 共享同一词法 Context
function createHandler() {
  const hugeBuffer = new Uint8Array(50 * 1024 * 1024); // 50 MiB

  const logSize = () => hugeBuffer.byteLength;
  logSize(); // 即使 logSize 用完即弃，其所在作用域的 Context 已包含 hugeBuffer

  return function keepAlive() {
    return 'ok'; // 只要 keepAlive 可达，V8 共享 Context 可能导致 hugeBuffer 无法释放
  };
}

// ✅ 修复：隔离大对象所在块级作用域，或在不再需要时显式释放引用
function createSafeHandler() {
  let summarySize;
  {
    const hugeBuffer = new Uint8Array(50 * 1024 * 1024);
    summarySize = hugeBuffer.byteLength;
  } // 块级作用域结束后 hugeBuffer 与 keepAlive 无共享捕获

  return function keepAlive() {
    return summarySize;
  };
}
```

---

## 2. 原型链、继承与 `new` / `instanceof`

### 2.1 `prototype`、`__proto__` 与 `Object.create` 关系图

JavaScript 基于原型委托实现属性查找，需要区分两个不同概念：

- **`prototype`（显式原型属性）**：只有构造函数（普通函数、`class`）拥有，指向将来通过 `new` 创建的实例所共享的原型对象（箭头函数没有 `prototype`）。
- **`[[Prototype]]`（隐式原型链，历史访问器 `__proto__`，标准读写用 `Object.getPrototypeOf` / `Object.create`）**：**每个对象都有**，属性查找时沿此链逐级向上，直到 `null`。

```mermaid
flowchart LR
    p["实例 p = new Person('Ada')"]
    o["实例 o = Object.create(Person.prototype)"]
    Person["构造函数 Person"]
    PP["Person.prototype"]
    FP["Function.prototype"]
    OP["Object.prototype"]
    NULL["null"]

    p -->|"[[Prototype]] / __proto__"| PP
    o -->|"[[Prototype]] / __proto__"| PP
    Person -->|"prototype"| PP
    PP -->|"constructor"| Person
    Person -->|"[[Prototype]]"| FP
    PP -->|"[[Prototype]]"| OP
    FP -->|"[[Prototype]]"| OP
    OP -->|"[[Prototype]]"| NULL
```

- `Object.create(proto)` 直接创建一个 `[[Prototype]] === proto` 的新对象。传入 `null` 时（`Object.create(null)`）得到一个**没有原型链的纯净字典对象**，不会继承 `toString`、`constructor` 等属性，常用于避免原型污染。

### 2.2 `new` 操作符的执行步骤与手写实现

执行 `new Ctor(...args)` 时，引擎依次完成 4 件事：

1. 创建一个空对象，将其 `[[Prototype]]` 链接到 `Ctor.prototype`（若 `Ctor.prototype` 不是对象则回退为 `Object.prototype`）；
2. 将 `Ctor` 的 `this` 绑定到该新对象并执行构造函数；
3. 检查构造函数返回值：若返回的是**非 `null` 对象或函数**，则直接返回该返回值；
4. 否则（返回原始值或无 `return`）返回第 1 步创建的新对象。

```javascript
// 仅用于教学演示 ES5 普通构造函数执行步骤；
// 不等价于完整规范中的 Reflect.construct：无法构造 ES6 class（禁止直接 .apply 调用）、
// 依赖内部槽的内置构造器（如 Date/Map/Error）或无 prototype 的 bound constructor。
function myNew(Ctor, ...args) {
  if (typeof Ctor !== 'function') {
    throw new TypeError('Ctor must be a constructor function');
  }

  const proto =
    Ctor.prototype !== null &&
    (typeof Ctor.prototype === 'object' || typeof Ctor.prototype === 'function')
      ? Ctor.prototype
      : Object.prototype;

  const instance = Object.create(proto);
  const result = Ctor.apply(instance, args);

  const isObjectOrFn =
    result !== null && (typeof result === 'object' || typeof result === 'function');
  return isObjectOrFn ? result : instance;
}
```

### 2.3 `instanceof` 查找机制与边界

`left instanceof Right` 先检查 `Right[Symbol.hasInstance]`；若未自定义且 `Right` 可调用，则沿 `left` 的原型链向上查找 `Right.prototype`（对 bound function，规范按其 `[[BoundTargetFunction]]` 的 `prototype` 查找）：

```javascript
function myInstanceof(left, right) {
  if (right === null || (typeof right !== 'object' && typeof right !== 'function')) {
    throw new TypeError("Right-hand side of 'instanceof' is not an object");
  }
  // 1. 若右侧自定义了 Symbol.hasInstance，规范优先调用之
  const hasInstance = right[Symbol.hasInstance];
  if (hasInstance !== undefined && hasInstance !== Function.prototype[Symbol.hasInstance]) {
    if (typeof hasInstance !== 'function') {
      throw new TypeError('Symbol.hasInstance is not callable');
    }
    return Boolean(hasInstance.call(right, left));
  }
  if (typeof right !== 'function') {
    throw new TypeError("Right-hand side of 'instanceof' is not callable");
  }
  // 2. 原始值（string/number/boolean/symbol/bigint/null/undefined）直接返回 false
  if (left === null || (typeof left !== 'object' && typeof left !== 'function')) {
    return false;
  }
  const targetProto = right.prototype;
  if (targetProto === null || (typeof targetProto !== 'object' && typeof targetProto !== 'function')) {
    throw new TypeError("Function has non-object prototype in instanceof check");
  }

  let currentProto = Object.getPrototypeOf(left);
  while (currentProto !== null) {
    if (currentProto === targetProto) {
      return true;
    }
    currentProto = Object.getPrototypeOf(currentProto);
  }
  return false;
}
```
（注：普通 `myInstanceof` 无法直接读取 bound function 的内部槽 `[[BoundTargetFunction]]`，生产环境判断类型直接使用原生 `instanceof` / `Array.isArray`。）

> **跨 Realm 边界**：不同 `iframe` 或 Node `vm` 上下文各有独立的 `Array.prototype`，因此跨窗口传来的数组用 `arr instanceof Array` 会返回 `false`，判断数组应使用 `Array.isArray(arr)`。

### 2.4 `class` 语法糖与 ES6 继承的实质差异

虽然 `class` 底层仍基于原型链，但它**不只是简单的写法替换**，与 ES5 构造函数 + 寄生组合继承存在多处实质差异：

| 对比维度 | ES5 寄生组合继承 | ES6 `class extends` |
|---------|----------------|---------------------|
| **严格模式与提升** | 默认非严格；函数声明会提升 | 类体默认严格模式；处于 TDZ，声明前不可访问 |
| **调用约束** | 可当作普通函数直接调用 | 必须使用 `new` 调用，直接调用抛 `TypeError` |
| **原型方法可枚举性** | 挂在 `prototype` 上的方法默认可枚举 | 类方法默认 `enumerable: false` |
| **`this` 创建顺序** | **先创建子类 `this`**，再 `Parent.call(this)` 挂载属性 | **先由 `super()` 调用父类创建 `this`**（借助 `new.target` 指向子类）；子类在 `super()` 前访问 `this` 直接抛 `ReferenceError` |
| **继承内置类型** | 无法正确继承 `Array`、`Error`、`Map` 等带内部插槽的对象 | 可以完整继承内置构造器（实例真正拥有父类内部插槽） |
| **静态方法继承** | 需手动设置 `Object.setPrototypeOf(Sub, Super)` | 自动建立两条链：`Sub.prototype.__proto__ === Super.prototype` 且 `Sub.__proto__ === Super` |

---

## 3. `this` 四条绑定规则与箭头函数

### 3.1 四条绑定规则与优先级

对于**普通函数**，调用点决定 `this`，优先级从高到低依次为：

1. **`new` 绑定（最高）**：`new Foo()` 中 `this` 指向新实例；**即使是对 `bind` 返回的函数执行 `new`，也会覆盖 `bind` 绑定的上下文**。
2. **显式绑定**：`fn.call(ctx, a, b)`、`fn.apply(ctx, [a, b])`、`const bound = fn.bind(ctx)`。
   - 严格模式下传入 `null` / `undefined`，`this` 保持 `null` / `undefined`；非严格模式下会回退为全局对象（`globalThis`）。
   - `bind` 返回的函数是硬绑定，后续再用 `call`/`apply` 无法覆盖其 `this`（仅 `new` 可覆盖）。
3. **隐式绑定**：`obj.fn()` 中 `this` 指向紧邻调用点左侧的上下文对象 `obj`（链式调用 `a.b.fn()` 中指向 `b`）。
4. **默认绑定（最低）**：独立函数调用 `fn()`，严格模式下为 `undefined`，非严格模式下为全局对象。

### 3.2 箭头函数的 `this`

箭头函数**没有自己的 `this`、`arguments`、`super` 和 `new.target`**，也不能用 `new` 调用。函数体内的 `this` 直接沿词法作用域捕获外层最近一层非箭头函数的 `this`——因此 `call` / `apply` / `bind` 均无法改写箭头函数的 `this`。

### 3.3 经典反例：回调导致 `this` 丢失

把对象方法直接当作回调传给 `setTimeout`、事件监听器或数组高阶函数时，真正执行的是裸函数引用，隐式绑定被剥离，退化为默认绑定：

```javascript
class RetryCounter {
  constructor() {
    this.count = 0;
  }

  increment() {
    this.count += 1;
    return this.count;
  }
}

const counter = new RetryCounter();

// ❌ 反例：传递函数引用脱离了 counter 上下文，类体默认严格模式 → this 为 undefined → 抛 TypeError
setTimeout(counter.increment, 10);

// ✅ 修复 1：包装箭头函数，保留隐式调用点
setTimeout(() => counter.increment(), 10);

// ✅ 修复 2：显式 bind 锁定 this
setTimeout(counter.increment.bind(counter), 10);
```

> **工程权衡**：若在类字段中写成 `increment = () => { this.count += 1; }`，虽然永远不丢 `this`，但每个实例都会多分配一份函数对象，不再共享原型方法；在高频创建数万实例的数据对象上应避免这种写法，仅在组件事件处理等少量实例场景使用。

---

## 4. 事件循环（Event Loop）与宏任务 / 微任务

### 4.1 浏览器一帧内的执行顺序

HTML 规范将异步回调划分为两类队列：

- **任务（Task，俗称宏任务）**：`script` 整体脚本、`setTimeout` / `setInterval`、网络 I/O 回调、用户交互事件、`MessageChannel`。
- **微任务（Microtask）**：`Promise.then` / `catch` / `finally`、`queueMicrotask`、`MutationObserver`。

核心铁律：**每执行完一个宏任务（调用栈清空后），浏览器都会执行一次微任务检查点（Microtask Checkpoint），把当前微任务队列彻底清空（包括执行微任务期间新追加的微任务），然后才判断是否进入本帧渲染或取下一个宏任务。**

```mermaid
flowchart TD
    Start["取出 1 个宏任务<br/>(script / setTimeout / UI 事件 / I/O)"] --> Sync["同步执行直至调用栈清空"]
    Sync --> MicroCheck{"微任务队列<br/>是否为空?"}
    MicroCheck -->|"否"| RunMicro["执行队首微任务<br/>(Promise.then / queueMicrotask / MutationObserver)"]
    RunMicro -->|"期间新入队的微任务<br/>也在本轮继续清空"| MicroCheck
    MicroCheck -->|"是（已全部清空）"| RenderCheck{"是否到达渲染时机?<br/>(通常对齐屏幕刷新率，如 16.67ms)"}
    RenderCheck -->|"是"| Render["渲染阶段:<br/>requestAnimationFrame → Style → Layout → Paint → Composite"]
    Render --> NextTask["进入下一轮循环"]
    RenderCheck -->|"否"| NextTask
    NextTask --> Start
```

### 4.2 经典 `async/await` + `Promise` + `setTimeout` 混合推导题

下面这段代码涵盖了同步栈、`setTimeout`、`async/await` 以及链式 `.then` 的微任务入队时机：

```javascript
console.log('1: script start');

setTimeout(() => {
  console.log('2: setTimeout');
}, 0);

async function async1() {
  console.log('3: async1 start');
  await async2();
  console.log('4: async1 end');
}

async function async2() {
  console.log('5: async2');
}

async1();

new Promise((resolve) => {
  console.log('6: promise executor');
  resolve();
})
  .then(() => {
    console.log('7: promise then 1');
  })
  .then(() => {
    console.log('8: promise then 2');
  });

console.log('9: script end');
```

**准确输出顺序**：

```text
1: script start
3: async1 start
5: async2
6: promise executor
9: script end
4: async1 end
7: promise then 1
8: promise then 2
2: setTimeout
```

**逐行推导（聚焦微任务入队时机）**：

1. **同步阶段（第一个宏任务 `script`）**：
   - 打印 `1: script start`；
   - `setTimeout` 注册回调 `T1`（打印 `2`）到宏任务队列；
   - 调用 `async1()`：同步打印 `3: async1 start`，随即同步调用 `async2()` 并打印 `5: async2`。`async2()` 是 `async` 函数，返回一个**已 fulfilled 的 Promise**；
   - 执行到 `await async2()`：`async1` 在此处挂起，引擎将 `await` 后续恢复逻辑（打印 `4`）包装为微任务 **`M1`** 推入微任务队列（ECMAScript 2018+ 规范对原生 Promise 的 `await` 只需 1 个微任务 tick）；
   - `new Promise(executor)` 立即同步执行 `executor`，打印 `6: promise executor` 并调用 `resolve()` 使该 Promise 立即 fulfilled；
   - 第一个 `.then(cb7)` 发现上游 Promise 已 fulfilled，立即把 `cb7` 作为微任务 **`M2`** 推入微任务队列；**注意**：第二个 `.then(cb8)` 挂在第一个 `.then` 返回的 **pending Promise** 上，此时 **`cb8` 尚未入队**；
   - 打印 `9: script end`，同步调用栈清空。
2. **清空微任务队列**：
   - 取出 `M1`：恢复 `async1` 执行，打印 `4: async1 end`；
   - 取出 `M2`：执行 `cb7`，打印 `7: promise then 1`；`cb7` 正常返回，使第一个 `.then` 返回的 Promise 变为 fulfilled，**此时才将 `cb8` 作为微任务 `M3` 入队**；
   - 微任务队列尚未清空，继续取出 `M3`：打印 `8: promise then 2`；
   - 微任务队列彻底清空。
3. **下一个宏任务**：
   - 取出 `T1`，打印 `2: setTimeout`。

> **进阶辨析（常考变体）**：如果把 `async2()` 改为 `async function async2() { console.log('5: async2'); return Promise.resolve(); }`，输出中 `7` 会跑到 `4` 前面！原因是 `async` 函数显式返回一个 Promise 时，规范会通过 `PromiseResolveThenableJob` 解包该 Promise，多消耗 **2 个微任务 tick**，导致 `4` 延后到 `8` 之后才执行。

---

## 5. Promise 工程实战与并发调度器手写

### 5.1 四个并发组合方法语义对比

| 方法 | 成功条件 | 失败条件 | 空数组 `[]` 行为 | 典型场景 |
|------|---------|---------|----------------|---------|
| `Promise.all(list)` | 全部 fulfilled（按输入顺序返回结果数组） | 任一 rejected 立即 reject（**其余进行中任务不会自动取消**） | 立即 fulfilled 为 `[]` | 强依赖多路接口全部成功才能渲染页面 |
| `Promise.allSettled(list)` | 全部敲定（永远 fulfilled，返回 `{ status, value \| reason }[]`） | 永不 reject | 立即 fulfilled 为 `[]` | 批量通知、多卡片独立降级展示 |
| `Promise.race(list)` | 首个敲定的为 fulfilled | 首个敲定的为 rejected | **永远保持 pending** | 配合超时 Promise 做请求超时控制 |
| `Promise.any(list)` | 任一 fulfilled 立即 resolve 该值 | 全部 rejected 才 reject `AggregateError` | 立即 reject `AggregateError` | 多副本/多 CDN 源站竞速取最快可用结果 |

> **工程提醒**：`Promise.all` 或 `Promise.race` 提前结束时，未完成的 `fetch` 请求仍会继续占用连接与带宽，生产代码应配合 `AbortController` 主动中止剩余请求。

### 5.2 手写带并发上限的异步任务调度器 `runWithConcurrency`

高频手写需求：给定一组返回 Promise 的任务工厂函数 `tasks` 和最大并发数 `limit`，要求：

1. 同时运行中的任务数不超过 `limit`；
2. 全部完成后按**输入顺序**返回结果数组（而非完成顺序）；
3. 正确处理空数组、非法 `limit`、`limit > tasks.length`；
4. 无论任务是异步 reject 还是**同步 `throw`**，都能正确传播异常，并在失败后不再派发剩余未开始任务，同时避免产生未捕获的 `UnhandledPromiseRejection`。

```javascript
/**
 * 按最大并发数执行异步任务列表，保序返回结果。
 * @template T
 * @param {Iterable<() => Promise<T> | T>} tasks 返回值或 Promise 的任务函数集合
 * @param {number} limit 最大并发数（正整数）
 * @returns {Promise<T[]>}
 */
async function runWithConcurrency(tasks, limit) {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new RangeError('limit must be a positive integer');
  }

  const taskList = Array.from(tasks);
  const total = taskList.length;
  if (total === 0) {
    return [];
  }

  const results = new Array(total);
  let nextIndex = 0;
  let hasFailed = false;

  async function worker() {
    while (!hasFailed && nextIndex < total) {
      const currentIndex = nextIndex++;
      try {
        // await 同时接住同步 throw 与异步 reject，并支持返回普通值的任务
        results[currentIndex] = await taskList[currentIndex]();
      } catch (err) {
        hasFailed = true;
        throw err;
      }
    }
  }

  // 只启动必要数量的 worker，避免 limit > total 时空转
  const workerCount = Math.min(limit, total);
  const workers = Array.from({ length: workerCount }, () => worker());

  // Promise.all 挂载了全部 worker，即便多个在途任务同时失败也不会触发 UnhandledPromiseRejection
  await Promise.all(workers);
  return results;
}
```

**关键设计细节说明**：

- **为什么用 `async function` 声明外层函数**：保证参数校验失败（如 `limit = 0`）也返回 rejected Promise，而不是同步抛异常导致调用方 `.catch()` 漏接。
- **为什么 `nextIndex++` 无需加锁**：JS 单线程执行，`const currentIndex = nextIndex++` 在 `await` 之前原子完成，不会出现两个 worker 拿到同一个索引。
- **如何扩展为 `allSettled` 语义或支持取消**：若业务希望失败不中断其余任务，可在 `catch` 中记录 `{ status: 'rejected', reason: err }` 而不置 `hasFailed`；若希望 fail-fast 时连在途 HTTP 请求也一并取消，可传入共享 `AbortController` 并在 `catch` 中调用 `controller.abort(err)`。

---

## 6. 条件变化追问

### Q1：Node.js 事件循环与浏览器有什么关键差异？

- **阶段模型不同**：浏览器规范围绕宏任务队列、微任务检查点与渲染管线组织；Node.js 底层基于 **libuv**，将事件循环划分为 6 个固定阶段：`timers`（`setTimeout`/`setInterval`）→ `pending callbacks` → `idle, prepare` → `poll`（I/O 回调与阻塞等待）→ `check`（`setImmediate`）→ `close callbacks`。
- **微任务清空时机（版本变化坑）**：Node.js v10 及更早版本是在**整个阶段队列跑完后**才清微任务；**Node.js v11+ 已与浏览器对齐——每执行完一个宏任务回调立刻清空微任务队列**。
- **`process.nextTick` 与 `setImmediate`**：
  - `process.nextTick` 拥有独立的高优先级微任务队列，在每次回调结束后**先于** `Promise.then` 微任务清空；滥用递归 `process.nextTick` 会直接饿死 I/O。
  - 在主模块顶层同时调用 `setTimeout(fn, 0)` 和 `setImmediate(fn)`，先后顺序受进程启动耗时影响而**不确定**；但如果在 I/O 回调内部（位于 `poll` 阶段）同时调用二者，由于下一阶段必定是 `check`，**`setImmediate` 总是先于 `setTimeout(fn, 0)` 执行**。

### Q2：为什么微任务死循环会彻底卡死页面渲染，而 `setTimeout` 递归不会？

看第 4 节的流程图就能直接推出原因：浏览器只有在**当前微任务队列彻底清空之后**，才有机会进入渲染阶段（`rAF` / Layout / Paint）或调度下一个用户点击/滚动宏任务。

```javascript
// ❌ 彻底卡死渲染与交互：队列永远无法清空，主线程永远进不到渲染阶段
function starveRender() {
  queueMicrotask(starveRender);
}

// ⚠️ 持续占用部分 CPU，但每轮宏任务结束后允许渲染与响应用户输入（嵌套 >5 层还会被钳位到 ≥4ms）
function periodicTask() {
  setTimeout(periodicTask, 0);
}
```

同理，**把耗时计算拆成多个 `Promise.then` 并不能解决页面掉帧**——它们依然全挤在同一帧渲染前跑完。真正把长任务切片并让出主线程给渲染，必须使用宏任务边界（如 `scheduler.yield()`、`MessageChannel` 或 `setTimeout`），或迁移到 Web Worker。

### Q3：如果把 `Promise.all` 里的任务数从 5 个增加到 1000 个会怎样？

`Promise.all` 不会限制并发数，传入 1000 个请求会瞬间发起 1000 次网络调用：浏览器端会撞到同源 HTTP/1.1 6 连接上限导致后续请求在队列中排队超时，Node.js 端则可能瞬间打爆下游服务、连接池或文件描述符上限（`EMFILE`）。此时必须改用如第 5.2 节的 `runWithConcurrency(tasks, limit)` 限制并发窗口，并结合超时与退避重试策略。

---

## 看到什么就先想到这类

| 关键词 / 现象 | 立刻联想到 |
|--------------|-----------|
| 内存只涨不降、切换页面后 DOM 释放不掉 | 闭包捕获大对象 / 事件监听与定时器未解绑 / 同作用域共享 Context |
| `Object.create(null)`、`instanceof` 跨 iframe 失效 | 原型链终点 `null`、跨 Realm 原型不相等、用 `Array.isArray` |
| `class extends` 子类里访问 `this` 报 `ReferenceError` | ES6 继承必须先调 `super()` 由父类构造 `this` |
| 事件回调 / `setTimeout` 里 `this` 变成 `undefined` | 隐式绑定丢失退化为默认绑定，用箭头函数或 `bind` 修正 |
| `async/await` 与 `.then` 执行顺序推导 | 同步栈 → 清空全部微任务 → 渲染机会 → 下一个宏任务；`async` 返回 Promise 多 2 tick |
| 批量请求并发控制、超时取消 | `runWithConcurrency`、四个 `Promise` 组合器失败语义、`AbortController` |
| 长任务拆分后依然掉帧 | 错用微任务切片导致渲染饿死，改用 `scheduler.yield()` / `MessageChannel` / Worker |
