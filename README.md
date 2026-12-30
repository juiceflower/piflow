# Piflow

**Piflow** 是一个轻量、可扩展、高度透明的 Pi 风格 Coding Agent 运行时与交互式开发套件，采用 **Python 无头内核 + TypeScript 终端表现层** 双核架构，面向本地极客工作流与未来的可视化配置/工作台（VS Code 风格双模配置体验）持续演进。

---

## 架构总览

```text
┌──────────────────────────────────────────────────────────────────────┐
│                      Piflow 双核解耦架构 (v0.1.0)                     │
├──────────────────────────────────────────────────────────────────────┤
│  表现层: piflow-tui/ (TypeScript + @earendil-works/pi-tui)           │
│    • 差量终端渲染、Markdown 流式输出、可折叠思考/压缩卡片            │
│    • 交互式选择器 (Model / Session DAG / Thinking / Settings / Theme)│
│    • 动态插话 (Steer) & 排队追问 (Follow-up)、输入宏 (!cmd / /skill) │
│    • 后续扩展：piflow-web 本地可视化工作台（表单 ⇄ Raw JSON 配置）    │
├──────────────────────────────────────────────────────────────────────┤
│                 stdio JSON-RPC 2.0（后续扩展 WS/HTTP）                │
├──────────────────────────────────────────────────────────────────────┤
│  产品与业务层: src/piflow/coding/ (Python 3.11+ Headless)            │
│    • CodingAgent 门面、7 大工作区工具 (read/write/edit/bash/grep/…)  │
│    • 统一路径与级联配置 (~/.piflow/ & <workspace>/.piflow/)          │
│    • PermissionGate 权限门禁、MCP 客户端自动加载、DebugEventTracer   │
│    • RpcServer 无头 JSON-RPC 2.0 服务                                │
├──────────────────────────────────────────────────────────────────────┤
│  微内核层: src/piflow/core/                                          │
│    • 纯函数 ReAct Agent Loop、自动退避重试、工具执行七阶段流水线      │
│    • 树状 JSONL 会话 (DAG)、离散 Epoch 上下文压缩与工具输出落盘       │
│    • 14 类生命周期事件 + 5 大拦截 Hooks、Skills/Extensions/Subagents │
│    • Memory 持久化记忆、TaskStore DAG 看板、BackgroundRunner         │
├──────────────────────────────────────────────────────────────────────┤
│  模型边界层: src/piflow/llm/                                         │
│    • 统一 LLM 门面 (chat / stream / achat / achat_stream)            │
│    • 多 Provider 适配 (OpenAI / OpenAI-compatible / DeepSeek / …)    │
│    • 进程安全凭据中心 AuthManager (~/.piflow/auth.json)              │
└──────────────────────────────────────────────────────────────────────┘
```

### 目录结构

```text
.
├── src/piflow/
│   ├── llm/          # 模型协议适配与凭据管理 (piflow.llm)
│   ├── core/         # Agent Loop、Tools、Session、Context、Hooks (piflow.core)
│   └── coding/       # CodingAgent、工作区工具、RPC 服务、CLI (piflow.coding)
├── piflow-tui/       # TypeScript 终端表现层 (基于 @earendil-works/pi-tui)
├── piflow-eval/      # Harbor / Terminal-Bench 评测适配器 (piflow_eval)
├── tests/            # 离线自动化测试套件 (llm / core / coding / eval)
├── scripts/          # 跨平台打包与验证脚本
└── docs/             # 模块架构设计文档与第三方许可
```

---

## 环境要求

- **Python**: `>= 3.11`（推荐使用 [`uv`](https://docs.astral.sh/uv/)）
- **Node.js**: `>= 22.19.0`（锁定依赖 `@earendil-works/pi-tui` 要求）

---

## 快速开始

### 1. 安装依赖并构建前端

```bash
# 安装 Python 依赖与可编辑包
uv sync

# 安装前端依赖并编译 TypeScript TUI
npm ci --ignore-scripts
npm run build --prefix piflow-tui
```

### 2. 配置 LLM API Key（仅本地，严禁提交到 Git）

支持以下两种本地安全配置方式（任选其一）：

- **方式 A：环境变量或根目录 `.env`（已被 `.gitignore` 忽略）**

  ```env
  # OpenAI 或 OpenAI 兼容接口
  OPENAI_API_KEY=sk-xxxx
  # OPENAI_BASE_URL=https://your-compatible-endpoint/v1
  # OPENAI_MODEL=gpt-4o

  # 或 DeepSeek
  # DEEPSEEK_API_KEY=sk-xxxx
  # DEEPSEEK_BASE_URL=https://api.deepseek.com

  # 或 Anthropic
  # ANTHROPIC_API_KEY=sk-ant-xxxx
  ```

- **方式 B：在 Piflow 终端内登录**

  启动后执行 `/login <provider> <api_key>`，凭据会以 `0600` 权限写入本地 `~/.piflow/auth.json`。

### 3. 启动 Piflow

```bash
# 通过 Python CLI 入口启动
uv run piflow

# 或直接通过 Node 启动
npm start

# 查看完整命令行参数
uv run piflow --help
```

常用配置与数据目录（均可通过 `PIFLOW_HOME` 环境变量重定向）：
- 全局目录：`~/.piflow/`（包含 `settings.json`、`auth.json`、`sessions/`、`skills/`、`prompts/`、`extensions/`、`logs/`、`memory/`）
- 项目局部目录：`<workspace>/.piflow/`（项目级配置覆盖、局部技能、记忆与任务）

---

## 开发与测试

```bash
# 运行 Python 全量单元测试（使用隔离的 PIFLOW_HOME，无需真实 API Key）
uv run pytest

# 编译并运行 TUI 单元测试
npm run build --prefix piflow-tui
npm test --prefix piflow-tui

# 代码风格检查
uv run ruff check src tests scripts piflow-eval/src
```

---

## 演进路线图

- **Stage 1（已完成）**：完成 Piflow 三层单顶层包结构（`piflow.{llm,core,coding}`）、`piflow-tui`、`piflow-eval` 与 `~/.piflow` 路径体系重构，保持核心功能与测试全绿。
- **Stage 2（规划中）**：导出 `settings.json` / MCP / 权限的标准化 JSON Schema，支持 VS Code 风格配置校验与热重载；在无头 Python 内核侧增加本地 HTTP + WebSocket 传输层。
- **Stage 3（规划中）**：构建可视化工作台（`piflow ui`），提供“图形表单 ⇄ Raw JSON”双向配置编辑、对话与代码 Diff 面板、可视化会话分支树（DAG）与资源管理器。

---

## 致谢与许可证

- 本项目基于 [MIT License](LICENSE) 开源。
- **灵感与致谢**：Piflow 的极简透明 Coding Agent 理念灵感来自 [Pi](https://github.com/earendil-works/pi)，核心基础架构基于开源项目 [my-pi-agent](https://github.com/zxj-2023/my-pi-agent)（MIT）改造重构，终端表现层使用 [`@earendil-works/pi-tui`](https://github.com/earendil-works/pi)（MIT，见 [docs/licenses/pi-MIT.txt](docs/licenses/pi-MIT.txt)）。
