# piflow-tui

**Piflow** 的终端交互表现层，基于 `@earendil-works/pi-tui` 构建的 Node.js / TypeScript 前端，通过 stdio JSON-RPC 2.0 驱动 Python 无头内核（`piflow.coding.rpc_server`）。

---

## 快速使用

```bash
# 编译 TypeScript
npm run build

# 运行 TUI 自动化测试套件
npm test

# 本地启动交互终端
npm start
```

### 命令行参数

```text
Usage:
  piflow [options] [prompt]

Options:
  -c, --continue          一键续接当前项目最近一次历史会话
  -r, --resume [id]       启动时直接打开交互式会话选择器或恢复指定会话
  --new-session           强制开启全新会话 (默认)
  -n, --name <title>      启动时直接为该会话命名
  -m, --model <model>     指定生效模型 (如 deepseek-chat, gpt-4o)
  --thinking <level>      指定思考深度等级 (off/minimal/low/medium/high/max)
  --no-session            内存无痕沙箱模式 (不持久化 session 文件)
  -d, --debug             启用事件级 Debug 日志落盘模式
  -w, --workspace <dir>   指定工作区目录 (默认: 当前目录)
  --mode <mode>           权限安全模式: review (默认) | yolo | strict
  -h, --help              查看帮助说明
```

---

## 核心特性

- **差量终端渲染与 CSI 2026 同步刷新**：基于 `@earendil-works/pi-tui` 的 `TuiMainScreen`，保留原生滚动历史并避免高刷闪烁。
- **嵌入式状态编辑器 (`CustomEditor`)**：运行期顶部边框实时嵌入 Braille 旋转状态，支持 `Shift+Tab` / `Ctrl+T` 切换思考深度。
- **多模态图片输入**：支持剪贴板粘贴图片占位符，保留图文交错顺序。
- **交互式选择器**：内置 Model、Session DAG（支持分支/删除保护）、Thinking、Settings、Theme、Login/Logout 选择器。
- **可折叠卡片 (`Ctrl+O`)**：支持 Thinking 思维链、Compaction 压缩摘要与 Tool Execution 卡片折叠展开。
- **动态干预与宏扩展**：支持运行期 Steer 插话、`Ctrl+Q` Follow-up 排队、`!cmd` / `!!cmd` Shell 宏、`/skill:<name>` 与 `/<template>` 模板展开。
- **配置与凭据管理**：读写 `~/.piflow/settings.json` 与 `~/.piflow/auth.json`（与 Python 内核共享统一目录规范）。
