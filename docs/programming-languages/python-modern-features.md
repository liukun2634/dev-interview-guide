---
title: Python 现代特性
---

# Python 现代特性（Type Hints / Pydantic v2 / FastAPI / 模式匹配 / 工具链）

<span class="dig-tag dig-tag--category">编程语言</span> <span class="dig-tag dig-tag--medium">中等</span> <span class="dig-tag dig-tag--hot">高频</span>

::: tip 💡 章节范围
本页覆盖 **现代 Python 工程化核心特性**：静态类型系统（PEP 695 泛型、`Protocol`、`TypedDict`、`ParamSpec`、`Annotated`）、静态检查与 Pydantic v2 运行时校验边界、FastAPI 异步执行模型、`match/case` 结构模式匹配、`dataclasses` 内存优化、`ExceptionGroup`/`except*` 与 `pyproject.toml` + `uv` 现代工具链。语法基础见 [Python 基础](./python-fundamentals)。
:::

## 类型提示（Type Hints）

Python 的类型提示采用**渐进式静态类型（Gradual Typing）**：解释器在运行时**不会**强制检查参数或返回值类型，静态正确性由 CI/IDE 中的 `pyright` / `mypy` 保障，外部输入边界的运行时校验则交给 Pydantic v2 等验证库。

```mermaid
flowchart LR
    subgraph Static["开发期 / CI（静态分析，零运行时开销）"]
        Code["带注解的源码<br/>PEP 695 / Protocol / ParamSpec"] --> Checker["pyright / mypy<br/>静态类型检查与契约推导"]
        Checker -->|"类型不匹配"| FailCI["构建阶段拦截 Bug"]
    end

    subgraph Runtime["生产运行时（只在系统边界校验）"]
        Ext["不可信外部输入<br/>HTTP JSON / MQ / 环境变量"] --> Boundary["Pydantic v2 (Rust pydantic-core)<br/>解析 + 校验 + 类型转换"]
        Boundary -->|"非法数据"| Err["抛 ValidationError / 返回 422"]
        Boundary -->|"合法强类型对象"| Core["内部业务逻辑<br/>直接信赖静态类型，无重复校验开销"]
    end
```

### 基础与 PEP 695 新泛型语法（Python 3.12+）

Python 3.9+ 直接使用内置集合泛型（`list[int]`、`dict[str, Any]`），3.10+ 使用 `|` 表达联合类型（`str | None`），**3.12+ 通过 PEP 695 引入原生 `[T]` 泛型与 `type` 类型别名**，无需在模块顶层预先定义全局 `TypeVar`：

```python
from collections.abc import Sequence

# PEP 695（Python 3.12+）：作用域隔离 + 支持惰性递归别名
type JsonValue = str | int | float | bool | None | list[JsonValue] | dict[str, JsonValue]

def first[T](items: Sequence[T]) -> T | None:
    return items[0] if items else None

class Repository[T]:
    def __init__(self, items: list[T]) -> None:
        self._items = items
```

### 核心高级类型：何时用哪一个

| 类型工具 | 解决什么问题 | 关键差异与注意点 |
|---------|------------|-----------------|
| **`Protocol`** | 结构化子类型（静态鸭子类型），不要求继承关系 | 比 `ABC` 更低耦合，适合定义依赖接口（如 `Storage`）；运行时 `isinstance` 需加 `@runtime_checkable`（仅检查属性名，不检查签名） |
| **`TypedDict`** | 为固定键结构的 `dict` 提供字段级类型检查 | 支持 `Required`/`NotRequired`（3.11+）与 `ReadOnly`（3.13+）；运行时仍是普通 `dict`，无实例化开销 |
| **`ParamSpec` + `Concatenate`** | 编写装饰器时完整保留原函数的参数名、默认值与返回值类型 | 取代过去把装饰器参数粗暴标成 `*args: Any, **kwargs: Any` 导致的类型丢失 |
| **`Annotated[T, Meta]`** | 在不改变静态类型 `T` 的前提下挂载运行时元数据 | FastAPI 依赖注入（`Annotated[DB, Depends(get_db)]`）与 Pydantic 约束复用的统一机制 |
| **`Self`（3.11+） / `@override`（3.12+）** | 链式调用返回子类自身类型 / 校验子类覆写方法拼写 | 减少父类方法签名变更导致的静默覆盖失效 |
| **`TypeIs`（3.13+）** | 自定义类型收窄函数（`def is_str_list(x: list[object]) -> TypeIs[list[str]]:`） | 相比 3.10 的 `TypeGuard`，`TypeIs` 在 `if` 和 `else` 两个分支都能准确收窄类型 |

```python
from collections.abc import Callable
from functools import wraps
from typing import Annotated, ParamSpec, Protocol, TypeVar

P = ParamSpec("P")
R = TypeVar("R")

# ParamSpec 保留被装饰函数的完整参数签名
def retry(times: int) -> Callable[[Callable[P, R]], Callable[P, R]]:
    def decorator(fn: Callable[P, R]) -> Callable[P, R]:
        @wraps(fn)
        def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
            for i in range(times):
                try:
                    return fn(*args, **kwargs)
                except RuntimeError:
                    if i == times - 1:
                        raise
            raise AssertionError("unreachable")
        return wrapper
    return decorator

# Protocol：任何实现 send(msg: str) -> None 的对象都满足约束，无需继承
class Notifier(Protocol):
    def send(self, msg: str) -> None: ...
```

::: warning ⚠️ `from __future__ import annotations`（PEP 563）与运行时反射坑
开启 PEP 563 后所有注解会被字符串化延迟保存。当 Pydantic / FastAPI 在运行时调用 `get_type_hints()` 解析**函数局部作用域内定义的类**或 `if TYPE_CHECKING:` 下的符号时，会抛出 `NameError`。Python 3.14 引入 PEP 649（基于函数的延迟求值注解）逐步替代 PEP 563；在此之前，需要运行时解析的模型类应保持在模块顶层定义。
:::

---

## Pydantic v2 — 类型驱动数据校验

**Pydantic v2** 将校验与序列化内核迁移至 Rust 编写的 `pydantic-core`，性能较 v1 提升 5–50×，核心价值是将**不可信边界数据一次性转化为可信赖的强类型对象**。

```python
from datetime import datetime
from typing import Annotated
from pydantic import BaseModel, ConfigDict, EmailStr, Field, TypeAdapter, field_validator

PositiveInt = Annotated[int, Field(gt=0)]

class User(BaseModel):
    model_config = ConfigDict(strict=False, extra="forbid")  # 禁止未知多余字段

    id: PositiveInt
    name: str = Field(min_length=1, max_length=50)
    email: EmailStr
    created_at: datetime = Field(default_factory=datetime.now)

    @field_validator("name")
    @classmethod
    def reject_anonymous(cls, v: str) -> str:
        if v.strip().lower() == "anonymous":
            raise ValueError("name cannot be anonymous")
        return v.strip()

# TypeAdapter：不创建包装类直接高效校验内置容器/TypedDict/dataclass
user_list_adapter = TypeAdapter(list[User])
users = user_list_adapter.validate_json(raw_json_bytes)  # 直接由 Rust 解析 JSON 并校验
```

**工程关键细节**：
- **`strict=True` vs 默认宽松转换**：默认模式下 `"42"` 会被强制转为 `int(42)`，适合表单/环境变量；但在金融、配置或内部 RPC 协议中，应对关键模型或字段开启 `StrictInt`/`ConfigDict(strict=True)`，防止静默类型转换掩盖上游契约错误。
- **`validate_json()` 优于 `json.loads()` + `model_validate()`**：前者在 Rust 层一步完成反序列化与校验，避免构造中间 Python `dict` 对象。
- **配置管理**：用 `pydantic-settings`（`BaseSettings`）在应用启动时集中校验环境变量，缺项或格式错误立即 fail-fast。

---

## FastAPI — 类型驱动的异步 Web 框架 {#fastapi-—-2026-最火-python-web-框架}

FastAPI 基于 Starlette（ASGI）与 Pydantic v2，用一份类型签名同时驱动**参数解析、请求/响应校验、依赖注入与 OpenAPI 文档生成**。

```python
from typing import Annotated
from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI()

class UserCreate(BaseModel):
    name: str
    email: str

class UserResponse(BaseModel):
    id: int
    name: str
    email: str

async def get_db():
    async with db_pool.acquire() as conn:
        yield conn

DBDep = Annotated[AsyncConn, Depends(get_db)]

@app.post("/users", response_model=UserResponse)
async def create_user(user: UserCreate, db: DBDep):
    return await db.create_user(user.model_dump())

@app.get("/users/{user_id}", response_model=UserResponse)
async def get_user(user_id: int, db: DBDep):
    row = await db.find_user(user_id)
    if not row:
        raise HTTPException(status_code=404, detail="User not found")
    return row
```

**生产高频陷阱：`async def` vs `def` 路由行为差异**：
- `async def` 路由直接在主 Event Loop 运行——一旦在里面调用同步 ORM（如同步 SQLAlchemy Session）或 `requests.get`，会**阻塞整个 Worker 的所有并发请求**。
- 普通 `def` 路由由 Starlette 自动派发到 AnyIO 线程池执行（默认 40 线程）——因此接入同步驱动时应显式写 `def` 路由，而不是套一层 `async def`。

| 框架 | 强项 | 边界 | 典型选型 |
|------|------|------|---------|
| **FastAPI** | 类型驱动、原生 ASGI 异步、自动 OpenAPI、Pydantic v2 集成 | 无内置 ORM/Admin | 微服务 API、AI/推理网关首选 |
| **Django** | 内置 ORM、迁移、Admin、认证与成熟生态 | 重量级，生态大量中间件仍以同步为主 | 后台管理系统、内容与传统全栈 Web |
| **Flask** | 极简扩展模型 | WSGI 同步为主，需自选校验与文档方案 | 轻量化服务与存量项目维护 |
| **Litestar** | 高性能 ASGI、内置 DI/DTO、原生支持 msgspec | 生态规模小于 FastAPI | 对性能与框架规范有更高要求的团队 |

---

## 结构模式匹配与数据类（match/case 与 dataclasses）

### `match/case`（Python 3.10+）

`match/case` 不是简单的 C 风格 `switch`，而是**结构解构 + 类型匹配 + 守卫条件（guard）**，非常适合解析 AST、状态机事件与异构 JSON 响应：

```python
from enum import Enum

class Status(Enum):
    OK = 200
    NOT_FOUND = 404

def handle_event(event: dict[str, object]) -> str:
    match event:
        case {"type": "http", "status": Status.OK.value, "body": str(body)}:
            return f"ok:{len(body)}"
        case {"type": "http", "status": code} if isinstance(code, int) and code >= 500:
            return f"server_error:{code}"
        case {"type": "retry", "attempts": int(n)} if n < 3:
            return "requeue"
        case _:
            return "unknown"
```

**头号陷阱（裸名称捕获）**：写成 `case OK:`（不带点号）时，Python 会把 `OK` 当作**通配捕获变量**并覆写局部变量 `OK`，永远命中该分支！匹配常量必须写成带属性访问的形式（如 `case Status.OK:`）。

### `dataclasses` 与数据容器选型

```python
from dataclasses import dataclass, field

@dataclass(slots=True, frozen=True, kw_only=True)
class CacheKey:
    namespace: str
    item_id: int
    tags: tuple[str, ...] = field(default_factory=tuple)
```

- `slots=True`（3.10+）：去除每个实例的 `__dict__`，海量对象场景可节省 ~40–50% 内存并略微加速属性读写。
- `frozen=True`：不可变并自动生成 `__hash__`，可直接放进 `set` 或用作 `dict` 键。
- `kw_only=True`（3.10+）：强制关键字传参，避免可选字段与必填字段顺序冲突及位置传参错位。

| 容器 | 校验能力 | 内存与构造速度 | 可变性 | 推荐边界 |
|------|---------|--------------|--------|---------|
| `Pydantic BaseModel` | 强（运行时校验+转换） | 中（Rust 内核已很快） | 可配置 `frozen=True` | **系统边界**：API 入参/出参、配置、外部 JSON |
| `@dataclass(slots=True)` | 无（仅静态类型） | 快、省内存 | 默认可变，可 `frozen=True` | **内部领域对象**：已校验后的高频流转实体 |
| `TypedDict` | 无（仅静态类型） | 最快（原生 `dict`） | 可变 | 兼容既有字典接口或增量类型化遗留代码 |
| `NamedTuple` | 无 | 极省内存 | 不可变、支持拆包 | 轻量坐标/多返回值封装 |

---

## ExceptionGroup 与 `except*`（Python 3.11+）

并发框架（如 `asyncio.TaskGroup`）或批量任务可能在同一轮执行中产生多个独立异常。Python 3.11 引入 `ExceptionGroup`（异常树）与 `except*` 语法：与普通 `except` 至多命中一个分支不同，**`except*` 会按类型把异常组拆分，允许命中多个分支，并自动将未匹配的子异常重新抛出**：

```python
async def sync_all() -> None:
    try:
        async with asyncio.TaskGroup() as tg:
            tg.create_task(call_service_a())
            tg.create_task(call_service_b())
    except* TimeoutError as eg:
        log.warning("timeouts: %d", len(eg.exceptions))
    except* ValueError as eg:
        log.error("invalid payloads: %s", eg.exceptions)
    # 若同时发生 KeyError，此处不会吞掉，会自动继续向外传播
```

---

## 现代工程工具链（`pyproject.toml` 与 `uv`）

Python 打包已通过 PEP 517 / 518 / 621 统一收敛到 **`pyproject.toml`**（取代分散的 `setup.py`、`requirements.txt`、`setup.cfg`），而 Rust 编写的 **`uv`** 将解释器版本管理、虚拟环境、依赖求解与跨平台锁文件（`uv.lock`）合为单一工具，依赖解析与安装速度较传统 `pip` 提升 1–2 个数量级。

```toml
# pyproject.toml 核心片段
[project]
name = "order-service"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["fastapi>=0.115", "pydantic>=2.10", "httpx>=0.28"]

[dependency-groups]  # PEP 735 标准开发依赖组
dev = ["pytest>=8", "ruff>=0.9", "pyright>=1.1"]
```

```bash
uv sync --frozen          # CI 中严格按 uv.lock 复现环境
uv run ruff check .       # 极速 Lint + 格式化（替代 flake8/isort/black）
uv run pyright            # 静态类型门禁
uv run pytest             # 运行测试
```


