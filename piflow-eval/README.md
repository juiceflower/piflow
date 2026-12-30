# piflow-eval: Harbor & Terminal-Bench 评测套件

`piflow-eval` 是 **Piflow** 的基准评测适配与调度子系统，基于 **Harbor Framework** 协议实现，用于在容器沙箱中自动化评测 Agent 的终端编码与调试能力。

---

## 核心设计与架构

1. **标准 BaseAgent 适配**：实现 `PiflowAgent`（`piflow_eval.agent:PiflowAgent`，继承 `harbor.agents.base.BaseAgent`），可直接被 Harbor CLI (`harbor run`) 加载。
2. **宿主编排模式**：Agent 核心与模型请求运行在宿主机 Python 3.11+ 环境，通过 `HarborToolRegistry` 将 7 大编码工具直连容器沙箱，对容器零侵入。
3. **指标与轨迹采集**：自动输出 `metrics.json` 与 `session.jsonl`，追踪 Prompt / Completion / Cache Read Tokens 与耗时。

---

## 运行前准备

1. **检查 Docker 环境**：
   ```bash
   python -m piflow_eval.cli --check
   ```

2. **配置专属评测 `.env`（严禁读取本地 `~/.piflow/auth.json`）**：
   复制 `piflow-eval/.env.example` 为 `piflow-eval/.env` 并填入评测专用 API Key（已被 `.gitignore` 忽略）。

---

## 运行评测

```bash
# 单任务运行
python -m piflow_eval.cli -p <task-dir> -m deepseek/deepseek-chat

# 使用 Harbor 原生 CLI
harbor run \
  -p <task-dir> \
  --agent-import-path piflow_eval.agent:PiflowAgent \
  -m deepseek/deepseek-chat
```

---

## 离线单元测试

```bash
uv run python -m pytest tests/eval/ -v
```
