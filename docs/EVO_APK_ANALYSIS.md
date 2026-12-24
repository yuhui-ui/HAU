# 大华 EVO 门禁 APK 分析

本文记录学校门禁 App（`base.apk`）的静态分析结果，以及本项目接入的门禁接口。分析只基于 APK 文件和本地 mock，没有连接或改动真实门禁设备。

## 基本信息

| 项目 | 值 |
|---|---|
| 包名 | `com.dahuatech.educloud` |
| 版本 | `1.000.0000001.4`（versionCode `100001`） |
| minSdk / targetSdk | 26 / 33 |
| 入口 Activity | `com.dhb.launch.WebViewActivity` |
| 主要形态 | Android WebView 壳 + 本地 H5 资源 |
| H5 工程 | `Evo-web-cmpms`，版本 `2605221525` |
| 原生组件 | 大华 NetSDK、TBS、HMS Push、阿里/百度/OPPO 推送、相机/人脸/扫码组件 |

`assets/MCCS-H5-Config.json` 指向 `file:///android_asset/index.html`；页面通过 WebView 桥接调用原生能力。

## 登录方式

H5 登录页要求填写：

1. 服务器地址（IP 或域名）
2. 端口
3. 账号（人员编号、手机号或证件号）
4. 密码

服务器地址没有写死在 APK 里，登录页本身有 IP/端口输入框。H5 通过 `localStorage.ip`、`localStorage.port` 和 `https://` 拼接服务地址。

登录流程：

1. `GET /evo-apigw/evo-brm/version` 获取 `evo-brm` 版本。
2. `GET /evo-apigw/evo-brm/{brmVersion}/config/get-version` 获取各子系统版本映射。
3. `GET /evo-apigw/evo-oauth/{oauthVersion}/oauth/public-key` 获取 RSA 公钥。
4. 用公钥加密密码，`POST /evo-apigw/evo-erm/{ermVersion}/login`。
5. 保存 `access_token`，调用 `GET /evo-apigw/evo-erm/{ermVersion}/person/permission` 获取 `personId`。

登录请求体包含 `phone`、`loginId`、`password`、`public_key`、`grant_type=sms_password`、`client_id=app_client`、`client_secret=app_client`。请求头中的 `User-Client` 为 `6`（Android App）。

## 通行记录接口

H5 通行记录页（`attendancePassRecord`）根据子系统选择两套接口之一：

| 子系统 | 接口 |
|---|---|
| 人脸通行（fas） | `GET /evo-apigw/evo-edu-fas/{version}/recognition-record/inout/list?date=YYYY-MM-DD&personId=...` |
| 闸机通行（gas） | `GET /evo-apigw/evo-edu-gas/{version}/event-record/event/list?date=YYYY-MM-DD&personId=...` |

H5 页面通过 `personId` 和 `date` 查询，响应优先读取 `value`，没有时读取 `recognitionRecord`。常见字段：

- `eventTime` / `inoutTime`：通行时间
- `inoutType` / `eventType`：`1` 进入、`2` 离开
- `channelName`：通道/设备名称
- `temperature`：体温
- `overTemperature` / `temperatureStat`：体温异常状态

## 请假接口

H5 请假页使用 `evo-erm` 模块下的审批接口：

| 用途 | 接口 |
|---|---|
| 请假类型 | `GET /evo-apigw/evo-erm/{version}/approval/leave/type` |
| 请假列表 | `GET /evo-apigw/evo-erm/{version}/approval/leave/info` |
| 提交请假 | `POST /evo-apigw/evo-erm/{version}/approval/leave` |
| 请假详情 | `GET /evo-apigw/evo-erm/{version}/approval/leave/detail/{approvalId}` |
| 修改请假 | `PUT /evo-apigw/evo-erm/{version}/approval/leave/info` |
| 撤回请假 | `POST /evo-apigw/evo-erm/{version}/approval/change/recall` |
| 审批/驳回 | `PUT /evo-apigw/evo-erm/{version}/approval/{approvalId}` |
| 上传照片 | `POST /evo-apigw/evo-erm/{version}/approval/photo/upload`（multipart，字段名 `file`） |

请假列表查询参数：`personId`、`personType`、`orgCode`、`queryFlag`（1 我的请假、2 已处理）、`pageNum`、`pageSize`，响应包含 `list` 和 `pages`。

提交请假字段：`personId`、`proposerId`、`leaveType`、`startTime`、`endTime`、`reason`、`approvalPhoto`、`personType`、`approvalStat=0`。时间格式为 `YYYY-MM-DD HH:mm:ss`。修改时加 `id=approvalId`、`approvalStat=5`。撤回时使用 `approvalStat=4`、`type=1`、`id=approvalId`、`personType=...`。审批/驳回使用 `approvalStat=1/2`、`type=1`、`id=approvalId`。照片上传返回带 `ossUrl` 的数组，可将多个 URL 用 `|` 拼接到 `approvalPhoto`。

## 原生 SDK 发现

APK 的 `lib/` 中带有大华 `libnetsdk` 等原生库，并在 native 层出现了 `CReqAccessControlOpenDoor`、`CReqAccessControlCloseDoor`、`CReqAccessControlGetDoorStatus` 等访问控制方法。这些属于设备级 NetSDK 能力，不是 H5 登录页使用的 EVO HTTP 接口。

本次接入实现了 EVO HTTP 的登录、通行记录和请假流程（申请、详情、修改、撤回、审批/驳回、照片上传），不执行远程开门，也不直接连接门禁设备。如果后续需要远程开门，需要额外确认设备/平台权限、接口和审计要求。

## 当前实现

- `src/evo.js`：版本发现、RSA 登录、人员信息、通行记录、请假类型/列表/详情/提交/修改/撤回/审批、照片上传、token 失效重登
- `profiles/hau-evo.json`：MCP profile，提供 `person`、`inout_list_fas`、`inout_list_gas`、`leave_types`、`leave_list`、`leave_detail`、`leave_apply`、`leave_update`、`leave_cancel`、`leave_approve`
- `scripts/hau-evo-login.mjs`：刷新登录脚本
- `public/dashboard.html`：门禁账号登录、通行记录和请假面板（详情、修改、撤回、审批/驳回、照片上传）
- 支持 `http://` / `https://`，以及自签 HTTPS 证书的「忽略证书错误」选项
- 登录失败详情写入 `data/evo-login-errors.log`（不记录密码）
- `test/evo.mjs`：本地 mock 测试

登录态保存到加密的 `data/hau-evo-session.json`，凭据保存到加密的 `data/hau-evo-credentials.json`。服务器地址、账号和密码需要用户首次在面板输入。

## 待确认

- 学校真实 EVO 服务器地址和端口
- 真实登录响应结构（不同版本可能多包一层 `data` 或使用不同的字段名）
- 学校实际使用 `fas` 还是 `gas` 通行记录接口
- 如果服务器使用自签 HTTPS 证书，登录时勾选「忽略 HTTPS 证书错误」即可；面板支持 HTTP 和 HTTPS
