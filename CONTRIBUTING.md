# Contributing

欢迎提交 Issue 或 Pull Request。

## 开发环境

- Node.js 20+
- Windows（当前附带的 `setup.cmd` / `start-dashboard.cmd` 是 Windows 脚本）
- 可选：Playwright（仅浏览器登录工具需要）

## 本地检查

```powershell
npm install
npm run sync-readme
npm run check
npm test
```

`npm run sync-readme` 会从 `src/index.js` 和 `profiles/*.json` 自动更新 README 中的 MCP 工具表与 Profile action 总览；GitHub Actions 也会在 main 分支 push 后自动执行。

## 提交前检查

1. 不要把 `data/`、`release/`、`node_modules/` 或任何账号配置加入提交。
2. 不要提交 `.class-grabber-mcp/master.key`。
3. 不要提交密码、Cookie、token、验证码或真实成绩数据。
4. 如果修改了 profile action，请同步更新 `README.md` 和 `FEATURES.md`。
5. 如果新增了可分享的功能，请确认 `scripts/build-share.ps1` 仍能生成不含个人数据的分享包。

## 代码风格

- 使用 2 个空格缩进。
- 使用 UTF-8 编码。
- 使用 LF 换行；Windows 脚本保持 CRLF。
- 尽量保持现有模块划分：`src/` 放业务逻辑，`profiles/` 放接口配置，`scripts/` 放登录与构建脚本，`public/` 放数据面板前端。
