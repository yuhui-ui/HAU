# 手机端部署

这个项目现在可以通过 Termux 在 Android 手机上本地运行，包含：

- 本地数据面板（自适应手机屏幕）
- 面板内置校园问答，直接实时查课表、考试、成绩、学分、晨跑、学习通、门禁和一卡通余额
- 可添加到主屏幕的 PWA
- MCP StreamableHTTP 入口，供支持远程 MCP 的手机 AI 客户端调用

> iOS 不能在本机运行 Node.js 服务。iPhone 上只能在电脑/VPS 上运行本项目，再用 Safari 打开远程面板，或让手机 AI 通过远程 MCP 调用电脑上的服务。

## Android：Termux 一键部署

1. 在手机上安装 **Termux**（建议从 F-Droid 安装，不要用应用商店的旧版本）。
2. 打开 Termux，执行：

```bash
pkg update -y
pkg install -y git
git clone https://github.com/yuhui-ui/HAU.git
cd HAU
bash mobile/setup-termux.sh
```

`setup-termux.sh` 会：

- 安装 Node.js 22+ 和 git
- 安装 npm 依赖
- 生成登录自启动脚本（需要 Termux:Boot）
- 启动数据面板和 MCP HTTP 服务

启动后：

- 数据面板：<http://127.0.0.1:8788>
- MCP 地址和 Token 会打印在 Termux 里
- Token 文件：`~/HAU/data/mcp-http-token`

手机浏览器打开面板后，可以用 Chrome 菜单里的 **添加到主屏幕**，像 App 一样打开。

## 默认启动的 MCP 服务

`npm run mobile` 默认启动以下所有 profile：

| Profile | 用途 | 默认端口 |
|---|---|---|
| `hau` | 教务 | `8790` |
| `hau-msign` | 阳光晨跑 / 课外锻炼 | `8791` |
| `hau-pu` | PU 校园 | `8792` |
| `hau-xxt` | 学习通 | `8793` |
| `hau-evo` | 门禁 / 请假 | `8794` |

如果手机内存有限，只启动教务：

```bash
MOBILE_PROFILES=hau npm run mobile
```

每个地址都是：

```text
http://127.0.0.1:8790/mcp
```

认证方式二选一：

```text
Authorization: Bearer <token>
```

或者：

```text
http://127.0.0.1:8790/mcp?token=<token>
```

## 手机 AI 怎么接

手机 AI 必须支持 **远程 MCP / StreamableHTTP** 且允许设置自定义请求头。普通聊天 App 不支持，只能用来查看面板。

如果支持，添加 MCP 服务器：

- URL：`http://127.0.0.1:8790/mcp`（教务）或对应端口
- Header：`Authorization: Bearer <token>`
- Token：在 Termux 中运行 `cat ~/HAU/data/mcp-http-token`

如果手机 AI 运行在云端，无法访问你手机上的 `127.0.0.1`，需要把服务放到电脑或 VPS，再通过 Tailscale / HTTPS 隧道暴露。

## 电脑上运行，手机 AI 远程连

在 Windows 电脑上：

```powershell
$env:MCP_TRANSPORT="http"
$env:MCP_HTTP_HOST="0.0.0.0"
$env:MCP_HTTP_PORT="8790"
$env:CLASS_GRABBER_PROFILE="profiles\hau.json"
node src\index.js
```

或者在电脑上运行 `npm run mobile`，并设置：

```powershell
$env:MCP_HTTP_HOST="0.0.0.0"
npm run mobile
```

然后用 **Tailscale** 或 HTTPS 隧道把端口暴露给手机，手机 AI 填：

```text
http://<电脑的 Tailscale IP>:8790/mcp
```

Token 使用电脑上的 `data/mcp-http-token`。

> 不要把 8790 或 8788 直接映射到公网。面板没有登录保护，MCP 只有 Token 鉴权；暴露到公网前请使用 Tailscale、Cloudflare Tunnel 等带访问控制的通道。

## 开机自动启动

`setup-termux.sh` 会尝试写入：

```text
~/.termux/boot/HAU-mobile.sh
```

还需要安装 **Termux:Boot**（F-Droid）并至少手动打开一次。它会在手机重启后执行：

```bash
termux-wake-lock
cd ~/HAU
nohup npm run mobile >> data/mobile.log 2>&1 &
```

查看日志：

```bash
tail -f ~/HAU/data/mobile.log
```

## iOS

iOS 无法在普通 App 中运行 Node.js，因此不能像 Android 一样本地部署。可选方案：

- 在电脑/VPS 上运行服务，手机 Safari 用 Tailscale 访问面板；
- 手机 AI 支持远程 MCP 时，通过 Tailscale/HTTPS 连接电脑上的 `/mcp`；
- 如果只是看数据，直接用 Safari 的“添加到主屏幕”打开远程面板。

## 注意

- 手机端不需要重新输入任何人的账号；`data/` 在手机上首次启动时创建，账号需要本人在面板里登录。
- 不要把自己的 `data/`、`mcp-http-token` 或电脑上的 `master.key` 发给朋友。
- 手机 Termux 的 `nodejs-lts` 版本必须 >= 22；`setup-termux.sh` 会检查。
- Playwright 的浏览器登录在手机上不默认安装；项目现有的 CAS/PU/晨跑/门禁登录脚本和面板不需要 Playwright。
