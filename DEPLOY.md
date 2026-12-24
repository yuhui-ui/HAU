# 部署说明

这个项目是本地 MCP + 本地数据面板，不需要部署到服务器，也**不包含任何人的账号数据**。每个使用者都要在自己的电脑上运行，并在面板里输入自己的学校账号。

## 要求

- Windows 10/11（推荐）
- Node.js 22 或更高版本：https://nodejs.org/
- 能访问学校教务、晨跑、PU、学习通和门禁服务

Android 手机端部署见 [MOBILE.md](MOBILE.md)；iOS 不能本地运行 Node.js，只能通过电脑/VPS 远程使用。

## 最简单的方式：下载发布包

1. 打开仓库的 Releases 页面，下载最新的 `class-grabber-mcp-share-*.zip`。
2. 解压到任意目录，例如 `D:\class-grabber-mcp`。
3. 双击 `setup.cmd`。它会：
   - 检查 Node.js 版本
   - 安装 npm 依赖
   - 生成 MCP 客户端配置
   - 安装登录自启动
   - 启动本地数据面板
4. 浏览器打开 <http://127.0.0.1:8788>。
5. 在面板里输入你自己的教务、PU、学习通、门禁账号。

发布包不包含 `data/`、`node_modules/` 和任何本地账号数据。每台电脑第一次启动时，`data/` 会自动创建。

## 手动启动

```powershell
cd <解压目录>
npm install
npm run dashboard
```

然后打开 <http://127.0.0.1:8788>。

需要生成 MCP 客户端配置时：

```powershell
npm run make-config
```

再参考 `examples/mcp-config.example.json`，把 MCP 服务加到你的 AI 客户端。教务、晨跑、PU、学习通、门禁分别对应 `profiles/` 下的 profile。

## 给 AI 客户端用

`npm run make-config` 会生成 `mcp-config.local.json` 和 `dsh-mcp.local.yml`。配置里只包含本地路径，不包含密码。账号密码和登录态保存在本机的加密 `data/` 目录中。

## 常见问题

- `setup.cmd` 提示 Node.js 版本不对：安装 Node.js 22 或更高版本，重新打开终端后再运行。
- 数据面板能打开但教务为空：教务 CAS 会话过期，在面板账号区重新登录，或运行 `node scripts/hau-cas-login.mjs`。
- 门禁登录失败：在面板填写学校 EVO 服务器地址、端口、账号和密码；自签 HTTPS 勾选「忽略 HTTPS 证书错误」。
- 选课提交：只在选课批次开放时可用；默认 profile 是只读课表/成绩/考试等查询。

## 安全

- 不要把 `data/`、`mcp-config.local.json`、`dsh-mcp.local.yml` 提交到仓库。
- 不要把本机的 `C:\Users\你\.class-grabber-mcp\master.key` 发给别人。
- 数据面板只监听 `127.0.0.1`，不会暴露到局域网或公网。
