# Piflow 演进记录

## v0.2.0 — Pure TypeScript Transparent Agent Harness（当前）

彻底脱离双语言跨进程桥接包袱，重构为 **100% 纯 TypeScript Monorepo**（`packages/{core,runtime,server,web}`）：

- **`@piflow/core` 插件化微内核**：实现轻量 `PluginHost`（依赖注入 + `Disposable` 可逆热卸载 + 5 级 Waterfall 拦截 Hook）、纯 `AsyncGenerator` ReAct Loop（流式 / Abort / Steer / Follow-Up / 并行只读工具）、JSONL 树状 Session DAG（Branch / Fork）、Epoch 上下文压缩与工具输出落盘溢出、上下文预算与逐轮 Token 演进遥测、`CH%` 缓存命中率核算、分层 Prompt 组装器，以及 Zod 驱动的稀疏分层配置引擎。
- **`@piflow/runtime` 六大内置能力插件与多厂商适配**：将工作区工具（`read`/`write`/`edit` 结构化 Diff/`bash`/`grep`/`find` + `FileMutationQueue` 单文件锁）、声明式权限规则与 Promise 异步 HITL 审批（写前 Diff 预演 + 拒绝反馈回注 LLM）、持久化 Markdown 记忆（`MEMORY.md` + `remember` 工具）、Skills 加载器（`SKILL.md`）、MCP 服务器桥接（分层 `mcp.json` + `mcp_call` JSON-RPC 2.0 工具）与遥测 Hook 全部以标准插件挂载；原生适配 DeepSeek、Anthropic Claude、OpenAI、Google Gemini、OpenRouter 及本地 Ollama。
- **`@piflow/server` 同进程安全服务**：零外部框架依赖 Node HTTP 服务，强绑回环地址 + 随机 256-bit Token + `Origin` 防护，内置有界 Ring Buffer + `Last-Event-ID` 断线续传 SSE，以及针对 `settings.json` / `SYSTEM.md` / `AGENTS.md` / `MEMORY.md` / `mcp.json` 的外部文件变更热同步。
- **`@piflow/web` 七视图 AI Harness 双模工作台**：前后端共享 `@piflow/core/types`，支持中英文切换、浅/深色主题、可拖拽折叠侧边栏与图标化可筛选 Session DAG，整合：
  - **Chat (`/chat`)**：流式对话 + 折叠思考 + 结构化 Unified Diff + 行内 HITL 审批 + Steer/Follow-Up/Abort；
  - **Context (`/context`)**：上下文预算剖析 + 交互式 SVG 逐轮 Token 演进轨迹图 + 手动 Epoch 压缩 + Raw JSON 透视；
  - **Trace (`/trace`)**：基于 Ring Buffer 的实时/历史序列号事件检索与载荷检视；
  - **Prompt (`/prompt`)**：分层 System Prompt 拆解、Token 归因、逐层开关与在线 Monaco 编辑；
  - **Extensions (`/extensions`)**：Memory / Skills / MCP / Plugins 四合一表单 ⇄ 分屏 ⇄ Raw Markdown/JSON 双模工作台与 Waterfall Hook 管线可视化；
  - **Settings (`/settings`)**：表单 ⇄ 离线 Monaco Raw JSON 双模分层配置与 Schema 补全校验；
  - **Models & Auth (`/models`)**：2026 多厂商模型目录、思考深度切换与 `auth.json` 脱敏/明文双模凭据管理。

## v0.1.0 — Stage 1（已归档至 `archive/python-v0.1` 分支）

- 完成基于 Python 无头内核 + TypeScript Pi-TUI 的独立基线重构与初代 Python Web Settings Studio 原型。
