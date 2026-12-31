# Piflow

**Piflow** 是一个 **100% 纯 TypeScript** 构建的**透明、插件化 AI Agent Harness**（灵感融合 [Pi](https://github.com/earendil-works/pi) 的极简文件即真相理念与 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的可逆插件化架构），为开发者提供白盒可控的本地 Agent 运行时与现代双模 Web 工作台。

> **为什么做 Piflow？**
> 主流 AI Coding Agent 要么是**黑盒 IDE**（不知道最终拼了什么 System Prompt、上下文如何膨胀、为什么触发压缩、为什么权限放行），要么是**纯终端 CLI**（管理分层 JSON 配置、会话 DAG 分支树、代码 Diff 与异步审批体验受限）。Piflow 坚持 **文件即单一事实来源**（`~/.piflow/` + `<workspace>/.piflow/`），用一层轻量、可透视的可视化 Harness 把运行时的一切白盒呈现出来。

---

## 核心架构（Pure TypeScript Monorepo）

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                      Piflow v0.2.0 (Pure TypeScript)                      │
├───────────────────────────────────────────────────────────────────────────┤
│  @piflow/web (React 18 + Vite + Offline Monaco Editor · 中/英 · 浅/深色)    │
│    • Chat (/chat)             流式对话、折叠思考、Unified Diff、行内 HITL  │
│    • Context (/context)       上下文预算剖析、SVG Token 演进轨迹、一键压缩 │
│    • Trace (/trace)           基于 Ring Buffer 的实时/历史序列事件检索     │
│    • Prompt (/prompt)         分层 System Prompt 拆解、Token 归因、热编辑  │
│    • Extensions (/extensions) Memory / Skills / MCP / Plugins 四合一双模   │
│    • Settings (/settings)     表单 ⇄ 分屏 ⇄ Monaco Raw JSON（Schema 校验） │
│    • Models (/models)         多模型目录、思考深度、auth.json 脱敏双模管理 │
│    • Resizable Sidebar        可折叠拖拽侧边栏 + 图标化可筛选 Session DAG  │
├───────────────────────────────────────────────────────────────────────────┤
│  @piflow/server (In-Process Node HTTP + Resumable SSE)                    │
│    • 同进程直调内核（零跨语言桥接），强绑回环地址 + 256-bit Token + Origin │
│    • 有界 Ring Buffer + Last-Event-ID 断线续传 SSE + 磁盘配置文件变更同步  │
├───────────────────────────────────────────────────────────────────────────┤
│  @piflow/runtime (6 Built-in Plugins Mounted on PluginHost)               │
│    • workspace-tools  read / write / edit (结构化 Diff) / bash / grep /   │
│                       find + 单文件异步互斥锁 (FileMutationQueue)          │
│    • permissions      声明式 allow/ask/deny + review/strict/yolo + 写前   │
│                       Diff 预演 + Promise 挂起 HITL 审批 + 拒绝意见回注    │
│    • memory           ~/.piflow/MEMORY.md & .piflow/MEMORY.md + remember  │
│    • skills           扫描全局/项目/.agents 下的 SKILL.md 注入可开关提示层 │
│    • mcp              分层 mcp.json (stdio/http/sse) + mcp_call JSON-RPC  │
│    • observability    Waterfall 遥测 Hook，采集工具耗时与插件来源元数据    │
│    • LLM Adapters     OpenAI 兼容（DeepSeek/OpenAI/Gemini/OpenRouter/     │
│                       Ollama）与原生 Anthropic Claude（含思考与 CH% 统计）│
├───────────────────────────────────────────────────────────────────────────┤
│  @piflow/core (Minimalist Plugin Microkernel)                             │
│    • PluginHost：服务注入 + Disposable 可逆卸载 + 5 级 Waterfall Hook     │
│    • AsyncGenerator ReAct Loop：流式 / Abort / Steer / Follow-Up / 并行读 │
│    • JSONL Session DAG：Branch / Fork + Epoch 压缩 + 超大输出落盘溢出     │
│    • Layered Settings：Zod → JSON Schema，Global/Workspace 稀疏分层覆盖   │
└───────────────────────────────────────────────────────────────────────────┘
```

### 目录结构

```text
packages/
├── core/        # @piflow/core    — 插件微内核、Waterfall Hook、Prompt 组装、上下文遥测、DAG、分层配置
├── runtime/     # @piflow/runtime — 6 大内置插件（工具/权限/Memory/Skills/MCP/遥测）与多厂商 LLM 适配
├── server/      # @piflow/server  — 安全本地 HTTP 服务、可续传 SSE Ring Buffer、文件监听、piflow ui CLI
└── web/         # @piflow/web     — 7 视图 AI Harness 双模工作台（共享 @piflow/core/types 零重复类型）
```

> 注：早期 Python + TS 双核原型已完整保留在 Git 归档分支 `archive/python-v0.1`。

---

## 核心技术亮点

1. **轻量插件化微内核与 Waterfall Hook 管线（`@piflow/core`）**
   - 借鉴 DeepSeek Harness 的可逆插件设计，工作区工具、权限门禁、持久化记忆、Skills 加载器、MCP 桥接与遥测均作为标准 `PiflowPlugin` 挂载到 `PluginHost`；禁用或热重载插件时通过 `Disposable` 自动撤销其注册的工具、Hook 与 Prompt 层。
   - ReAct 生命周期暴露 5 级 Waterfall 中间件（`beforeStep` → `beforeModelCall` → `beforeToolExecute` → `afterToolExecute` → `afterTurn`），支持按优先级编排、短接拦截，并在 `Extensions → Plugins` 中实时可视化。

2. **白盒 Prompt 组装与上下文演进透视（Prompt & Context Inspector）**
   - **Prompt 透视器（`/prompt`）**：显式将发送给模型的 System Prompt 拆分为独立可检视层（Base / `~/.piflow/SYSTEM.md` / `.piflow/SYSTEM.md` / `AGENTS.md` / User & Workspace `MEMORY.md` / Skills / MCP Servers / Tool Schemas / Compaction Summary），实时核算每层 Token 占比，支持在线离线 Monaco Markdown 编辑落盘、逐层开关与编译预览。
   - **上下文遥测与轨迹（`/context`）**：提供 4 项核心 KPI（活跃上下文、压缩阈值、Prompt Cache 命中率 `CH%`、压缩/溢出统计）、Active/Window 双尺度预算解剖条，以及交互式 SVG 逐轮 Token 演进轨迹图，支持手动一键 Epoch 压缩与 Raw JSON 载荷检视。

3. **文件即真相的四合一扩展工作台（Memory · Skills · MCP · Plugins）**
   - 所有扩展配置均以可读文件落盘，前端提供统一的 **表单 / 分屏 / 原始 Markdown 或 JSON** 三态双模编辑：
     - **Memory**：管理 `~/.piflow/MEMORY.md` 与 `.piflow/MEMORY.md`，同时向 Agent 暴露 `remember` 工具实现对话中沉淀长期事实。
     - **Skills**：自动发现 `~/.piflow/skills/*/SKILL.md`、`.piflow/skills/*/SKILL.md` 与 `.agents/skills/*/SKILL.md`，支持在线创建、编辑、启停与热重载。
     - **MCP**：双层 `mcp.json`（支持 `stdio` / `http` / `sse` 与 JSON Schema 实时校验），内置 `mcp_call` JSON-RPC 2.0 工具并在 Prompt 层透明展示已启用服务。

4. **声明式权限引擎 + Promise 挂起/唤醒异步 HITL 审批**
   - 支持 `review` / `strict` / `yolo` 三种审批模式与 `settings.json` 中的声明式 `allow / ask / deny` 规则，默认保护 `.env` 与私钥文件。
   - 命中写文件、代码编辑或高危 Shell 时，在**落盘前先行计算 Unified Diff 预演**并挂起工具协程，通过 SSE 推送到前端行内审批卡片；支持「允许一次 / 本会话放行 / 拒绝并附修改意见（直接回注 LLM 纠正后续规划）」。

5. **本地安全隔离、可续传 SSE 与全量 Trace 追踪（`@piflow/server`）**
   - 强制仅绑定回环地址（`127.0.0.1` / `localhost` / `::1`），启动生成随机 256-bit Session Token（`timingSafeEqual` 校验）并严格校验浏览器 `Origin`，阻断恶意网页跨站触发本地工具调用。
   - 内置有界事件环形缓冲区（Ring Buffer）与单调递增序列号：浏览器刷新或断线重连通过 `Last-Event-ID` 无缝补发遗漏事件；可在 `/trace` 视图中按类型检索所有实时与历史事件载荷；后台文件监听自动将外部编辑器对 `settings.json`、`SYSTEM.md`、`AGENTS.md`、`MEMORY.md`、`mcp.json` 的改动同步至界面。

6. **VS Code 风格稀疏分层配置 & 多模型凭据管理**
   - 使用 `zod` + `zod-to-json-schema` 单一事实源导出 JSON Schema，直接喂给本地离线 Monaco Editor 提供补全、悬停文档与红线校验。
   - Global（`~/.piflow/settings.json`）与 Workspace（`.piflow/settings.json`）均采用**稀疏补丁写入**（不污染默认值），支持逐字段来源追踪与一键 `Reset`，并在工作区层锁定特权键（`httpProxy`、`projectTrust`）。
   - `/models` 页面内置 DeepSeek、Anthropic、OpenAI、Google Gemini、OpenRouter、本地 Ollama 模型目录与自定义模型入口，支持思考深度切换与 `auth.json` 脱敏/明文双模编辑。

---

## 文件布局（File as Single Source of Truth）

Piflow 默认将用户级状态收拢在 `~/.piflow/`（可通过环境变量 `PIFLOW_HOME` 重定向），项目级可入库配置放在 `<workspace>/.piflow/`：

```text
~/.piflow/                            # 用户全局状态（不入库）
├── settings.json                     # 全局稀疏配置
├── auth.json                         # 本地模型 API 凭据（0600 权限）
├── SYSTEM.md                         # 全局自定义 System Prompt 层
├── MEMORY.md                         # 跨项目持久化记忆
├── mcp.json                          # 全局 MCP 服务器配置
├── skills/<slug>/SKILL.md            # 全局技能包
├── sessions/<workspace-hash>/        # 增量落盘的 JSONL Session DAG
└── spillover/                        # 超长工具输出落盘溢出目录

<workspace>/                          # 项目工作区（按需提交至 Git）
├── AGENTS.md                         # 仓库级工程规范与上下文指令
└── .piflow/
    ├── settings.json                 # 工作区稀疏覆盖（自动拦截特权键）
    ├── SYSTEM.md                     # 项目级 System Prompt 覆盖层
    ├── MEMORY.md                     # 项目级架构决策与持久记忆
    ├── mcp.json                      # 项目级 MCP 服务器配置
    └── skills/<slug>/SKILL.md        # 项目级技能包（亦兼容 .agents/skills/）
```

---

## 快速开始

### 环境要求

- **Node.js**: `>= 22.0.0`

### 1. 安装依赖并构建全部包

```bash
npm install
npm run build
```

### 2. 启动 Piflow Harness 工作台

```bash
# 构建后启动（默认绑定 127.0.0.1:8765 并自动打开带 Token 的浏览器页面）
npm run ui

# 指定目标工作区与端口
npm run ui -- --workspace /path/to/your/project --port 8765

# 或开发模式直接通过 tsx 启动后端
npm run dev:ui -- --workspace /path/to/your/project --port 8765
```

常用 CLI 参数：

| 参数 | 说明 |
| --- | --- |
| `-w, --workspace <dir>` | 指定 Agent 工作区根目录（默认当前目录） |
| `-p, --port <number>` | 本地监听端口（默认 `8765`，传 `0` 自动分配空闲端口） |
| `--host <host>` | 回环监听地址（仅限 `127.0.0.1` / `localhost` / `::1`） |
| `--no-open` | 启动后不自动打开浏览器 |
| `--token <secret>` | 自定义访问 Token（默认每次启动随机生成 256-bit Token） |
| `--dev-origin <url>` | 联调前端 Vite HMR 时放行的额外本地 Origin（如 `http://127.0.0.1:5173`） |

### 3. 配置模型凭据（仅本地，不进入 Git）

任选以下方式之一：
- **在工作台 `Models & Auth`（`/models`）页面**：选择厂商（DeepSeek / Anthropic / OpenAI / Gemini / OpenRouter / Ollama）绑定 API Key 与可选 Base URL，以 `0600` 权限保存至 `~/.piflow/auth.json`（也支持直接编辑脱敏/明文 `auth.json`）；
- **环境变量覆盖**（优先级高于 `auth.json`）：设置 `DEEPSEEK_API_KEY`、`ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`GEMINI_API_KEY`、`OPENROUTER_API_KEY` 或 `OLLAMA_API_KEY`（及对应的 `*_BASE_URL`）。

---

## 测试与开发

```bash
# 运行全部核心、运行时与服务端单元测试（Vitest）
npm test

# 监听模式运行测试
npm run test:watch

# 全仓严格 TypeScript 类型检查
npm run typecheck

# 分别构建后端与前端工作台
npm run build:backend
npm run build:web

# 前端 Vite 热更新开发（配合后端 --dev-origin http://127.0.0.1:5173）
npm run dev:web
```

---

## 演进记录

详见 [PROGRESS.md](PROGRESS.md)。

---

## 致谢与许可证

- 本项目基于 [MIT License](LICENSE) 开源。
- 架构理念深受 [Pi (`earendil-works/pi`)](https://github.com/earendil-works/pi) 与 [DeepSeek Harness (`deepseek-ai/deepseek-harness`)](https://github.com/deepseek-ai/deepseek-harness) 启发，早期 v0.1 Python 原型参考自 [my-pi-agent](https://github.com/zxj-2023/my-pi-agent)（MIT，第三方许可见 [docs/licenses/pi-MIT.txt](docs/licenses/pi-MIT.txt)）。
