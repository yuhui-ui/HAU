# 功能表

## 一、MCP 工具（通用）

| 工具 | 作用 |
|---|---|
| `session_status` | 查看当前 profile、Cookie 名称/过期时间、可用 action、监控状态 |
| `set_cookie` | 手动写入 Cookie（整段 Cookie 或单条 Set-Cookie） |
| `browser_login` | 打开浏览器手动登录并保存会话（需安装 Playwright） |
| `list_courses` | 查询可选课程及余量 |
| `check_course` | 查询指定课程/教学班的可选状态 |
| `grab_course` | 选一次课，可选二次确认 |
| `drop_course` | 退课（需配置 drop action） |
| `start_monitor` | 后台轮询抢课，支持 poll / spam / hybrid |
| `stop_monitor` | 停止后台监控 |
| `monitor_status` | 查看监控轮次、尝试次数、成功目标和日志 |
| `run_action` | 执行当前 profile 的任意自定义 action |
| `read_page` | 用当前登录会话 GET 页面，返回正文、表单、链接、表格；JSON 直接返回 |
| `refresh_session` | 执行 profile 的 auth.refreshScript 刷新会话 |
| `get_profile` | 查看当前 profile（Cookie/Authorization 脱敏） |
| `reload_profile` | 修改 profile 后热加载 |

## 二、教务系统（HAU / 强智）

| 功能 | MCP action | 状态 |
|---|---|---|
| 学期理论课表 | `schedule` | 已接入并验证 |
| 课程成绩（含通选课类别） | `grades` | 已接入并验证 |
| 已选课程 | `selected` | 已接入并验证 |
| 考试时间、考场、座位 | `exams` | 已接入并验证 |
| 创新学分查询 | `innovation_credits` | 已接入并验证 |
| 选课批次查询 | `selection_rounds` | 已接入，是否有批次取决于学校 |
| 选课 / 抢课提交 | `list` / `grab` | 待选课中心开放后抓包补齐 |

## 三、阳光晨跑（msign）

| 功能 | MCP action | 状态 |
|---|---|---|
| 当日签到 | `today` | 已接入 |
| 历史签到 | `history` | 已接入 |
| 签到要求 | `requirement` | 已接入 |
| 出勤汇总 | `summary` | 已接入 |
| 期终总评 | `grade` | 已接入 |
| 晨跑预警 | `warning` | 已接入 |
| 违纪情况 | `punish` | 已接入 |
| 管理规定 | `provision` | 已接入 |
| 课外锻炼当日签到 | `kw_today` | 已接入 |
| 课外锻炼历史记录 | `kw_history` | 已接入 |
| 课外锻炼考勤要求 | `kw_requirement` | 已接入 |
| 课外锻炼出勤汇总 | `kw_summary` | 已接入 |

## 四、PU校园（第二课堂）

| 功能 | MCP action | 状态 |
|---|---|---|
| PU 账号登录 | 面板「PU校园账号」/ `scripts/hau-pu-login.mjs` | 已接入，待输入 PU 账号验证 |
| 总成绩、活动类、成果类、行为习惯积分/学分 | `score_summary` | 已接入，待登录验证 |
| 学年列表 | `score_years` | 已接入 |
| 活动类分类学分 | `score_categories` | 已接入 |
| 成果类分类学分 | `apply_categories` | 已接入 |
| 我参与的：报名审核中 | `my_activities_pending` | 已接入 |
| 我参与的：报名已通过 | `my_activities_approved` | 已接入 |
| 我参与的：报名未通过 | `my_activities_rejected` | 已接入 |
| 我发起的活动 | `my_initiated_activities` | 已接入 |

## 五、学习通（超星）

| 功能 | 配置 / 入口 | 状态 |
|---|---|---|
| 扫码登录 | 面板「学习通账号」生成二维码，学习通 APP 扫码 | 已接入 |
| 学习通主页 | `home` | 已接入 |
| 我的课程页面 | `courses`、`my_courses` | 已接入 |
| 结构化课程列表 | `courses_list`（课程名、教师、courseId、classId、链接） | 已接入 |
| 课程状态筛选 | 只突出有作业未完成、有考试安排的课程，其余放入搜索栏 | 已接入 |
| 作业 / 考试详情 | 作业状态/截止时间、考试时间/状态 | 已接入 |
| 成绩等更细数据 | 登录后按实际页面继续补齐 | 待后续 |

## 六、门禁通行与请假（大华 EVO）

| 功能 | 说明 | 状态 |
|---|---|---|
| 门禁登录 | 学校 EVO 服务器 IP/域名、端口、账号、密码登录 | 已接入（mock 验证） |
| 通行记录 | 按日期查询进入/离开、通道、体温 | 已接入（mock 验证） |
| 双接口兼容 | 支持 `evo-edu-fas` 人脸通行记录和 `evo-edu-gas` 闸机通行记录 | 已接入 |
| 门禁请假 | 查看请假类型、我的请假/已处理记录、详情、提交、修改、撤回 | 已接入（mock 验证） |
| 审批/驳回 | 有审批权限的账号可同意或驳回待审批申请 | 已接入（mock 验证） |
| 照片上传 | 支持最多 9 张图片、单张 10MB，保存 `ossUrl` 到 `approvalPhoto` | 已接入（mock 验证） |
| 家长/多角色 | 家长代学生选择、多角色切换 | 待后续 |
| 请假统计 | 按组织/日期统计请假 | 待后续 |
| 自动续期 | token 失效后使用本地加密凭据自动重新登录 | 已接入 |
| 登录态 | 服务器、token、模块版本、人员 ID 保存到加密 session | 已接入 |

## 七、数据面板

| 模块 | 内容 |
|---|---|
| 账号面板 | 教务 CAS 学号/密码登录、已保存账号切换 |
| PU 账号面板 | PU 账号/密码登录 |
| 学习通账号面板 | 生成登录二维码、学习通 APP 扫码、退出学习通 |
| 学习通作业/考试 | 只展示有未完成作业、有考试安排的课程；其余课程可通过搜索栏筛选 |
| 门禁通行面板 | 输入 EVO 服务器、端口、账号、密码登录；按日期显示进入/离开、通道、体温 |
| 门禁请假面板 | 加载请假类型、查看我的请假/已处理记录、提交请假、撤回审批中申请 |
| 登录自启动 | `setup.cmd` 自动安装；也可单独运行 `scripts/install-autostart.ps1`，登录 Windows 后自动在后台启动面板 |
| 查询缓存 | 教务 action 30 秒内存缓存；面板数据默认缓存 1 分钟，手动刷新强制更新 |
| 数据缓存兜底 | 打开优先显示浏览器缓存；服务端保留最近一次成功结果，部分刷新失败时继续显示缓存并重试 |
| 校园问答 | 面板顶部内置问答，手机端可用；直接实时查课表、考试、成绩、学分、晨跑、学习通、门禁和一卡通余额 |
| 晨跑 / 课外锻炼 | 今日状态、完成次数、出勤率、最近记录 |
| 本周课表 | 按大节和星期排列 |
| 考试安排 | 日期、时间、考场、座位、教师 |
| 学分概览 | 创新学分、公共艺术、人文社科、自然科学、创新实践、公共选修合计 |
| PU 成绩 | 总成绩、活动类、成果类、行为习惯积分/学分、分类明细 |
| PU 活动监测 | 待审核、已通过、未通过、我发起的活动列表 |
| 已选课程 / 选课状态 | 当前学期已选课程、选课批次 |
| 课程成绩 | 课程数、总学分、平均绩点、成绩明细 |

## 八、手机端部署

| 功能 | 说明 | 状态 |
|---|---|---|
| Android Termux | `mobile/setup-termux.sh` 一键安装 Node 22+、依赖并启动面板和 MCP | 已支持 |
| PWA 面板 | 手机浏览器可添加到主屏幕，service worker 缓存面板外壳 | 已支持 |
| MCP StreamableHTTP | `MCP_TRANSPORT=http` 提供多个会话的 `/mcp` 入口，Bearer Token 鉴权 | 已支持 |
| 远程 MCP | 电脑/VPS 绑定 Tailscale/HTTPS 后，支持的手机 AI 可远程调用 | 需客户端支持 |
| iOS 本地运行 | 普通 iPhone 不能运行 Node 服务 | 不支持 |

## 九、账号与安全

| 项目 | 说明 |
|---|---|
| 账号切换 | 面板/命令行按学号切换教务账号；已保存账号会优先复用有效 session，通常 1 秒内完成，失效时自动重新登录 |
| PU 登录 | 独立账号密码，不混用教务 CAS 密码 |
| 本地加密 | 凭据、session、PU token、学习通 session、门禁 token 使用 AES-256-GCM 加密 |
| 密钥位置 | 用户目录 `.class-grabber-mcp/master.key`，不在项目目录 |
| 面板监听 | 默认只监听 `127.0.0.1`，不暴露局域网 |
| API 输出 | 不返回 Cookie、密码、token；不设置跨域头 |
| 调试落盘 | 默认关闭，只有 `CLASS_GRABBER_DEBUG_HTML=1` 才写 |
| 本地数据清理 | 删除 `data/` 和用户目录 `.class-grabber-mcp` 即可清空本机账号 |
| 分享包 | 生成的分享包不包含 `data/`、账号、密钥、成绩、课表、PU、学习通或门禁数据 |

## 九、分享与部署

| 功能 | 说明 |
|---|---|
| 分享包 | 运行 `scripts/build-share.ps1` 生成的 zip（不包含账号数据） |
| 一键安装 | `setup.cmd` 安装依赖、生成配置、设置登录自启动、启动面板 |
| MCP 配置 | 生成 `mcp-config.local.json` 和 `dsh-mcp.local.yml` |
| 多账号隔离 | 每个电脑各自保存本机账号，互不可见 |
| 文档 | `README.md`（详细）和本文件（功能表） |
