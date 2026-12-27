# class-grabber-mcp

<p align="center">
  <strong>把教务系统、阳光晨跑、PU 校园、学习通和本地数据面板接到一起的 MCP 项目</strong>
</p>

<p align="center">
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22%2B-3C873A?logo=nodedotjs&logoColor=white" alt="Node.js 22+"></a>
  <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-SDK-1f6feb" alt="MCP SDK"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/yuhui-ui/HAU" alt="License"></a>
  <a href="https://github.com/yuhui-ui/HAU/commits/main"><img src="https://img.shields.io/github/last-commit/yuhui-ui/HAU" alt="Last commit"></a>
</p>

一个可配置的「抢课 + 教务查询 + 校园数据面板」MCP 服务器。它不绑定某一家教务系统，而是把「查课程 / 选课 / 查已选 / 退课 / 查课表 / 查成绩」都抽象成 `profile` 中可编辑的 HTTP 动作，因此可以接入正方、强智、青果或学校自研系统。

除了通用选课能力，仓库还内置了淮安大学校园场景的 profile 和本地数据面板：**教务、晨跑、PU 校园、学习通** 可以在一个网页里查看，也可以通过 MCP 交给 AI 查询。

完整功能表见 [FEATURES.md](FEATURES.md)。下文中的 `<PROJECT_DIR>` 表示你本机克隆或解压后的项目目录。

> 当前仓库自带一个可运行的本地 mock 演示：`profiles/example.json` + `test/mock-server.js`。接入真实学校时，只需要换 profile。

## ✨ 功能亮点

| 模块 | 能做什么 |
|---|---|
| 教务系统 | 课表、成绩、已选课程、考试安排、创新学分、学分类别、选课批次 |
| 阳光晨跑 | 今日签到、历史记录、出勤汇总、预警、期终总评 |
| 课外锻炼 | 今日签到、历史记录、考勤要求、出勤汇总 |
| PU 校园 | 各类型分数、活动类/成果类分类、我参与的/我发起的活动监测 |
| 学习通 | 扫码登录；只突出有作业未完成、有考试安排的课程；其余课程搜索 |
| 门禁通行 | 大华 EVO 账号登录；按日期查询进入/离开、通道、体温等通行记录 |
| 门禁请假 | 请假类型、列表、详情、提交、修改、撤回；审批/驳回；照片上传 |
| 本地数据面板 | 15 秒自动刷新，打开优先显示上次数据；刷新失败时保留最近一次成功结果并自动重试；手机可加到主屏幕 |
| 校园问答 | 手机面板内置问答，直接实时查课表、考试、成绩、学分、晨跑、学习通、门禁和一卡通余额 |
| 手机端部署 | Android Termux 一键部署；MCP StreamableHTTP 入口（Token 鉴权） |
| 账号安全 | AES-256-GCM 本地加密、用户目录密钥、面板只监听 `127.0.0.1` |
| MCP 工具 | 查询、选课、监控、页面读取、会话刷新、profile 热加载等通用工具 |

## 🚀 快速开始

要求：**Node.js 22+**。

```powershell
git clone https://github.com/yuhui-ui/HAU.git
cd HAU
npm install
npm run dashboard
```

Windows 用户也可以直接双击 `setup.cmd`：它会安装依赖、生成 MCP 配置、设置登录自启动并启动本地数据面板。

手机 Android 可以通过 Termux 部署，详见 [MOBILE.md](MOBILE.md)；iPhone 不能本地运行 Node.js，只能使用电脑/VPS 远程服务。

打开 <http://127.0.0.1:8788> 后，在面板里输入自己的教务账号、PU 账号，生成学习通二维码登录，或在「门禁账号」区输入学校 EVO 服务器、账号和密码。

生成 AI 客户端配置：

```powershell
npm run make-config
```

然后参考 [examples/mcp-config.example.json](examples/mcp-config.example.json) 或生成的 `mcp-config.local.json`，把 MCP 服务加到你的 AI 客户端。

## 🧭 架构

```mermaid
flowchart LR
    AI["AI 客户端 / DSH"] --> MCP["class-grabber-mcp"]
    MCP --> JWC["教务系统"]
    MCP --> MSIGN["阳光晨跑"]
    MCP --> PU["PU 校园"]
    MCP --> XXT["学习通"]
    MCP --> EVO["门禁 / EVO 通行记录"]
    Panel["本地数据面板"] --> JWC
    Panel --> MSIGN
    Panel --> PU
    Panel --> XXT
    Panel --> EVO
    Data["data/ 本地加密数据"] -.-> MCP
    Data -.-> Panel
    Key["~/.class-grabber-mcp/master.key"] -.-> Data
```

## 📚 文档

- [部署说明](DEPLOY.md)
- [手机端部署](MOBILE.md)
- [完整功能表](FEATURES.md)
- [安全说明](SECURITY.md)
- [贡献指南](CONTRIBUTING.md)
- [大华 EVO 门禁 APK 分析](docs/EVO_APK_ANALYSIS.md)

## 项目状态

- 教务、晨跑、PU 校园、学习通扫码登录、大华 EVO 门禁登录和数据面板已接入。
- 门禁通行记录和请假接口已用 mock 验证；真实服务器需要在面板填写学校 EVO 地址、账号和密码后确认。请假照片上传、修改、撤回、审批/驳回已接入；家长多角色和统计页暂未接入。
- 选课/抢课提交接口取决于学校是否开放选课批次；没有开放时只做只读查询。
- 学习通目前重点展示有作业未完成、有考试安排的课程；更细的作业/考试/成绩接口会继续按实际页面补齐。
- 所有学校账号、Cookie、token 只保存在本机 `data/`，不会提交到仓库。
- MCP 工具表和 Profile action 总览由 GitHub Actions 在 push 后自动同步；功能亮点等描述性文字随版本更新。

## 1. 目录

```text
class-grabber-mcp/
├─ package.json
├─ README.md
├─ FEATURES.md
├─ LICENSE
├─ SECURITY.md
├─ CONTRIBUTING.md
├─ .gitignore
├─ .gitattributes
├─ .editorconfig
├─ .github/
│  └─ workflows/
│     ├─ ci.yml
│     └─ readme-sync.yml
├─ examples/
│  ├─ mcp-config.example.json
│  └─ dsh-mcp.example.yml
├─ docs/
│  └─ EVO_APK_ANALYSIS.md
├─ profiles/
│  ├─ example.json          # 本地 mock 演示用 profile
│  ├─ hau.json              # 教务系统
│  ├─ hau-msign.json        # 阳光晨跑 / 课外锻炼
│  ├─ hau-pu.json           # PU 校园
│  ├─ hau-xxt.json          # 学习通
│  └─ hau-evo.json          # 大华 EVO 门禁 / 通行记录
├─ src/
│  ├─ index.js              # MCP 工具入口
│  ├─ config.js             # profile 加载/校验
│  ├─ http.js               # CookieJar + 请求执行器
│  ├─ actions.js            # 课程标准化、余量判断、二次确认
│  ├─ monitor.js            # 后台轮询抢课
│  ├─ browser.js            # Playwright 手动登录（可选）
│  ├─ page.js               # 页面表单/链接/表格提取
│  ├─ util.js
│  ├─ secrets.js            # 本地凭据/session 加密
│  ├─ xxt.js                # 学习通扫码登录
│  ├─ xxt-courses.js        # 学习通课程状态扫描
│  ├─ evo.js                # 大华 EVO 门禁登录与通行记录
│  └─ dashboard.js          # 本地数据面板
├─ public/
│  └─ dashboard.html
├─ scripts/
│  ├─ hau-cas-login.mjs
│  ├─ hau-msign-login.mjs
│  ├─ hau-pu-login.mjs
│  ├─ hau-evo-login.mjs
│  ├─ switch-account.mjs
│  ├─ make-config.mjs
│  ├─ sync-readme.mjs
│  ├─ install-autostart.ps1
│  ├─ remove-autostart.ps1
│  └─ build-share.ps1
├─ test/
│  ├─ mock-server.js
│  ├─ smoke.mjs
│  ├─ mcp-tools.mjs
│  └─ evo.mjs
├─ setup.cmd
├─ start-dashboard.cmd
├─ start-dashboard.ps1
└─ switch-account.cmd
```

`data/` 和 `release/` 是本地生成目录，已经写入 `.gitignore`，不要提交。

## 2. 先跑通本地演示

要求：Node.js 22+。

```powershell
cd <PROJECT_DIR>
npm install

# 终端 1：启动 mock 教务系统
npm run mock

# 终端 2：运行端到端自检（可选）
npm test
```

mock 提供 5 门课，其中 `1002`、`1004` 已满，`1001`、`1003`、`1005` 有余量；演示 Cookie 是 `session=demo`。

## 3. 把 MCP 加到客户端

以 stdio MCP 客户端为例（Claude Desktop / Cursor / Cherry Studio 等格式类似）：

```json
{
  "mcpServers": {
    "class-grabber": {
      "command": "node",
      "args": ["<PROJECT_DIR>\\src\\index.js"],
      "env": {
        "CLASS_GRABBER_PROFILE": "<PROJECT_DIR>\\profiles\\example.json"
      }
    }
  }
}
```

接入学校时把 `CLASS_GRABBER_PROFILE` 改成你的 profile 文件。

### 3.1 淮安大学（HAU / 强智教务）已接入

`profiles/hau.json` 已配置好以下只读动作，并已用真实账号验证通过：

| action | 说明 | 调用示例 |
|---|---|---|
| `schedule` | 学期理论课表 | `run_action(action: "schedule", vars: { xnxq01id: "2026-2027-1" })` |
| `grades` | 课程成绩（含通选课类别） | `run_action(action: "grades", vars: { kksj: "" })`，`kksj` 为空表示全部学期 |
| `exams` | 考试时间、考场、座位 | `run_action(action: "exams", vars: { xnxqid: "2026-2027-1" })` |
| `innovation_credits` | 创新学分项目 | `run_action(action: "innovation_credits")` |
| `selected` | 已选课程结果 | `run_action(action: "selected", vars: { xnxqid: "2026-2027-1" })` |
| `selection_rounds` | 当前选课批次 | `run_action(action: "selection_rounds")` |

教务 profile 的查询 action 有 30 秒内存缓存；同一 MCP 进程内重复查询会直接命中缓存，切换账号或重新登录时清空。数据面板默认再缓存 1 分钟，手动点刷新会强制重新查询。

MCP 客户端配置：

```json
{
  "mcpServers": {
    "hau-jwc": {
      "command": "node",
      "args": ["<PROJECT_DIR>\\src\\index.js"],
      "env": {
        "CLASS_GRABBER_PROFILE": "<PROJECT_DIR>\\profiles\\hau.json"
      }
    }
  }
}
```

登录会话说明：

- 登录走学校 CAS：`https://cas-new.hau.edu.cn/cas/login?service=http%3A%2F%2Fjwc.hau.edu.cn%2Fsso.jsp`，不是强智本地账号密码。
- 会话 Cookie 加密保存在 `data/hau-jwc-session.json`（已被 `.gitignore` 忽略）。
- 账号密码加密保存在本机 `data/credentials.json`，只被 `scripts/hau-cas-login.mjs` 读取；加密密钥在用户目录 `.class-grabber-mcp/master.key`。
- 会话过期时调用 MCP 工具 `refresh_session`，它会重新执行 CAS 登录脚本并重载会话。
- `scripts/hau-cas-login.mjs` 已处理：优先复用已保存的 CAS 会话（TGC）刷新强智会话，失败后才回退到 RSA 密码登录；并处理 ticket 回调、`/sso.jsp` 二次跳转、`/jsxsd/xk/LoginToXk` 强智票据交换。

如果选课中心（`/jsxsd/xsxk/xklc_list`）返回“未查询到数据”，说明当前没有开放选课批次，`list` / `grab` 还没有可验证的真实接口，因此暂未写入 `hau.json`。等选课开放、页面出现“进入选课”后，就能抓取 `jx0502zbid` 轮次 ID 并补上抢课动作。

### 3.1.1 选课开放后的流程（人工确认选课）

1. 调用 `run_action(action: "selection_rounds")`，确认当前轮次并拿到 `jx0502zbid`。
2. 调用 `list_courses` 拉取可选课程，整理成：课程号、课程名、教学班、教师、时间、余量、状态。
3. 把列表展示给用户，由用户选择具体课程和教学班。
4. 用户确认后调用 `grab_course(courseId, sectionId)`，把选课请求（含轮次 ID / token）发给教务服务器。
5. 立即用 `selected` / `list_enrolled` 二次确认，返回成功或具体失败原因。
6. 如果是先到先得且课程已满，可用 `start_monitor` 后台轮询；这一步是否启用由用户决定。

MCP 不会在用户确认前自动提交选课请求。当前 `hau.json` 尚未包含 `list` / `grab`，等选课开放后按实际抓包补齐。

### 3.1.2 切换账号

双击项目目录里的 `switch-account.cmd`，按提示输入学号：

- 已保存过的账号：先校验本机保存的 session，仍然有效就直接切换（通常不到 1 秒）；失效才重新登录
- 新账号：提示输入 CAS 密码（输入时不显示）

也可以命令行切换：

```powershell
cd <PROJECT_DIR>
node scripts\switch-account.mjs --use <已保存的学号>
```

脚本会自动：

1. 备份当前账号的 credentials 和 session 到 `data\accounts\<学号>\`
2. 已保存账号优先校验 session，失效时重新登录教务系统和阳光晨跑
3. 校验登录后的姓名/学号，不一致就恢复原账号
4. 写入 `data\active-account.json`
5. 通知正在运行的数据面板刷新；MCP 下次查询也会自动读取新 session

已保存账号会显示在数据面板的账号区；命令行也可以用 `--use <学号>` 直接切换。

如果 MCP 在 DSH 中仍显示旧账号，调用一次 `reload_profile` 或重启 DSH 即可。

也可以在 MCP 里直接用 `read_page` 查看任意外部页面，例如：

```text
read_page(url: "/jsxsd/xskb/xskb_list.do", maxChars: 2000)
```

### 3.2 阳光晨跑（msign.hau.edu.cn）已接入

`profiles/hau-msign.json` 已配置，并已用真实账号验证通过：

| action | 说明 |
|---|---|
| `today` | 当日晨跑签到 |
| `history` | 历史签到记录 |
| `requirement` | 本学期签到要求 |
| `summary` | 出勤率 / 开放次数 / 成功次数 |
| `grade` | 期终总评 |
| `warning` | 晨跑预警 |
| `punish` | 违纪情况 |
| `provision` | 管理规定 |
| `kw_today` | 课外锻炼当日签到 |
| `kw_history` | 课外锻炼历史记录 |
| `kw_requirement` | 课外锻炼考勤要求 |
| `kw_summary` | 课外锻炼出勤汇总 |

MCP 客户端配置可以用 `npm run make-config` 生成，或参考 `examples/mcp-config.example.json`。示例：

```json
{
  "mcpServers": {
    "hau-msign": {
      "command": "node",
      "args": ["<PROJECT_DIR>\\src\\index.js"],
      "env": {
        "CLASS_GRABBER_PROFILE": "<PROJECT_DIR>\\profiles\\hau-msign.json"
      }
    }
  }
}
```

调用示例：

```text
run_action(action: "today")
run_action(action: "summary")
run_action(action: "history")
refresh_session()
```

登录链：CAS → `msign.hau.edu.cn/caslogin.asp` → `goto.asp`（页面内带 `cxxgh` 和 `phycardhao`）→ `/exercise/clogin` → `/exercise/main`。`scripts/hau-msign-login.mjs` 已自动处理这段跳转，`refresh_session` 会调用它刷新 `data/hau-msign-session.json`。

### 3.3 实时校园数据面板

`src/dashboard.js` + `public/dashboard.html` 提供一个本地网页面板，自动刷新（默认 15 秒），展示：

- 晨跑 / 课外锻炼：今日签到、完成次数、出勤率、预警、最近记录
- 本周课表：按大节和星期排列
- 考试安排：考试时间、考场、座位号、授课教师
- 学分概览：创新学分、公共艺术、人文社科、自然科学、创新实践、公共选修合计
- 已选课程
- 全部课程成绩、平均绩点
- 选课批次状态
- PU校园：PU 账号登录、总成绩 / 活动类 / 成果类 / 行为习惯积分、分类明细、我参与的 / 我发起的活动监测
- 学习通：扫码登录，只突出有作业未完成和有考试安排的课程，其余课程可搜索
- 门禁通行：输入大华 EVO 服务器、账号和密码，按日期查看进入/离开、通道、体温
- 账号面板：输入教务 CAS 学号和密码、输入 PU 账号和密码、切换已保存的教务账号、学习通扫码、门禁登录
- 本地加密：凭据、session、PU token 和门禁 token 使用本机密钥加密保存
- 数据连续性：打开时优先显示浏览器缓存；服务端保留最近一次成功结果，部分刷新失败时继续展示缓存并在后台重试
- 校园问答：面板内置移动端友好问答，不经过 MCP；直接实时查询课表、考试、成绩、学分、晨跑、学习通、门禁和一卡通余额

启动：

```powershell
cd <PROJECT_DIR>
npm run dashboard
```

然后打开 <http://127.0.0.1:8788>。也可以双击项目目录里的 `start-dashboard.cmd`，它会检查服务是否在运行、启动后打开浏览器。

运行 `setup.cmd` 时会自动安装登录自启动。也可以单独执行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

它会在当前用户的「启动」文件夹创建 `ClassGrabberDashboard.lnk`，下次登录后自动启动后台服务，不自动打开浏览器。取消自启动：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\remove-autostart.ps1
```

自启动只保证面板服务在运行；网页里的数据仍然取决于本机 `data/` 中保存的 session 和对应网站是否可访问。会话过期时需要在面板重新登录。

如果之后移动了项目文件夹，需要重新运行一次 `scripts\install-autostart.ps1`，因为快捷方式会记录当前项目路径。

默认只监听 `127.0.0.1`，不会暴露到局域网。会话过期时面板后端会调用 profile 的 `auth.refreshScript` 自动刷新。

可调环境变量：

- `DASHBOARD_PORT`：端口，默认 `8788`
- `DASHBOARD_HOST`：监听地址，默认 `127.0.0.1`
- `DASHBOARD_CACHE_MS`：教务/晨跑/PU 数据缓存时间，默认 `60000`（1 分钟）；页面自动刷新会优先用缓存，手动刷新会强制重新查询

### 3.4 PU校园（第二课堂）已接入

PU 使用独立账号密码，不是教务 CAS 密码。`profiles/hau-pu.json` 已配置：

| action | 说明 |
|---|---|
| `score_summary` | 总成绩、活动类、成果类、行为习惯积分/学分 |
| `score_years` | 可选学年列表 |
| `score_categories` | 活动类分类学分 |
| `apply_categories` | 成果类分类学分 |
| `my_activities_pending` | 我参与的：报名审核中 |
| `my_activities_approved` | 我参与的：报名已通过 |
| `my_activities_rejected` | 我参与的：报名未通过 |
| `my_initiated_activities` | 我发起的活动 |

账号入口：数据面板顶部「PU校园账号」区域，输入 PU 账号和密码后点击「登录 PU」。  
登录链：`scripts/hau-pu-login.mjs` 调用 `https://apis.pocketuni.net/uc/user/login`，保存 token/sid 到加密 session。  
如果 PU 提示“需要手机号验证/账号合并”，先用浏览器或 App 完成 PU 账号激活，再回面板登录。

MCP 里使用 PU profile：

```json
{
  "mcpServers": {
    "hau-pu": {
      "command": "node",
      "args": ["<PROJECT_DIR>\\src\\index.js"],
      "env": {
        "CLASS_GRABBER_PROFILE": "<PROJECT_DIR>\\profiles\\hau-pu.json"
      }
    }
  }
}
```

调用示例：

```text
run_action(action: "score_summary", vars: { puType: "0", year: "0" })
run_action(action: "score_categories", vars: { puType: "0", year: "0" })
run_action(action: "my_activities_pending")
run_action(action: "my_initiated_activities")
refresh_session()
```

### 3.5 学习通（超星）已接入

学习通使用扫码登录，和教务 CAS、PU 账号都独立。`profiles/hau-xxt.json` 已配置：

| action | 说明 |
|---|---|
| `home` | 学习通主页 |
| `courses` | 我的课程页面（正文） |
| `courses_list` | 结构化课程列表（课程名、教师、courseId、classId、链接） |
| `my_courses` | 课程列表页面 |

账号入口：数据面板的「学习通账号」区域，点击「生成登录二维码」，用学习通 APP 扫码并确认。  
登录态保存到加密的 `data/hau-xxt-session.json`，不需要把密码交给脚本。  
数据面板现在只重点展示：

- 有作业未完成的课程（待做/未完成）
- 有考试安排的课程（未开始/进行中）
- 其余课程统一放进「其余课程」搜索栏

学习通课程状态需要逐门扫描作业和考试页面，首次约 30–60 秒，结果会缓存 10 分钟；面板里的「刷新课程状态」按钮可以手动重新扫描。  
更细的作业/考试/成绩接口会在登录后按实际页面继续补齐。

MCP 配置会自动生成 `hau-xxt` server；DSH 需要重启后加载。

### 3.6 门禁登录、通行与请假（大华 EVO）已接入

门禁 App 的包名是 `com.dahuatech.educloud`，主体是 WebView 壳，H5 使用大华 EVO 的 `/evo-apigw` 接口。详细 APK 分析见 [docs/EVO_APK_ANALYSIS.md](docs/EVO_APK_ANALYSIS.md)。

数据面板新增「门禁账号」「门禁通行」和「门禁请假」区：

- 输入学校 EVO 服务器 IP/域名、端口、账号和密码
- 登录后查询指定日期的通行记录
- 显示进入/离开方向、通道名称、时间和体温
- 请假区可以加载请假类型、查看我的请假/已处理记录、提交请假、修改待审批申请、撤回申请
- 请假详情页可以查看审批人；有审批权限的账号可以同意/驳回
- 请假支持上传图片，最多 9 张，单张不超过 10MB
- 退出登录会删除本机门禁 session 和凭据

已解析出的关键接口：

| 用途 | 接口 |
|---|---|
| 版本发现 | `GET /evo-apigw/evo-brm/version` |
| 模块版本 | `GET /evo-apigw/evo-brm/{version}/config/get-version` |
| 登录公钥 | `GET /evo-apigw/evo-oauth/{version}/oauth/public-key` |
| 账号登录 | `POST /evo-apigw/evo-erm/{version}/login`（密码用 RSA 公钥加密） |
| 人员信息 | `GET /evo-apigw/evo-erm/{version}/person/permission` |
| 人脸通行记录 | `GET /evo-apigw/evo-edu-fas/{version}/recognition-record/inout/list?date=YYYY-MM-DD&personId=...` |
| 闸机通行记录 | `GET /evo-apigw/evo-edu-gas/{version}/event-record/event/list?date=YYYY-MM-DD&personId=...` |
| 请假类型 | `GET /evo-apigw/evo-erm/{version}/approval/leave/type` |
| 请假列表 | `GET /evo-apigw/evo-erm/{version}/approval/leave/info?personId=...&personType=...&orgCode=...&queryFlag=1` |
| 请假详情 | `GET /evo-apigw/evo-erm/{version}/approval/leave/detail/{approvalId}` |
| 提交请假 | `POST /evo-apigw/evo-erm/{version}/approval/leave` |
| 修改请假 | `PUT /evo-apigw/evo-erm/{version}/approval/leave/info` |
| 撤回请假 | `POST /evo-apigw/evo-erm/{version}/approval/change/recall` |
| 审批/驳回 | `PUT /evo-apigw/evo-erm/{version}/approval/{approvalId}` |
| 上传照片 | `POST /evo-apigw/evo-erm/{version}/approval/photo/upload`（multipart，字段名 `file`） |

请假提交字段：`personId`、`proposerId`、`leaveType`、`startTime`、`endTime`、`reason`、`approvalPhoto`、`personType`、`approvalStat=0`。开始/结束时间使用 `YYYY-MM-DD HH:mm:ss`。修改使用相同字段并加 `id` 和 `approvalStat=5`；审批使用 `approvalStat=1`（同意）或 `2`（驳回）、`type=1`、`id=approvalId`。照片上传返回 `ossUrl`，多个地址用 `|` 拼接进 `approvalPhoto`。

当前学生请假主流程、请假详情、修改、撤回、审批/驳回和照片上传均已接入；家长/多角色代学生申请和请假统计页暂未接入。

服务器地址没有写死在 APK 里，App 登录页本身也是让用户填写 IP/端口，因此第一次使用需要在面板里填写学校 EVO 服务器地址。服务器不写协议时默认 `https://`；内网 HTTP 服务器请写成 `http://IP`。如果学校 EVO 使用自签 HTTPS 证书，登录时勾选「忽略 HTTPS 证书错误」。MCP 的 `hau-evo` profile 提供 `person`、`inout_list_fas`、`inout_list_gas`、`leave_types`、`leave_list`、`leave_detail`、`leave_apply`、`leave_update`、`leave_cancel`、`leave_approve` 这些 action；通行记录 action 需要传 `date`（`YYYY-MM-DD`），请假 action 需要传对应字段。照片上传目前通过网页完成。

登录态和版本映射保存到加密的 `data/hau-evo-session.json`，凭据保存到 `data/hau-evo-credentials.json`。登录失败详情（不含密码）会写入 `data/evo-login-errors.log` 方便排查。登录、通行记录查询和 token 失效自动重新登录流程已用本地 mock 验证；学校真实服务器需要填入地址和账号后确认。MCP 配置会自动生成 `hau-evo` server。

### 3.7 本地数据安全

- 账号密码、PU token、学习通 session、浏览器 session 使用 AES-256-GCM 加密保存，密钥在用户目录 `.class-grabber-mcp/master.key`，不在项目目录里。
- 把 `data/` 复制到另一台电脑通常无法解密，避免账号数据随文件夹外泄。
- 面板只监听 `127.0.0.1`，API 不返回 Cookie/密码/token，也不设置跨域头。
- 调试 HTML 默认不落盘，只有设置 `CLASS_GRABBER_DEBUG_HTML=1` 才会写。
- 删除 `data/` 后，运行中的 MCP 会在下一次动作时清空内存里的旧 Cookie。

## 4. 接入学校网站需要哪些信息

最省事的方式是让我按抓包结果直接写 profile。需要你提供：

1. 教务系统地址（例如 `https://jw.xxx.edu.cn`）。
2. 登录方式：统一认证 / 账号密码 / 扫码 / 验证码。
3. 浏览器 DevTools → Network 里，以下几个请求的「请求 URL、Method、Query、Form Data/JSON、响应示例」：
   - 查询可选课程的请求
   - 提交选课的请求
   - 查询已选课程的请求
   - 退课请求（可选）
   - 课表 / 成绩 / 通知请求（如果要查询这些信息）
4. 登录后的 Cookie（请不要直接发密码；Cookie 只保存在本地 `data/session.json`）。

也可以先只发学校网址，我用 `read_page` 或浏览器登录后看页面结构，再判断接口。

## 5. profile 怎么写

完整示例见 [`profiles/example.json`](profiles/example.json)。核心结构：

```json
{
  "name": "my-school",
  "baseUrl": "https://jw.example.edu.cn",
  "headers": {
    "Referer": "{{baseUrl}}/jwglxt/xsxk/index.html",
    "X-Requested-With": "XMLHttpRequest"
  },
  "auth": {
    "mode": "cookie",
    "cookie": "",
    "loginUrl": "https://jw.example.edu.cn/login",
    "loginUrlPattern": "/login",
    "browser": {
      "headless": false,
      "loginSuccessUrl": "/jwglxt/xsxk/",
      "loginSuccessSelector": "#main",
      "loginCookieNames": ["JSESSIONID"]
    }
  },
  "vars": {
    "xn": "2025-2026",
    "xqm": "3"
  },
  "actions": {
    "list": {
      "method": "POST",
      "path": "/jwglxt/xsxk/list.html",
      "contentType": "form",
      "body": { "xnm": "{{xn}}", "xqm": "{{xqm}}", "kcmc": "{{keyword}}" },
      "response": {
        "success": { "path": "code", "equals": 0 },
        "messagePath": "msg",
        "itemsPath": "data.rows",
        "fields": {
          "id": "kch",
          "name": "kcmc",
          "section": "kxh",
          "teacher": "xm",
          "schedule": "sksj",
          "remaining": "syrs",
          "status": "xkzt"
        }
      }
    }
  }
}
```

### 5.1 动作字段

| 字段 | 说明 |
|---|---|
| `method` | `GET` / `POST`，默认 GET |
| `path` | 接口路径，可写相对路径或完整 URL |
| `query` | 查询参数对象 |
| `headers` | 本动作额外请求头，会覆盖全局 headers |
| `body` | 请求体对象或字符串 |
| `contentType` | `json` / `form` / `raw`；对象默认按 JSON 发送 |
| `timeoutMs` | 本动作超时毫秒数 |
| `steps` | 多步请求：先 GET 拿 token，再 POST 选课 |
| `extract` | 从某一步响应提取变量，供后面的 `{{变量}}` 使用 |
| `response` | 如何判断成功、消息在哪、列表在哪、字段映射 |

### 5.2 模板变量与编码

- `{{courseId}}`：普通变量。在 `path` 中会做 URL 编码，在 body 中不编码。
- `{{{courseId}}}`：强制不编码（有时 token 里有 `%` 或 `/`，需要原样拼进 body）。
- 未定义的变量会变成空字符串。
- 特殊变量：`{{baseUrl}}`、`{{now}}`，以及 `env.XXX`（读取环境变量）。
- 工具参数 `extra` / `vars` 会覆盖 profile 里的同名变量。

### 5.3 多步请求与 token

很多教务系统选课前要先请求一次预选接口，拿到 token：

```json
"grab": {
  "steps": [
    {
      "method": "GET",
      "path": "/jwglxt/xsxk/pre.html",
      "extract": {
        "csrf": {
          "from": "text",
          "regex": "token\\s*[:=]\\s*[\"']([^\"']+)",
          "group": 1
        }
      }
    },
    {
      "method": "POST",
      "path": "/jwglxt/xsxk/add.html",
      "contentType": "form",
      "body": {
        "kch": "{{courseId}}",
        "kxh": "{{sectionId}}",
        "token": "{{csrf}}"
      }
    }
  ],
  "response": {
    "success": { "path": "code", "equals": 0 },
    "messagePath": "msg",
    "alreadyPatterns": ["已选过", "重复选"]
  }
}
```

`extract` 支持 `from: json | text | header | cookie | status | url`。

### 5.4 成功判断与列表映射

```json
"response": {
  "success": { "path": "code", "equals": 0 },
  "messagePath": "msg",
  "itemsPath": "data.rows",
  "fields": {
    "id": "kch",
    "name": "kcmc",
    "section": "kxh",
    "teacher": "xm",
    "schedule": "sksj",
    "remaining": "syrs",
    "status": "xkzt"
  }
}
```

- `success` 也可以使用 `in`、`includes`、`regex`、`gt` 等条件；不写则默认 HTTP 2xx 成功。
- `alreadyPatterns`：返回「已选过」「重复选」时也视为最终已成功，避免反复提交。
- 即使 profile 没有配置 `fields`，程序也会尝试自动识别 `kch/kcmc/kxh/xm/sksj/syrs/xkzt` 等常见字段。

### 5.4.1 读取 HTML 表格（强智等 JSP 系统）

如果接口返回 HTML 而不是 JSON，用 `response.htmlTable`：

```json
"schedule": {
  "method": "POST",
  "path": "/jsxsd/xskb/xskb_list.do",
  "contentType": "form",
  "body": {
    "xnxq01id": "{{xnxq01id}}",
    "zc": "{{zc}}",
    "kbjcmsid": "{{kbjcmsid}}"
  },
  "response": {
    "success": { "from": "text", "includes": "学期理论课表" },
    "htmlTable": {
      "tableIndex": 0,
      "headerRow": 0,
      "firstDataRow": 1,
      "headers": ["slot", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"]
    },
    "fields": {
      "slot": "slot",
      "monday": "星期一",
      "tuesday": "星期二",
      "wednesday": "星期三",
      "thursday": "星期四",
      "friday": "星期五",
      "saturday": "星期六",
      "sunday": "星期日"
    }
  }
}
```

- `tableIndex`：取页面第几个 `<table>`，从 0 开始。
- `headerRow` / `firstDataRow`：表头行和数据起始行。
- `headers`：显式指定列键；不写时用表头文字作为键（适合成绩表）。
- `fields`：把列键映射成统一字段名。
- `skipShortRows` 默认 `true`，会自动跳过“未查询到数据”这类短行。

当前 HAU 的 `schedule`、`grades`、`selected` 都使用这种模式。

如果页面没有表格、只需要正文，用 `response.htmlText: true`：

```json
"response": {
  "success": { "from": "text", "includes": "签到汇总" },
  "htmlText": true,
  "fields": { "title": "title", "text": "text" }
}
```

返回一个 `{ title, text }` 条目。HAU 的 `hau-msign.json`（阳光晨跑）全部使用这种模式。

### 5.5 余量判断

```json
"availability": {
  "remainingField": "syrs",
  "openStatusValues": ["可选", "未选", "1"],
  "closedStatusValues": ["已满", "不可选", "0"],
  "pollGrabWhenUnknown": true
}
```

`remaining > 0` → 可选；`remaining == 0` → 已满；无法判断时，`pollGrabWhenUnknown: true` 表示仍然尝试抢。

### 5.6 登录

支持三种方式，任选其一：

1. **手动 Cookie**：在浏览器登录后复制 Cookie，调用 `set_cookie` 工具，或写进 profile 的 `auth.cookie`。
2. **交互式浏览器登录**：调用 `browser_login`，弹出 Chromium，手动完成统一认证/验证码/扫码，成功后自动保存 Cookie。需要先安装：

   ```powershell
   npm install playwright
   npx playwright install chromium
   ```

   在 `auth.browser` 里配置一个登录成功条件（`loginSuccessUrl` / `loginSuccessSelector` / `loginCookieNames` 至少一个）。
3. **自动填账号密码（可选）**：设置环境变量 `CLASS_GRABBER_USERNAME`、`CLASS_GRABBER_PASSWORD`，在 `auth.browser` 里配置 `usernameSelector`、`passwordSelector`、`submitSelector`，调用 `browser_login` 时传 `autoFill: true`。验证码仍需手动处理。

Cookie 默认保存在 `data/session.json`，被 `.gitignore` 忽略（建议不要提交）。

## 6. MCP 工具

<!-- BEGIN AUTO:TOOLS -->
| 工具 | 作用 |
|---|---|
| `session_status` | 查看 profile、Cookie 名称/过期时间、可用 action、监控状态 |
| `set_cookie` | 手动写入 Cookie（整段 Cookie 或单条 Set-Cookie） |
| `browser_login` | 打开浏览器手动登录并保存会话 |
| `list_courses` | 查询可选课程，返回标准化课程列表与余量状态 |
| `run_action` | 执行任意自定义 action：课表、成绩、通行记录、请假等 |
| `read_page` | 用当前会话 GET 页面，返回正文、表单、链接、表格；JSON 直接返回 |
| `check_course` | 查询指定课程/教学班是否可选 |
| `grab_course` | 选一次课，可选二次确认 |
| `drop_course` | 退课（需要 profile 配置 `drop`） |
| `start_monitor` | 后台轮询：`poll` / `spam` / `hybrid`，自动重试直到成功 |
| `stop_monitor` | 停止监控 |
| `monitor_status` | 查看轮次、尝试次数、成功目标、日志 |
| `get_profile` | 查看当前 profile（Cookie/Authorization 脱敏） |
| `refresh_session` | 执行 `auth.refreshScript` 登录脚本并重载会话 |
| `reload_profile` | 修改 profile 后热加载 |
<!-- END AUTO:TOOLS -->

> 上表由 `npm run sync-readme` 从 `src/index.js` 自动生成。

### 监控策略

- `poll`：每轮先查课程列表，有余量或状态未知才发选课请求。适合大部分系统，推荐先用这个。
- `spam`：每轮直接发选课请求，不查列表。速度快，但请求量更大。
- `hybrid`：能查到列表时按 `poll` 过滤，查不到课程时也尝试直接选。

建议先用 `intervalMs: 1500`、`concurrency: 3`。部分学校有频率限制或验证码，先小流量试。

### Profile action 总览

<!-- BEGIN AUTO:PROFILE_ACTIONS -->
| Profile | 用途 | actions |
|---|---|---|
| `example.json` | Mock 演示 | `list`、`grab`、`list_enrolled`、`drop` |
| `hau.json` | 教务系统 | `schedule`、`grades`、`exams`、`innovation_credits`、`selected`、`selection_rounds` |
| `hau-msign.json` | 阳光晨跑 / 课外锻炼 | `today`、`history`、`requirement`、`summary`、`grade`、`warning`、`punish`、`provision`、`kw_today`、`kw_history`、`kw_requirement`、`kw_summary` |
| `hau-pu.json` | PU 校园 | `score_years`、`score_summary`、`score_categories`、`apply_categories`、`my_activities_pending`、`my_activities_approved`、`my_activities_rejected`、`my_initiated_activities` |
| `hau-xxt.json` | 学习通 | `home`、`courses`、`courses_list`、`my_courses` |
| `hau-evo.json` | 门禁通行 / 请假（大华 EVO） | `person`、`inout_list_fas`、`inout_list_gas`、`leave_types`、`leave_list`、`leave_apply`、`leave_cancel`、`leave_detail`、`leave_update`、`leave_approve` |
<!-- END AUTO:PROFILE_ACTIONS -->

> 上表由 `npm run sync-readme` 从 `profiles/*.json` 自动生成；新增 action 后运行一次即可更新。

## 7. 增加课表 / 成绩 / 通知等读取动作

在 `profile.actions` 里新增一个动作即可，然后在 MCP 中调用 `run_action`：

```json
"schedule": {
  "method": "POST",
  "path": "/jwglxt/kbcx/xskbcx_cxXsKb.html",
  "contentType": "form",
  "body": {
    "xnm": "{{xn}}",
    "xqm": "{{xqm}}"
  },
  "response": {
    "success": { "path": "code", "equals": 0 },
    "messagePath": "msg",
    "itemsPath": "data",
    "fields": {
      "name": "kcmc",
      "teacher": "xm",
      "schedule": "sksj",
      "room": "cdmc"
    }
  }
}
```

然后：

```text
run_action(action: "schedule", vars: { xn: "2025-2026", xqm: "3" })
```

如果页面是服务端渲染的 HTML，也可以直接：

```text
read_page(url: "/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151")
```

它会返回页面的表格、链接和表单，方便继续定位接口。

## 8. 排错

- **`profile 缺少 actions.grab` / `actions.list`**：只读 profile 可以没有这两个 action；`list_courses` 需要 `list`，抢课/监控需要 `grab`。HAU 当前只读 profile 未配置。
- **`refresh_session` 失败**：说明 CAS 登录脚本没跑通，可能是需要 MFA、验证码或学校认证页改版。可先用 `browser_login` 手动登录，或运行 `node scripts/hau-cas-login.mjs` 看具体失败页面。
- **教务数据为空，但晨跑/PU 有数据**：通常是教务 CAS 会话过期。接口会返回 `cas-new.hau.edu.cn/cas/login` 的脚本跳转，面板会自动运行 `scripts/hau-cas-login.mjs` 重试；仍然失败时在账号区重新登录。
- **`登录会话已失效`**：重新 `browser_login` 或 `set_cookie`。如果请求被 302 到统一认证，请求会明确报这个错。
- **列表为空**：检查 `itemsPath` 是否指向真正的数组，先在浏览器里看响应 JSON 结构；也可以临时用 `read_page` 看接口返回。
- **选课成功但没停**：`list_enrolled` 没配置或字段映射不对，`verifyEnrollment` 无法确认。简化处理：把 `start_monitor` 的 `verify` 设为 `false`，但建议先修正已选列表接口。
- **`npm install` 后找不到 Playwright**：Playwright 是可选依赖，用 `npm install playwright && npx playwright install chromium` 单独安装。

## 9. 安全与使用边界

- `data/` 目录保存加密后的凭据/session/PU token，仍属于登录凭证，不要提交到仓库或发给别人。
- 本项目只做你本人账号下的查询和选课请求，不包含验证码识别、代理池或绕过学校风控的代码。
