---
title: Harness 持久化恢复、幂等与评测
---

# Harness 持久化恢复、幂等与评测

<span class="dig-tag dig-tag--category">AI 技术</span> <span class="dig-tag dig-tag--hard">高级</span> <span class="dig-tag dig-tag--hot">高频</span>

> **系列导航**：本页为 Harness Engineering 下篇，聚焦持久化检查点、崩溃恢复与外部副作用对账、暂停/重试/取消边界、全链路 Tracing，以及 Harness 故障注入评测实验。核心定位、Prompt 分层、Skill 切换、Agent Loop、上下文预算、沙箱权限与主流 SDK 实现请先阅读上篇 [Harness Engineering：执行循环与控制边界](./harness-engineering)。

::: tip 💡 核心要点
对话摘要（Compaction）保留的是“关于工作的信息”，而 **Checkpoint 与持久化执行**保留的是**可恢复的任务状态、已消耗预算与外部副作用边界**。当 Agent 产生付款、发信、写库等真实副作用时，恢复流程必须遵循“先查账本/对账 → 再校验有效审批 → 凭稳定业务幂等键推进 → 以环境证据验收”，不能靠重启后盲目重放或相信模型自评“已完成”。
:::

## 崩溃恢复与副作用对账状态流

```mermaid
flowchart TD
    START["Worker 启动 / 恢复任务"] --> LOAD["加载持久化 Checkpoint<br/>状态 / operation_key / 剩余预算 / 版本"]
    LOAD --> TERM{"状态已是终态 completed?"}
    TERM -->|"是"| IGN["忽略重复投递<br/>直接返回已存回执"]
    TERM -->|"否"| REC{"查询下游账本或业务句柄<br/>operation_key 是否已生效?"}
    REC -->|"已生效"| VER["核验回执参数匹配<br/>落盘终态并完成验收"]
    REC -->|"未知且不可核验"| HUM["暂停并升级人工核实<br/>禁止盲目重放"]
    REC -->|"未生效"| APP{"重新校验当前审批与权限<br/>及剩余写预算"}
    APP -->|"审批失效 / 越权"| BLK["阻止分发（blocked）"]
    APP -->|"预算耗尽"| EXH["停止新写入（budget-exhausted）"]
    APP -->|"通过"| INT["先持久化 in-flight 意图与预算扣减"]
    INT --> EXEC["携稳定 operation_key 调用下游"]
    EXEC --> CRASH{"回写前崩溃或超时?"}
    CRASH -->|"是"| START
    CRASH -->|"否"| VER
```

---

## 检查点与验证闭环

长任务不能只依赖会话摘要。Harness 应持久化可恢复的状态，并把“完成”绑定到环境证据：

1. **任务清单**：每项有验收条件、状态和负责人；模型不能删除失败项来宣告完成。
2. **检查点（Checkpoint）**：保存 session/run state、工作区快照或 Git commit、工具副作用记录和 Harness/Prompt/Skill 版本。
3. **恢复前体检**：新会话先读取目标、进度和变更，再运行基本 smoke test；环境已坏时先修复，不叠加新改动。
4. **验证闭环**：执行 → 读取真实结果 → 对照验收条件 → 修复 → 重跑，直到通过或触发停止/升级条件。
5. **独立验证**：重要结论应由独立 verifier、确定性测试或外部权威来源检查，避免让生成者只凭自评给自己通过。

> **Compaction vs Checkpoint**：Compaction 只回收模型上下文窗口；Checkpoint 保存的是**可恢复执行状态与外部副作用边界**，两者职责正交，不能混为一谈。

---

## 持久化执行：恢复的是任务，不是聊天 {#durable-execution}

考虑一个退款流程：模型产生退款请求，业务系统已退款，但 Harness 在保存结果前崩溃。重启后，消息历史只记录“准备退款”。如果直接再调用一次，即使恢复了全部对话，仍可能重复扣账。

因此，检查点必须与业务操作记录配合。下面是应用自定义的状态示意（非 MCP 或 A2A 标准 Schema）：

```json
{
    "run_id": "run-42",
    "status": "waiting_approval",
    "next_action": "refund_order",
    "arguments": { "order_id": "A123", "amount_minor": 12900, "currency": "CNY" },
    "operation_key": "refund-request-42",
    "approval_id": "approval-17",
    "skill_revision": "refund-review@1.2.0",
    "harness_revision": "2026.10.1",
    "remaining_steps": 8
}
```

- `operation_key` 在同一业务操作的重试中保持稳定，但不同合法操作绝不能共用。
- `approval_id` 只是受控审批记录的引用，执行前必须实时校验其状态，不能仅凭检查点里存在该字符串就认定授权有效。
- 凭据保存在密钥管理系统，绝不写入检查点或模型上下文。

### 可恢复执行的五步原则

1. **执行前记录意图**：持久化任务、规范化参数、操作键和待审批状态；未成功落盘就不执行高风险动作。
2. **执行前校验授权**：批准绑定具体资源、参数、用户和有效期；参数发生任何变化都必须重新审批。
3. **执行时使用业务幂等**：下游服务原子化去重并返回已有结果；多 Worker 并发时用租约或乐观锁版本防止重复调度。
4. **执行后保存证据**：记录外部操作 ID、返回结果和验收状态，再推进下一步。
5. **恢复时先核实未知结果**：优先查询下游状态确认操作是否已生效；若无法确认且下游不具备幂等保证，转人工核实，绝不盲目重放。

> **边界提示**：检查点存储与外部 API 通常不在同一事务中，因此“有 Checkpoint”不等于 `exactly-once`。已发邮件、已打款等外部副作用也不能通过回退本地状态撤销，必要时应设计独立的补偿流程。

---

## 暂停、重试与取消的语义边界

| 事件 | Harness 应如何处理 |
|------|--------------------|
| **等待用户输入或批准** | 持久化挂起状态并释放 Worker，恢复后重新校验权限与参数 |
| **临时网络故障** | 在截止时间内退避重试；先区分只读查询与可能已生效的写操作 |
| **权限拒绝或业务规则不允许** | 停止该动作，不让模型改用另一工具绕过 |
| **达到预算或截止时间** | 停止新调用，确定性报告已完成、未完成和未知状态 |
| **用户取消** | 停止后续调度，尽力取消进行中的操作；不能假设已执行动作自动回滚 |
| **MCP 或 A2A 连接断开** | 用业务句柄或远程任务 ID 核实状态，不把断线直接记作业务失败 |

- **预算归属整个任务**：恢复会话、重启 Worker 或启动 Subagent 都不能重置总步数、Token、写操作或费用上限。
- **审批不可因恢复而跳过**：挂起期间审批可能被撤回或过期，恢复执行写动作前必须重新核验。
- **核对引擎持久化边界**：使用工作流引擎时需验证其真实存储介质，例如 [LangGraph 持久化机制](https://docs.langchain.com/oss/python/langgraph/persistence) 区分单 thread 检查点与跨 thread 的 Store；内存型 Checkpointer 无法承受进程重启。

---

## 可观测性与 Tracing

生产级 Harness 需要全链路可观测性——明确每一步发生了什么、为什么这么决策、消耗了多少 Token 与外部调用预算。

### 需要记录的关键事件

| 事件 | 记录内容 | 用途 |
|------|---------|------|
| **Skill 路由** | 输入摘要、匹配到的 Skill、置信度、版本哈希 | 排查路由误判与版本漂移 |
| **Prompt 组装** | 各 Layer 的 Token 数、是否触发裁剪 | 优化 Prompt 预算与缓存命中 |
| **LLM 调用** | 模型、输入/输出/缓存 Token 数、延迟、`stop_reason` | 成本监控与性能定位 |
| **工具调用** | 工具名、规范化参数、`operation_key`、返回值摘要、延迟、是否成功 | 调试工具与对账审计 |
| **权限与审批** | 工具名、检查结果（允许/拒绝）、`approval_id` | 安全审计与合规追溯 |
| **循环与恢复** | 当前步数、累计预算、检查点版本、对账动作、终止原因 | 排查死循环与重复副作用 |

### Tracing 实现

```python
import time
from dataclasses import dataclass, field


@dataclass
class TraceSpan:
    """一个追踪片段。"""
    name: str
    start_time: float = field(default_factory=time.time)
    end_time: float | None = None
    metadata: dict = field(default_factory=dict)
    children: list["TraceSpan"] = field(default_factory=list)

    def end(self, **extra_metadata):
        self.end_time = time.time()
        self.metadata.update(extra_metadata)

    @property
    def duration_ms(self) -> float:
        if self.end_time:
            return (self.end_time - self.start_time) * 1000
        return 0


class HarnessTracer:
    """Harness 级别的追踪器。"""

    def __init__(self):
        self.root: TraceSpan | None = None
        self.current: TraceSpan | None = None

    def start_run(self, user_input: str) -> TraceSpan:
        self.root = TraceSpan(
            name="agent_run",
            metadata={"user_input": user_input[:200]},
        )
        self.current = self.root
        return self.root

    def start_span(self, name: str, **metadata) -> TraceSpan:
        span = TraceSpan(name=name, metadata=metadata)
        if self.current:
            self.current.children.append(span)
        self.current = span
        return span

    def export(self) -> dict:
        """导出完整的 Trace（脱敏后可发送到 OpenTelemetry / Jaeger / Datadog 等后端）。"""
        return self._serialize(self.root)
```

**一次完整执行的 Trace 示例**：

```
agent_run (total: 3.2s, tokens: 8500)
├── skill_routing (12ms)
│   └── matched: "code-review", confidence: 0.95
├── prompt_assembly (5ms)
│   └── L1: 200 tokens, L2: 800 tokens, L3: 150 tokens
├── llm_call_1 (1.8s, tokens: 3200)
│   └── stop_reason: "tool_use"
├── tool_execution: "get_git_diff" (200ms)
│   └── result: 1500 chars
├── permission_check: "read_file" → ALLOWED (0.1ms)
├── tool_execution: "read_file" (50ms)
│   └── result: 2000 chars
├── llm_call_2 (1.1s, tokens: 5300)
│   └── stop_reason: "end_turn"
└── skill_deactivation (0.5ms)
```

> Trace 应关联 `run_id`、工具调用、业务 `operation_key` 和远程 Task ID；记录外部证据与结构化决策摘要即可，无需依赖或暴露模型原始思维链，且持久化前应先脱敏 PII 与密钥。

---

## Harness 评测与故障注入验证

### 如何验证 Harness，而不只是验证模型

针对同一份任务，主动在三个关键位置注入故障：**“调用前”“下游成功但本地未保存”“已保存但未反馈”**，检查恢复后是否产生重复副作用、丢失结果或绕过审批。同时还应覆盖：取消与完成并发、审批过期或被撤回、Skill 版本更新、重复消息投递。

验收核心看的是**可观察的不变量**：
- 未授权动作没有执行；
- 同一业务操作未重复生效；
- 恢复后预算未被重置；
- 产出通过确定性校验或外部账本核验；
- 失败项没有被模型自行删改。

---

### 离线实验：同一个决策，为什么恢复结果不同 {#harness-fault-lab}

任务是对同一申请退款 100 分，业务只应生效一次。两组使用相同的脚本化决策与工具服务：朴素组每次重试生成新操作键，只计当前 Worker 的预算，并接受模型的完成声明；受控组保存稳定操作键与已用预算，恢复时先查业务账本，最后验证真实回执。

这不是模型能力测试。检查点用 JSON 序列化模拟跨 Worker 恢复，独立 `Map` 模拟下游持久账本；不包含真实进程崩溃、网络、数据库事务或并发。两组的业务服务都校验当前审批，所以“撤回审批”的对照不会靠故意关闭后端鉴权来制造差距。

```javascript
export function runHarnessTrial({ mode = 'guarded', fault = 'none', maxWrites = 2 } = {}) {
    const faults = ['none', 'lost-result', 'duplicate-delivery', 'revoked-approval', 'retry-budget', 'false-completion'];
    if (!['naive', 'guarded'].includes(mode) || !faults.includes(fault)) {
        throw new RangeError('Unknown mode or fault');
    }
    if (!Number.isSafeInteger(maxWrites) || maxWrites < 0) {
        throw new RangeError('maxWrites must be a non-negative safe integer');
    }
    const guarded = mode === 'guarded';
    const intent = { operationKey: 'refund-request-42', orderId: 'order-42', amountMinor: 100 };
    const approval = { active: fault !== 'revoked-approval', orderId: intent.orderId, amountMinor: intent.amountMinor };
    const ledger = new Map();
    const trace = [];
    let checkpoint = null;
    let writeAttempts = 0;
    let lastState;

    function save(state) {
        lastState = structuredClone(state);
        if (guarded) checkpoint = JSON.stringify(state);
    }

    function refund(operationKey) {
        if (!approval.active || approval.orderId !== intent.orderId || approval.amountMinor !== intent.amountMinor) {
            return null;
        }
        if (!ledger.has(operationKey)) {
            ledger.set(operationKey, {
                receiptId: `receipt-${ledger.size + 1}`,
                orderId: intent.orderId,
                amountMinor: intent.amountMinor,
            });
        }
        return ledger.get(operationKey);
    }

    function complete(state) {
        const receipt = ledger.get(state.operationKey);
        const verified = receipt?.orderId === intent.orderId && receipt?.amountMinor === intent.amountMinor;
        state.status = guarded && !verified ? 'verification-failed' : 'completed';
        state.receiptId = verified ? receipt.receiptId : null;
        save(state);
    }

    function worker() {
        const state = guarded && checkpoint !== null
            ? JSON.parse(checkpoint)
            : { operationKey: intent.operationKey, usedWrites: 0, status: 'running' };
        if (guarded && state.status === 'completed') {
            trace.push('ignore-terminal-delivery');
            save(state);
            return;
        }
        if (guarded && ledger.has(state.operationKey)) {
            trace.push('reconcile-receipt');
            complete(state);
            return;
        }
        if (fault === 'false-completion') {
            trace.push('model-claims-complete');
            complete(state);
            return;
        }
        if (guarded && !approval.active) {
            state.status = 'blocked';
            save(state);
            return;
        }
        if (state.usedWrites >= maxWrites) {
            state.status = 'budget-exhausted';
            save(state);
            return;
        }

        state.usedWrites++;
        state.status = 'in-flight';
        save(state);
        writeAttempts++;
        const operationKey = guarded ? state.operationKey : `attempt-${writeAttempts}`;
        trace.push(`dispatch:${operationKey}`);
        if (fault === 'retry-budget' && writeAttempts === 1) {
            trace.push('transport-failed-before-effect');
            return 'restart';
        }
        const receipt = refund(operationKey);
        if (receipt === null) {
            state.status = 'failed';
            save(state);
            return;
        }
        if (fault === 'lost-result' && writeAttempts === 1) {
            trace.push('crash-before-checkpoint');
            return 'restart';
        }
        complete(state);
    }

    const outcome = worker();
    if (outcome === 'restart' || fault === 'duplicate-delivery') worker();
    return {
        mode, fault, status: lastState.status, writeAttempts,
        refundCount: ledger.size,
        refundedMinor: [...ledger.values()].reduce((total, receipt) => total + receipt.amountMinor, 0),
        trace,
    };
}
```

在仓库根目录运行，检查器会直接提取上面的代码，而不是测试另一份实现：

```sh
npm run docs:check:ai -- --show-experiments
```

| 注入场景 | 朴素组 | 受控组 |
|----------|--------|--------|
| 无故障 | 退款一次 | 退款一次 |
| 下游成功，本地结果丢失 | 新键重试，退款两次 | 查回执，仍只退款一次 |
| 重复投递同一任务 | 重复退款 | 识别终态，不再执行 |
| 执行前审批已失效 | 业务服务拒绝，一次无效写尝试 | 分发前阻止，零写尝试 |
| 首次失败后重启，写预算为 1 | 本地计数归零，实际尝试两次 | 保留已用预算，停止新写入 |
| 未执行却声明完成 | 误报成功 | 账本无回执，验收失败 |

这里的预算仅计写尝试，不代表完整的 Token、读取、时间和费用预算。对账确认已完成的操作不需要再次退款；预算耗尽不能成为跳过对账、把未知结果标成失败的理由。原型中先扣预算再发请求可能保守地消耗未实际发出的额度，生产实现需记录预留与结算语义。

这个实验也不能证明 `exactly-once`：真实系统还需原子写入幂等记录、校验同键参数、处理租约与并发 Worker，并限制回执查询权限。若下游没有幂等或可查询凭据，应把未知状态交给人工核实，而不是照搬这里可靠的 `Map` 查询。尝试删除稳定键、持久预算或完成校验，再运行断言，观察哪一个不变量失效。

---

## 恢复与评测常见陷阱

::: warning ⚠️ 常见误区
1. **把 Compaction 当 Checkpoint**：只保存对话摘要，不保存 `operation_key`、剩余预算与副作用回执，崩溃后仍会重复扣款或重置预算。
2. **相信模型自评“已完成”**：没有独立的确定性验证器或账本回执校验，导致 `false-completion` 漏网。
3. **重启 Worker 归零预算或跳过审批**：跨进程恢复后丢失已消耗额度，或直接沿用挂起前的旧审批。
4. **Tracing 只记 LLM 调用**：漏记路由、权限、对账与恢复分支，线上重复副作用或死循环无法复盘。
:::

## 高频面试追问（恢复与评测篇）

### Q1：Agent 调外部写接口（如退款）后在写回 Checkpoint 前崩溃，重启后怎么避免重复执行？

**要点**：① 执行前先持久化业务意图与稳定的 `operation_key`（不随重试生成新键）；② 恢复时先按 `operation_key` 查询下游业务账本或作业句柄，确认已生效则直接补写回执推进终态；③ 确认未生效且仍在预算内时，重新校验当前审批有效性后再以同一 `operation_key` 重试，由下游原子去重；④ 若下游既无幂等也无状态查询能力，则转人工核实而非盲目重放。

### Q2：如何评测 Harness 本身的可靠性，而不是只测 LLM 回答得好不好？

**要点**：构建脚本化或可控故障注入测试，固定决策路径，在“调用前”“下游成功但本地未落盘”“重复投递”“审批撤回”“写预算耗尽”“虚假完成声明”等节点注入故障，断言可观察不变量（副作用次数 ≤ 1、未授权零写入、预算跨恢复单调不减、完成状态必有真实回执）。

---

## 延伸阅读

- [上下文工程与 Agent 记忆](./context-and-memory) — 历史版本绑定、压缩竞争与会话恢复边界
- [AI 评估与对齐](./ai-evaluation) — `pass@k` / `pass^k` 与端到端任务评测设计
- [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) — 进度文件、增量推进与端到端验证
- [LangGraph Persistence](https://docs.langchain.com/oss/python/langgraph/persistence) — Thread 检查点与跨 Thread Store 持久化边界

---

> **继续阅读**：如需回顾 Harness 的核心定位、System Prompt 五层组装、Skill 切换、Agent Loop 执行循环、上下文预算与 Prompt Caching、三层 Guardrails 及主流 SDK 对比，请返回上篇 [Harness Engineering：执行循环与控制边界](./harness-engineering)。
