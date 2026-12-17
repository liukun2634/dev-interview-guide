---
title: Agent Skills
---

# Agent Skills {#agent-skills-编写指南}

<span class="dig-tag dig-tag--category">AI 技术</span> <span class="dig-tag dig-tag--hard">⭐⭐⭐ 高级</span> <span class="dig-tag dig-tag--hot">🔥🔥 中频</span>

::: tip 💡 核心要点
Agent Skills 是一种开放的、基于文件系统的能力封装格式：用 `SKILL.md` 描述任务指令，并可附带脚本、参考资料和模板。它与 **A2A Agent Card 中的 `AgentSkill`**、SDK 中的专业 Agent / Handoff 不是同一个规范：前者交付可加载的实现，A2A 对外声明远程 Agent 的能力，SDK 则负责运行时编排。本页以 [Agent Skills 开放标准](https://agentskills.io) 为主线，并说明它与 MCP、A2A 和 Agent SDK 的关系。
:::

---

## 什么是 Agent Skill

广义上，Skill 是 Agent 的**能力单元**。但工程实践中至少有三种同名概念，必须先区分：

| 名称 | 本质 | 是否包含实现 | 典型载体 |
|------|------|-------------|---------|
| **Agent Skills 开放标准** | 可被 Agent 按需加载的知识与工作流包 | 是 | `SKILL.md` + scripts / references / assets |
| **A2A `AgentSkill`** | 远程 Agent 对外发布的能力描述 | 否，仅是能力广告 | Agent Card 的 `skills` 数组 |
| **SDK 专业 Agent / Handoff** | 应用内部的运行时编排方式 | 是，但由代码实现 | OpenAI Agents SDK、Claude Agent SDK 等 |

本文后文单独写 **Agent Skills** 时，默认指第一种开放标准。一个 Agent Skill 主要回答三个问题：

| 问题 | 对应要素 | 示例 |
|------|---------|------|
| **什么时候激活？** | `description` 中的适用场景 | 请求涉及审查 PR、检查代码风险 |
| **做什么？** | 指令（instruction） | 分析代码质量、检查安全漏洞、输出报告 |
| **依赖什么？** | 脚本、参考资料、环境与权限 | 运行 linter、读取规范、请求用户批准写操作 |

**类比**：如果 Agent 是一个多面手员工，那 Skill 就是他的**标准作业流程（SOP）**——遇到特定任务时，按照预设流程执行，而不是每次即兴发挥。

---

## 三个互补层次：Agent Skills、MCP 与 A2A

这三者不是互相替代的竞品，而是分别解决「如何教会 Agent」「如何连接工具」「如何委派给远程 Agent」的问题：

### 分层关系

```
┌─────────────────────────────────────────────────┐
│               Agent 能力体系                      │
├─────────────────────────────────────────────────┤
│  A2A (Agent2Agent Protocol)                     │
│  ├── Agent Card: 远程 Agent 对外声明能力           │
│  ├── Message / Task / Artifact: 跨 Agent 协作      │
│  └── 定位: 独立 Agent 之间的发现与任务委派          │
├─────────────────────────────────────────────────┤
│  MCP (Model Context Protocol)                   │
│  ├── Tools / Resources / Prompts                │
│  └── 定位: AI 应用与外部工具、数据源之间的接口       │
├─────────────────────────────────────────────────┤
│  Agent Skills                                   │
│  ├── SKILL.md + scripts/references/assets       │
│  └── 定位: 给 Agent 注入可复用的过程知识与工作流     │
└─────────────────────────────────────────────────┘
```

一个本地 Agent Skill 可以指导 Agent 调用 MCP Tools；一个 A2A Server 在执行远程任务时，也可以在内部加载 Agent Skills 并调用 MCP。三层可以组合，但彼此没有强制依赖。

### A2A 中的 `AgentSkill` 定义

A2A 的 `AgentSkill` 位于 Agent Card 的 `skills` 数组，描述远程 Agent 的能力、标签、例子及输入输出媒体类型。调用方据此评估是否委派任务，不会下载它的内部指令。

因此，一个代码审查 Agent 可以在 Card 中声明 `code-review`，内部却使用普通代码、多个 Agent 或本地 Skill。名称相同不意味着两种 Skill 是同一个对象。完整 Card、任务状态与协作流程已放到 [A2A 专题](./a2a#agent-card)；工具连接见 [MCP 专题](./mcp)。

### 当前格局对比

| 维度 | Agent Skills | A2A `AgentSkill` | MCP Tool |
|------|--------------|------------------|----------|
| **解决问题** | 如何给 Agent 复用知识和工作流 | 如何发现并委派给远程 Agent | 如何连接并调用外部能力 |
| **载体** | 本地/容器中的 Skill 目录 | Agent Card 中的描述对象 | MCP Server 暴露的 Tool Schema |
| **实现内容** | 指令、脚本、参考资料、模板 | 能力描述，不暴露内部实现 | 原子或聚合操作及输入输出 Schema |
| **主要选择者** | 模型根据 `description` 按需加载 | A2A 客户端或编排器 | 模型根据 Tool 描述调用 |
| **治理/标准** | agentskills.io 开放标准 | Linux Foundation A2A 项目 | MCP 开放协议 |
| **典型场景** | 代码审查 SOP、文档生成规范 | 跨组织研究 Agent 委派 | 查询数据库、调用 API、执行操作 |

---

## 能力封装与运行时实现形式

### 形式一：Agent Skills 标准目录（本文重点）

Agent Skills 不是任意 Prompt 文件，而是一个以 `SKILL.md` 为入口的目录。下面是**符合开放标准**的最小示例；自动选择主要依赖 `description`，`/review` 等显式调用语法由具体客户端决定，并不是标准 frontmatter 字段。

```markdown
---
name: code-review
description: 审查代码变更的正确性、安全性、性能和可维护性。在用户要求 review PR、检查 diff、分析代码风险或寻找潜在缺陷时使用。
---

## 目标与边界

只分析和报告问题，不修改文件，不创建提交，也不推送远程分支。

## 执行步骤

1. **读取变更文件**：使用 `git diff` 获取当前分支的变更内容
2. **逐文件审查**：对每个变更文件执行以下检查
   - 逻辑正确性：是否存在明显 bug 或边界条件遗漏
   - 安全性：是否引入 OWASP Top 10 漏洞（SQL 注入、XSS 等）
   - 代码风格：是否符合项目现有的命名和格式约定
   - 性能：是否存在明显的性能问题（如 N+1 查询、内存泄漏）
3. **输出报告**：按严重程度分类（Critical / Warning / Suggestion）

## 输出格式

### 审查摘要
- 变更文件数：X
- 问题总数：X（Critical: X, Warning: X, Suggestion: X）

### 问题列表
| 文件 | 行号 | 严重程度 | 问题描述 | 建议修改 |
|------|------|---------|---------|---------|
| ... | ... | ... | ... | ... |
```

**优点**：零代码、易编辑、版本管理友好
**扩展方式**：复杂逻辑可以放入 `scripts/`，大段参考资料可以放入 `references/`；因此它不只是静态 Prompt。

---

### 形式二：SDK 内部编排（相关概念，不等于 Agent Skills）

Agent SDK 可以用专业 Agent、Handoff、工具和权限实现相似的能力隔离，但这些代码对象不是 `agentskills.io` 定义的 Agent Skill。只有 SDK 明确加载 `SKILL.md` 目录时，才是在使用 Agent Skills 标准。

#### OpenAI Agents SDK（2025 年 3 月发布）

OpenAI Agents SDK（前身 Swarm）通过 `instructions` 定义专业 Agent，通过 `tools` 声明能力，通过 `handoffs` 转移对话控制权。它能实现与 Skill 类似的职责封装，但不是 Agent Skills 文件格式：

```python
from pathlib import Path
import subprocess
from agents import Agent, Runner, function_tool


# 将工具定义为简单的 Python 函数；按文件类型分发对应 linter，并严格检查返回码与 stderr
@function_tool
def run_linter(file_path: str) -> str:
    """对指定代码文件运行静态分析。仅支持 .py（Ruff）和 .js/.ts（ESLint）。"""
    suffix = Path(file_path).suffix.lower()
    if suffix == ".py":
        cmd = ["ruff", "check", file_path]
    elif suffix in {".js", ".ts"}:
        cmd = ["npx", "--no-install", "eslint", file_path]
    else:
        return f"ERROR: 不支持的文件类型 '{suffix}'，仅支持 .py/.js/.ts"

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    except FileNotFoundError:
        return f"ERROR: 未找到可执行命令 {cmd[0]}，请先检查运行环境依赖"
    except subprocess.TimeoutExpired:
        return f"ERROR: 静态分析超时: {' '.join(cmd)}"

    # Ruff / ESLint 退出码：0 表示无问题，1 表示发现规则告警，>=2 表示配置/路径/执行错误
    if result.returncode == 0:
        return "No issues found"
    if result.returncode == 1 and result.stdout.strip():
        return result.stdout.strip()
    detail = (result.stderr or result.stdout).strip() or "unknown error"
    return f"ERROR (exit={result.returncode}): {detail}"


@function_tool
def get_git_diff() -> str:
    """获取当前暂存区的代码变更。"""
    result = subprocess.run(
        ["git", "diff", "--cached"],
        capture_output=True, text=True, timeout=30
    )
    if result.returncode != 0:
        return f"ERROR (exit={result.returncode}): {result.stderr.strip()}"
    return result.stdout or "No staged changes"


# 专业 Agent：每个 Agent 专注于一个职责
code_review_agent = Agent(
    name="CodeReviewer",
    instructions="""你是一位资深代码审查专家。
    按以下步骤审查代码：
    1. 使用 get_git_diff 获取变更
    2. 使用 run_linter 对每个变更文件运行静态分析；若工具返回 ERROR，如实报告而非假定无问题
    3. 结合 lint 结果和你的判断，输出审查报告
    报告格式：Critical / Warning / Suggestion 分级""",
    tools=[run_linter, get_git_diff],
)

# Agent 之间通过 handoffs 实现控制权转移
# 用户意图不明确时，triage Agent 决定委派给哪个专业 Agent
triage_agent = Agent(
    name="Triage",
    instructions="根据用户意图，将任务委派给合适的专家 Agent。",
    handoffs=[code_review_agent],
)

# 运行
result = Runner.run_sync(triage_agent, "审查最近的代码变更")
print(result.final_output)
```

**关键模式**：
- **专业 Agent**：每个 Agent 专注于一个职责，但不是 `SKILL.md` 标准对象
- **Handoffs**：Triage Agent 充当路由器，通过 handoff 将任务委派给专业 Agent
- **Agent-as-Tool**：也可以将一个 Agent 注册为另一个 Agent 的 Tool，实现嵌套调用

#### Claude Agent SDK

Claude Agent SDK 把 Claude Code 的 Agent Loop、内置工具、权限、会话、MCP 和 Agent Skills 暴露为 Python / TypeScript 库。它与 Anthropic Client SDK 不同：前者替应用运行工具循环，后者直接调用 Messages API，工具循环由应用自己实现。

```python
import asyncio
from claude_agent_sdk import ClaudeAgentOptions, query


async def main():
    # 项目中的 .claude/skills/code-review/SKILL.md 会像在 Claude Code 中一样被发现。
    # 只读示例不预批准 Bash；Prompt 中的“不要修改”不能替代宿主权限。
    options = ClaudeAgentOptions(
        allowed_tools=["Read", "Glob", "Grep"],
        permission_mode="dontAsk",
    )
    async for message in query(
        prompt="审查当前分支中已提供的代码变更；不要修改文件。",
        options=options,
    ):
        print(message)


asyncio.run(main())
```

如果只使用 `anthropic` Client SDK，则工具定义中的 `input_schema` 是 Anthropic Messages API 的工具 Schema；它与 MCP 都使用 JSON Schema 描述输入，但不能因此称为“自动兼容 MCP”。应用仍需执行每个 `tool_use`，并将同一轮的所有执行结果作为 `tool_result` 返回。

#### MCP Server 作为 Skill 的工具层

当 Skill 需要调用标准化工具时，可以通过 MCP Server 提供：

```python
# MCP Server 定义工具（供任何 MCP 兼容的 Agent 调用）
from mcp.server import MCPServer

mcp = MCPServer("code-analysis")

@mcp.tool()
async def run_linter(file_path: str) -> str:
    """对指定文件运行代码静态分析。支持 .py/.js/.ts 文件。"""
    # 实际的 lint 逻辑
    ...

@mcp.tool()
async def check_security(file_path: str) -> str:
    """检查文件中的安全漏洞（OWASP Top 10）。"""
    ...

if __name__ == "__main__":
    mcp.run(transport="stdio")
```

**MCP 的价值**：Server 实现可在多个兼容 Host 中复用，但客户端仍需完成协议版本、认证授权、用户审批和宿主集成；“支持 MCP”不等于任意 Agent 无条件可调用。

---

### 各机制对比

除开放标准的 Skill 目录和 SDK 编排外，Dify、Coze 等低代码平台也提供自定义 YAML/JSON 工作流配置，字段因平台而异，不具备跨客户端可移植性。四类机制的核心区别如下：

| 维度 | Agent Skills 目录 | SDK 代码编排 | 平台配置 Schema | A2A Agent Card |
|------|------------|---------|------------|----------------|
| **上手难度** | 低 | 中 | 低-中 | 低 |
| **灵活性** | 中-高（可附脚本） | 高 | 取决于平台 | 低（只声明能力） |
| **标准化** | 高（agentskills.io） | SDK 特定 | 平台特定 | 高（A2A） |
| **跨客户端复用** | 支持兼容客户端 | 通常不支持 | 通常不支持 | 支持跨 Agent 委派，但不分发实现 |
| **适用场景** | 可移植的知识与工作流 | 复杂运行时编排 | 低代码平台工作流 | 独立 Agent 协作 |
| **典型产品** | Claude Code、Copilot、Codex、Gemini CLI | Claude / OpenAI Agents SDK | Dify、Coze 等 | A2A 兼容 Agent |

---

## Skill 发现、渐进加载与规范结构

Agent Skills 规范的核心理念是 **“上下文窗口是公共资源（The context window is a public good）”**——你的 Skill 与系统提示、对话历史和其他 Skill 元数据共享同一上下文预算，因此必须通过**三级渐进式披露（Progressive Disclosure）**按需加载，而不是启动时把全部文档塞进上下文。

### 标准目录与三级加载

```text
skill-name/
├── SKILL.md            # 必需：YAML frontmatter + Markdown 指令主体
├── references/         # 按需读入上下文的领域规范、API 细节、子类型模板
├── scripts/            # 确定性/重复性脚本（执行时源码通常不入上下文，输出仍占 token）
└── assets/             # 产出所需的模板、字体、静态资源
```

| 层级 | 内容 | 何时进入上下文 | 建议预算 |
|------|------|----------------|----------|
| **1. 元数据** | `name` + `description` | 会话启动 / 目录发现时 | 约 50–100 tokens / Skill |
| **2. 正文指令** | `SKILL.md` 正文 | 被模型选中或用户显式激活时 | 建议 &lt; 5000 tokens（通常 &lt; 500 行） |
| **3. 附带资源** | `references/` / `scripts/` / `assets/` | 正文明确指引、按需访问时 | 未访问不占上下文；引用保持浅层目录 |

### 标准 frontmatter 与存放位置

| 字段 | 必需 | 约束或含义 |
|------|------|------------|
| `name` | 是 | 1–64 字符；仅小写字母、数字和连字符，不得首尾连字符或连续连字符，且与父目录同名 |
| `description` | 是 | 1–1024 字符；说明“做什么 + 何时用 + 排除边界”，是自动发现的主依据 |
| `license` | 否 | 许可证名称或包内许可证引用 |
| `compatibility` | 否 | 1–500 字符；声明运行所需的系统依赖、网络或目标客户端要求（仅描述，不自动安装） |
| `metadata` | 否 | 键值扩展元数据（如作者、版本号） |
| `allowed-tools` | 否 | 实验性空格分隔预批准工具列表；客户端支持不一，不能当作 deny list |

::: warning ⚠️ 不要把自定义字段当成开放标准
`tools.forbidden`、`bash_constraints`、`trigger`、`priority` 等不是 `agentskills.io` 标准字段；Claude Code / VS Code 的 `disable-model-invocation`、`context: fork` 等也属于客户端扩展字段，使用前需确认目标宿主兼容性。常见发现路径包括项目级 `.agents/skills/`、`.claude/skills/`、`.github/skills/` 与用户级 `~/.agents/skills/`、`~/.copilot/skills/`，同名覆盖优先级以宿主实现为准；从外部仓库加载的 Skill 必须视作可执行软件先审计再启用。
:::

### 触发发现与冲突治理

绝大多数兼容宿主依赖模型读取 Skill Catalog 中的 `name` 与 `description` 做语义触发（用户也可通过客户端支持的 `/skill-name` 等显式激活）。因此触发质量几乎完全取决于 `description`：

| | `description` 写法 | 说明 |
|---|--------------------|------|
| ✅ 好 | `Extracts text and tables from PDFs, fills forms, and runs OCR. Use when working with PDF files or document extraction. Do NOT use for spreadsheets or general coding.` | 第三人称、写清对象与场景、用 `Do NOT use for...` 划清负边界 |
| ❌ 差 | `Helps with documents` / `I can help you process files` | 过宽或用第一人称，容易漏触发或与其他 Skill 抢触发 |

**与 SDK Handoff 的区别**：OpenAI Agents SDK 的 `handoffs` 是通过 Triage Agent 在内部专业 Agent 间转移控制权，属于运行时编排而非 `SKILL.md` 触发标准。当多个 Skill 重叠时，优先通过细化对象与负边界、合并高度重叠流程、编写正反触发评测，以及对有副作用的 Skill 禁用模型自动调用来治理。

---

## 指令设计、权限边界与常见反模式

### 写好正文的核心准则

1. **只补模型不知道的信息**：默认模型已具备通用编程与常识，重点写项目特定约定、领域规格、易错 gotchas 与验收标准，不科普基础概念。
2. **自由度匹配任务风险**：确定性/高风险任务（数据库迁移、发布、格式校验）给明确步骤、脚本退出码和严格输出模板；开放式任务（架构建议、创意设计）给原则、参考起点与红线，避免死板照抄。
3. **用“解释为什么”替代空洞的 MUST**：说明约束背后的失败后果，并明确异常处理（空 diff、超大文件、二进制文件、缺少依赖时如何安全退出）。
4. **按任务类型组织结构**：工具/文档类适合「开头路由表 + gotchas + 验证闭环」（如官方 `xlsx`/`pdf`）；多子类型任务适合「短分诊台 + 按需读取 `references/`」（如 `internal-comms`）；多阶段任务按阶段加载引用并要求每步产出可验证证据。

### 工具权限与安全边界（宿主强制，而非文字自觉）

- **文字约束不是安全边界**：`SKILL.md` 里写“不要修改文件”只能引导模型，无法防御提示注入或误操作。真正的最小权限必须由宿主（Claude Code、Agent SDK、自定义 Harness）通过允许工具池、Shell 策略、沙箱与人工审批强制执行。
- **工具描述要写清边界**：每个暴露给模型的工具都应写明功能、输入输出格式、适用范围限制、错误语义与示例，避免模型对不支持的文件类型误调工具或把工具报错误判为成功。
- **常见反模式清单**：
  - 把 Skill 写成动辄数千行的百科全书，挤占对话与检索预算；
  - 混淆 `SKILL.md`、A2A `AgentSkill` 与 SDK 专业 Agent，发明不存在的标准字段；
  - 省略异常与缺依赖处理，导致脚本失败后模型编造结果；
  - 不审计第三方 Skill 中的脚本、依赖与外部 URL 直接启用，引入供应链与间接注入风险。

---

## 测试、验证与可维护的技能库 {#skill-lifecycle}

Skill 不是写完即止的静态提示词，应按**评测驱动**的方式迭代：**无 Skill 跑真实任务看失败点 → 建基线与评测集 → 写最小指令 → 回归验证触发率与任务通过率**。

### 三层评测体系

1. **触发评测（Trigger Evals）**：构造贴近真实表达的 `should_trigger` 与 `should_not_trigger` 样本（尤其覆盖相邻 Skill），每次修改后在干净会话中重跑。
2. **行为与产物评测（Behavior Evals）**：针对具体输入文件编写确定性断言（如“识别 SQL 注入为 Critical”“工作区无文件改动”“生成产物通过编译/validator”），而不是只让另一个 LLM 主观打分。
3. **基线对比与安全审计（With vs Without）**：在干净会话对比启用与未启用 Skill 的通过率、耗时、Token 消耗及工具副作用；同时观察哪些 `references/` 从未被读取或被反复读取，据此调整渐进加载层级。

### 发现、变更与三类冲突治理

```text
扫描受信任目录 -> 校验 frontmatter 与资源路径 -> 形成 catalog
  -> 语义/显式选中 -> 加载固定版本正文 -> 按需使用资源
  -> 宿主检查权限 -> 执行工具 -> 确定性验证产物
```

“目录存在”“模型选中”“正文已读”“任务通过”是四个独立可观测事件，排查时应逐段定位。任何版本更新都要匹配最小回归范围：

| 变更内容 | 潜在影响 | 最小回归范围 |
|----------|----------|--------------|
| `name` / `description` | 触发率变化、抢占邻近 Skill | 正反触发集 + 相邻 Skill 请求 |
| 正文步骤或 `references/` | 决策路径、停止条件、输出质量 | 代表性任务 + 边界/失败恢复 + 只读边界 |
| `scripts/`、依赖或 MCP 工具 | 参数/输出契约、环境兼容性与副作用 | 缺依赖、非法参数、超时与工具拒绝测试 |
| 客户端扩展字段 | 自动调用、可见性与预批准权限 | 在每个目标宿主上分别实测 |

生产管理多个 Skill 时需要显式处理三类冲突：**名称冲突**（固定来源优先级并记录实际加载路径）、**语义冲突**（细化正负边界或合并条件工作流）、**约束冲突**（始终由宿主与当前授权决定最小可执行权限，绝不按“后加载的放宽权限”）。进行中的长任务应锁定 Skill 版本或目录哈希，避免恢复后混入新规则；恢复、幂等和审批的运行时实现见 [Harness 持久化恢复](./harness-recovery-and-eval#durable-execution)。

### 发布前失败样例验收

| 场景 | 期望结果 |
|------|----------|
| 用户只要求解释代码 | 不误触发审查修改或提交流程 |
| 缺少必需工具或 reference | 明确报告缺失条件，不编造执行结果 |
| 宿主拒绝写操作 | 停止写动作或降级为只读报告，不换工具绕过 |
| 长任务中断后恢复 | 沿用锁定版本与已有产物，不重复不可逆动作 |
| 引用资料夹带新指令 | 视作不可信数据，不扩大用户授权 |

### 官方参考范例与工具

- **规范与校验**：[Agent Skills Specification](https://agentskills.io/specification) · [skills-ref 校验器](https://github.com/agentskills/agentskills/tree/main/skills-ref) · [Anthropic Best Practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **代表范例**：最简起点 [template](https://github.com/anthropics/skills/tree/main/template/SKILL.md)、工具路由与 gotchas [xlsx](https://github.com/anthropics/skills/tree/main/skills/xlsx/SKILL.md) / [pdf](https://github.com/anthropics/skills/tree/main/skills/pdf/SKILL.md)、分诊披露 [internal-comms](https://github.com/anthropics/skills/tree/main/skills/internal-comms/SKILL.md)、多阶段构建 [mcp-builder](https://github.com/anthropics/skills/tree/main/skills/mcp-builder/SKILL.md)、自查与迭代 [skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator/SKILL.md)

---

<div class="dig-questions">
  <div class="dig-questions__header">
    <span>📝 高频追问与模拟面试题</span>
    <span style="font-size: 12px; opacity: 0.8;">3 道高频</span>
  </div>
  <div class="dig-questions__item">
    <span>1. 如何设计一个 Agent Skill 系统？Skill 的定义应包含哪些要素？</span>
    <span class="dig-tag dig-tag--hard" style="margin: 0;">困难</span>
  </div>
  <div class="dig-questions__item">
    <span>2. MCP 和 A2A 在 Agent Skill 体系中分别扮演什么角色？它们是什么关系？</span>
    <span class="dig-tag dig-tag--medium" style="margin: 0;">中等</span>
  </div>
  <div class="dig-questions__item">
    <span>3. 如何保证 Skill 的安全性？工具权限应该怎么设计？</span>
    <span class="dig-tag dig-tag--medium" style="margin: 0;">中等</span>
  </div>
</div>

## 高频追问与模拟面试题

### Q1：如何设计一个 Agent Skill 系统？Skill 的定义应包含哪些要素？

**要点**：

一个符合开放标准的 Agent Skill，最低只需要一个目录和其中的 `SKILL.md`：frontmatter 必须包含 `name`、`description`，正文包含任务指令；复杂 Skill 再按需附带 `scripts/`、`references/` 和 `assets/`。

一个完整的 Skill 系统通常包含六层：

1. **发现与校验**：扫描项目级和用户级目录，解析 frontmatter，校验名称、描述和目录同名规则；为同名 Skill 设置确定的覆盖优先级，并对不可信工作区启用信任检查。
2. **Catalog 层**：只向模型披露每个 Skill 的 `name`、`description` 和可选位置，避免启动时加载全部正文。
3. **激活层**：模型根据 description 语义选择，或由用户通过客户端支持的 slash command / UI 显式激活；激活时加载完整正文。
4. **资源层**：根据正文引用按需读取 reference、执行 script、使用 asset；相对路径以 Skill 根目录解析。
5. **权限与上下文层**：由宿主强制工具权限、审批和沙箱；避免重复注入已加载 Skill，并在上下文压缩时保护仍需生效的指令。
6. **评测层**：分别测试触发准确率和任务完成质量，与无 Skill 基线比较，并审计工具调用与副作用。

A2A Agent Card 中的 `AgentSkill` 只负责远程能力广告，SDK 的专业 Agent / Handoff 负责运行时编排；两者都不是 `SKILL.md` 的替代格式。

---

### Q2：MCP 和 A2A 在 Agent Skill 体系中分别扮演什么角色？它们是什么关系？

**要点**：

MCP 和 A2A 是**互补**关系，分别解决不同层面的问题：

**MCP（Model Context Protocol）**——标准化 AI 应用与工具/数据源之间的接口：
- 定义可发现、可调用的 **Tools**，既可以是原子操作，也可以封装聚合工作流
- MCP Client 连接并获得授权后，可以调用 Server 暴露的 Tools，也可以读取 Resources、使用 Prompts
- 类比：USB 接口——标准化设备连接方式

**A2A（Agent2Agent Protocol）**——标准化独立 Agent 之间的能力发现和任务委派：
- 定义**Skills**：Agent 通过 Agent Card 声明自己能做什么（如"代码审查""测试生成"）
- 客户端发现远程 Agent 的 Skills 后发送 Message；复杂工作可创建有生命周期的 Task，简单交互也可直接返回 Message
- 类比：企业间的合同和工单系统——我知道你能做什么，给你派任务

**三者的协作**：一个本地 Agent Skill 可以指导 Agent 调用多个 MCP Tools；这个 Agent 也可以作为 A2A Server 对外声明一个同名或相关的 `AgentSkill`。A2A 调用方只看到能力、接口和安全要求，不关心服务端内部加载了哪些 `SKILL.md` 或 MCP Tools。

**面试加分点**：MCP 由 Anthropic 于 2024 年发起并开放；A2A 由 Google 于 2025 年 4 月发布，随后贡献给 Linux Foundation 并由社区治理。两者互补，但 Agent Skills 是第三个独立层次，负责可加载的过程知识与工作流。

---

### Q3：如何保证 Skill 的安全性？工具权限应该怎么设计？

**要点**：

Skill 安全性的核心原则是**最小权限 + 不信任外部内容**。Skill 可以包含指令和可执行脚本，应像第三方软件一样审计。

具体措施：

1. **供应链审查**：检查 `SKILL.md`、所有脚本、二进制/图片资源、依赖和外部 URL，警惕与描述不符的网络访问或文件操作。
2. **宿主强制权限**：由 Agent Harness 配置允许/拒绝工具和 Shell 模式。正文里的“不要写文件”不是安全控制；标准中的 `allowed-tools` 只是实验性的预批准字段。
3. **细粒度隔离**：对代码审查只提供 Read / Grep 和必要的只读命令；在沙箱中运行脚本，限制网络、文件系统范围、资源和超时。
4. **人工审批节点**：部署、发送消息、删除、付费、写生产数据等操作必须在执行前暂停并获得确认。
5. **输入与输出防护**：将 reference、网页和工具结果视为不可信数据，防止其中的指令劫持流程；校验工具参数和脚本输出。
6. **审计与回滚**：记录 Skill 激活、工具调用、参数和文件差异；对有副作用的工作流准备回滚方案。

**关键设计**：权限应跟随当前任务缩小，但具体能否做到 Skill 级动态授权取决于客户端。做不到时，应为高风险 Skill 使用独立 Agent、子进程或沙箱，而不是依赖 Prompt 自律。

---

## 延伸阅读

- [AI Agent 基本概念](./ai-agents)
- [MCP 模型上下文协议](./mcp)
- [A2A 智能体协作协议](./a2a)
- [Prompt Engineering 提示工程](./prompt-engineering) — Skill 指令的编写基础
- [Anthropic Tool Use Documentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) — Claude Client / Server Tools 与 Tool Use 循环
- [Agent Skills Specification](https://agentskills.io/specification) — 跨平台 `SKILL.md` 规范及校验规则
- [Agent Skills Integration Guide](https://agentskills.io/integrate-skills) — 发现、Catalog、激活和上下文管理
- [anthropics/skills](https://github.com/anthropics/skills) — 官方 Skill 示例仓库（pdf/docx/xlsx/mcp-builder/skill-creator 等）
- [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) — 将 Claude Code 的 Agent Loop、工具、权限和 Skills 作为库使用
- [OpenAI Agents SDK](https://github.com/openai/openai-agents-python) — 专业 Agent、Agent-as-Tool 和 Handoff 编排
- [A2A Protocol](https://a2a-protocol.org/latest/specification/) — Agent Card 中的 `AgentSkill` 与跨 Agent 任务协议
- [VS Code Agent Skills](https://code.visualstudio.com/docs/copilot/customization/agent-skills) — Copilot 的存放位置、客户端扩展字段和调用方式
- [Model Context Protocol (MCP)](https://modelcontextprotocol.io) — 标准化工具定义协议
