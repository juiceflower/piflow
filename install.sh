#!/usr/bin/env sh
# Piflow one-line installer for Linux & macOS
# Usage: curl -fsSL https://raw.githubusercontent.com/juiceflower/piflow/main/install.sh | bash

set -e

INSTALL_DIR="${HOME}/.piflow"
BIN_DIR="${INSTALL_DIR}/bin"

echo "=== 安装 Piflow ==="

# 1. 检查基础工具
if ! command -v node >/dev/null 2>&1; then
    echo "提示: 未检测到 Node.js，Piflow 交互界面需要 Node.js (>=22.19)。"
    echo "请先安装 Node.js: https://nodejs.org"
fi

mkdir -p "${BIN_DIR}"

# 2. 生成本地全局可执行文件启动包装脚本
WRAPPER="${BIN_DIR}/piflow"
cat <<'EOF' >"${WRAPPER}"
#!/usr/bin/env sh
DIR="$(cd "$(dirname "$0")/.." && pwd)"

# 优先探测系统 npx / node 全局包或本地环境
if command -v piflow >/dev/null 2>&1 && [ "$(command -v piflow)" != "$0" ]; then
    exec "$(command -v piflow)" "$@"
fi

if [ -f "${DIR}/piflow-tui/bin/piflow.js" ]; then
    exec node "${DIR}/piflow-tui/bin/piflow.js" "$@"
fi

exec npx piflow "$@"
EOF

chmod +x "${WRAPPER}"

# 3. 环境变量 PATH 配置检查
SHELL_NAME="$(basename "${SHELL:-sh}")"
RC_FILE=""

case "${SHELL_NAME}" in
zsh)
    RC_FILE="${HOME}/.zshrc"
    ;;
bash)
    if [ -f "${HOME}/.bash_profile" ]; then
        RC_FILE="${HOME}/.bash_profile"
    else
        RC_FILE="${HOME}/.bashrc"
    fi
    ;;
*)
    RC_FILE="${HOME}/.profile"
    ;;
esac

if [ -n "${RC_FILE}" ] && [ -f "${RC_FILE}" ]; then
    if ! grep -q "\.piflow/bin" "${RC_FILE}"; then
        echo "" >>"${RC_FILE}"
        echo '# Piflow PATH' >>"${RC_FILE}"
        echo 'export PATH="${HOME}/.piflow/bin:${PATH}"' >>"${RC_FILE}"
        echo "✓ 已将 ${BIN_DIR} 添加到 ${RC_FILE}"
    fi
fi

echo "✓ Piflow 安装就绪: ${WRAPPER}"
echo "提示: 重启终端或执行 'source ${RC_FILE}' 后即可直接敲 'piflow' 体验！"
