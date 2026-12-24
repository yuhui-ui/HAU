# Security Policy

## 不要提交的内容

本项目的 `data/` 目录保存登录凭据、session、PU token、学习通 token 和门禁 token。这些文件即使经过加密，也属于本地登录凭证，不能提交到 Git 仓库、网盘或聊天记录中。

使用 `.gitignore` 后，以下内容默认不会被提交：

- `data/`
- `release/`
- `node_modules/`
- `mcp-config.local.json`
- `dsh-mcp.local.yml`
- `profiles/*.local.json`
- `.env`

加密密钥也位于项目目录之外：

```text
~/.class-grabber-mcp/master.key
```

## 本地加密

账号密码、session、PU token、学习通 session 和门禁 token 使用 AES-256-GCM 加密保存。每台电脑使用独立的用户目录密钥，因此把 `data/` 复制到另一台电脑通常无法解密。

## 面板安全

- 数据面板默认只监听 `127.0.0.1`。
- API 不返回密码、Cookie 或 token。
- 面板不设置跨域响应头。
- 调试 HTML 默认不落盘。

## 报告问题

如果发现账号数据可能泄露、接口鉴权问题或本地文件权限问题，请先删除相关 `data/` 文件和本地密钥，再通过 GitHub Issue 描述问题，不要贴出账号、密码、Cookie、token 或完整请求日志。
