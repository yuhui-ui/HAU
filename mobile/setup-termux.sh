#!/data/data/com.termux/files/usr/bin/bash
set -e

echo "== HAU 手机端部署（Termux）=="
pkg update -y
pkg install -y nodejs-lts git

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo "当前 Node 版本过低，尝试安装 Termux 的最新 nodejs…"
  pkg install -y nodejs
fi

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo "需要 Node.js 22 或更高版本，请先在 Termux 升级 Node.js。"
  node -v
  exit 1
fi

REPO_DIR="$HOME/HAU"
if [ -d "$REPO_DIR/.git" ]; then
  echo "更新已有仓库：$REPO_DIR"
  git -C "$REPO_DIR" pull --ff-only
else
  echo "克隆仓库到：$REPO_DIR"
  git clone https://github.com/yuhui-ui/HAU.git "$REPO_DIR"
fi

cd "$REPO_DIR"
npm install --no-audit --no-fund
mkdir -p data

# 可选：安装 Termux:Boot 后，手机重启会自动启动。
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/HAU-mobile.sh" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
export PATH="/data/data/com.termux/files/usr/bin:$PATH"
termux-wake-lock 2>/dev/null || true
cd "$HOME/HAU"
mkdir -p data
nohup npm run mobile >> data/mobile.log 2>&1 &
EOF
chmod +x "$HOME/.termux/boot/HAU-mobile.sh"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

echo ""
echo "启动手机端面板和 MCP HTTP 入口…"
echo "面板地址：http://127.0.0.1:8788"
echo "如果手机浏览器打不开，请在 Termux 里确认服务仍在运行。"
echo "要开机自动启动，请另装 Termux:Boot（F-Droid）。"
echo ""
exec npm run mobile
