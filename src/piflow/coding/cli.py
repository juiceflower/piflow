"""Piflow Python CLI entrypoint facade.

This module provides the main() entrypoint when Piflow is launched via
Python (e.g. `piflow`, `uv run piflow`, or `python -m piflow`).
It detects the system Node.js runtime and bridges to the Pi-TUI frontend.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path


def find_tui_entry() -> Path | None:
    """Find the piflow.js TUI entrypoint across dev and packaged locations."""
    repo_root = Path(__file__).resolve().parent.parent.parent.parent

    # 1. Development workspace tree: <repo_root>/piflow-tui/bin/piflow.js
    dev_path = repo_root / "piflow-tui" / "bin" / "piflow.js"
    if dev_path.exists():
        return dev_path

    # 2. Package-bundled data directory: <package_dir>/piflow-tui/bin/piflow.js
    pkg_root = Path(__file__).resolve().parent.parent
    for base in (pkg_root, Path(__file__).resolve().parent):
        pkg_bundled = base / "piflow-tui" / "bin" / "piflow.js"
        if pkg_bundled.exists():
            return pkg_bundled

    # 3. System prefix share directory: <sys.prefix>/share/piflow/piflow-tui/bin/piflow.js
    prefix_path = Path(sys.prefix) / "share" / "piflow" / "piflow-tui" / "bin" / "piflow.js"
    if prefix_path.exists():
        return prefix_path

    return None


def main(argv: list[str] | None = None) -> int:
    """Main CLI entrypoint: dispatches `piflow ui` to the local studio or bridges to Pi-TUI."""
    if argv is None:
        argv = sys.argv[1:]

    if argv and argv[0] == "ui":
        from piflow.coding.web_server import web_cli_main

        return web_cli_main(argv[1:])

    node_bin = shutil.which("node")
    if not node_bin:
        print(
            "\n[Piflow] 错误: 未检测到 Node.js 运行时环境。\n"
            "Piflow 采用 Pi-TUI 呈现层，需要 Node.js (>= 22.19) 运行交互界面。\n\n"
            "请安装 Node.js 后重试:\n"
            "  - 官方网站下载: https://nodejs.org\n"
            "  - 或使用版本管理器安装: fnm (https://github.com/Schniz/fnm) 或 nvm\n",
            file=sys.stderr,
        )
        return 1

    tui_entry = find_tui_entry()
    if not tui_entry or not tui_entry.exists():
        print(
            "\n[Piflow] 错误: 未找到 TUI 启动入口脚本 (piflow.js)。\n"
            "请确保已正确构建前端: npm run build --prefix piflow-tui\n",
            file=sys.stderr,
        )
        return 1

    cmd = [node_bin, str(tui_entry), *argv]
    if "--python-executable" not in argv:
        cmd.extend(["--python-executable", sys.executable])

    try:
        proc = subprocess.run(cmd)
        return proc.returncode
    except KeyboardInterrupt:
        return 130
    except Exception as exc:
        print(f"[Piflow] 启动异常: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
