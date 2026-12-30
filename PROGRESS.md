# Piflow 演进记录

## v0.1.0 — Stage 1：Piflow 初始架构与基线就绪

完成 Piflow 首个独立版本的整体结构与双核基线搭建：

- **Python 包结构收口**：整合为统一顶层包 `src/piflow/`（`piflow.llm` / `piflow.core` / `piflow.coding`），支持 `piflow` CLI 与 `python -m piflow`。
- **路径与配置统一**：全局主目录统一为 `~/.piflow/`（支持 `PIFLOW_HOME` 覆盖），项目局部目录统一收口为 `<workspace>/.piflow/`，调试开关统一为 `PIFLOW_DEBUG`。
- **前端与评测同步**：迁移 `piflow-tui/`（`bin/piflow.js`、品牌标题与文案）与 `piflow-eval/`（`piflow_eval`、`PiflowAgent`），更新打包与安装脚本。
- **合规保留**：完整保留上游 MIT 许可证与 `@earendil-works/pi-tui` 许可文件，并在 `README.md` 明确记录来源。

## 后续阶段规划

- **Stage 2**：配置 JSON Schema 导出 + 无头本地 HTTP/WebSocket 传输层。
- **Stage 3**：可视化工作台（VS Code 风格“表单 ⇄ Raw JSON”配置双模编辑、Diff 审阅、会话树 DAG 视图与资源管理）。
