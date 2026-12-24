#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { startHttpMcp } from "./http-mcp.js";
import { findMatchingItem, getAvailability, publicItem, verifyEnrollment } from "./actions.js";
import { browserLogin } from "./browser.js";
import {
  loadProfile,
  PROJECT_ROOT,
  redactProfile,
  resolveProjectPath,
  resolveSessionFile
} from "./config.js";
import { CourseClient } from "./http.js";
import { MonitorManager } from "./monitor.js";
import { parsePage } from "./page.js";
import { sleep, truncate } from "./util.js";

const SERVER_INFO = {
  name: "class-grabber-mcp",
  version: "0.2.0"
};

const SERVER_INSTRUCTIONS =
  "这是淮安大学校园信息 MCP。先调用 session_status 查看当前 profile 和可用 action；查询类操作调用 run_action，action 名称见工具描述和 session_status。教务 profile 的 action 有 schedule/grades/selected/exams/innovation_credits/selection_rounds；阳光晨跑 profile 的 action 有 today/history/requirement/summary/grade/warning/punish/kw_today/kw_history/kw_requirement/kw_summary；PU校园 profile 的 action 有 score_summary/score_years/score_categories/apply_categories/my_activities_pending/my_activities_approved/my_activities_rejected/my_initiated_activities；学习通 profile 的 action 有 home/courses/courses_list/my_courses；门禁 profile 的 action 有 person/inout_list_fas/inout_list_gas/leave_types/leave_list/leave_detail/leave_apply/leave_update/leave_cancel/leave_approve（inout 需要 date=YYYY-MM-DD；leave_list 可用 queryFlag=1/2；leave_detail/leave_update/leave_cancel/leave_approve 需要 approvalId；leave_apply/leave_update 需要 leaveType/startTime/endTime/reason；leave_approve 需要 decision=1/2）。Cookie 或 token 过期时调用 refresh_session，不要向用户索要密码；学习通需要扫码时在数据面板的「学习通账号」区重新扫码，门禁需要学校 EVO 服务器地址和账号密码，在数据面板的「门禁账号」区登录。";

const toolDefinitions = [];

const execFileAsync = promisify(execFile);

let state;

async function buildState(profilePath) {
  const loaded = await loadProfile(profilePath);
  const sessionFile = resolveSessionFile(loaded.profile);
  const client = new CourseClient(loaded.profile, { sessionFile });
  await client.init();
  return {
    profile: loaded.profile,
    profilePath: loaded.path,
    profileDir: loaded.dir,
    sessionFile,
    client
  };
}

const monitor = new MonitorManager({
  getClient: () => state.client,
  getProfile: () => state.profile,
  logFile: process.env.CLASS_GRABBER_MONITOR_LOG
    ? resolveProjectPath(process.env.CLASS_GRABBER_MONITOR_LOG)
    : undefined
});

function format(value) {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function ok(value) {
  return { content: [{ type: "text", text: format(value) }] };
}

function fail(error) {
  return {
    content: [{ type: "text", text: `错误：${error.message || String(error)}` }],
    isError: true
  };
}

function addTool(name, description, schema, handler) {
  toolDefinitions.push({ name, description, schema, handler });
}

function createMcpServer() {
  const server = new McpServer(SERVER_INFO, { instructions: SERVER_INSTRUCTIONS });
  for (const definition of toolDefinitions) {
    server.tool(definition.name, definition.description, definition.schema, async (args) => {
      try {
        return ok(await definition.handler(args || {}));
      } catch (error) {
        console.error(
          `[class-grabber] ${definition.name} 失败：${error.stack || error.message}`
        );
        return fail(error);
      }
    });
  }
  return server;
}

const extraSchema = z
  .record(z.string(), z.any())
  .optional()
  .describe("额外模板变量，会与 courseId/sectionId 一起传给动作，例如 { xn: '2025-2026', xqm: '3' }");

addTool(
  "session_status",
  "查看当前 profile、会话 Cookie 的名称和过期时间、可用的 action 以及监控状态。不会返回 Cookie 明文。",
  {},
  async () => {
    await state.client.syncSession();
    const cookies = state.client.jar.toJSON();
    const now = Date.now();
    return {
      profile: state.profile.name,
      profilePath: state.profilePath,
      baseUrl: state.profile.baseUrl,
      sessionFile: state.sessionFile,
      hasCookies: cookies.length > 0,
      cookieCount: cookies.length,
      cookies: cookies.map((cookie) => ({
        name: cookie.name,
        domain: cookie.domain,
        path: cookie.path,
        expiresAt: cookie.expires ? new Date(cookie.expires).toISOString() : null,
        expired: cookie.expires !== null && cookie.expires <= now,
        secure: cookie.secure
      })),
      auth: {
        hasConfiguredCookie: Boolean(state.profile.auth?.cookie),
        loginUrl: state.profile.auth?.loginUrl || state.profile.baseUrl,
        loginUrlPattern: state.profile.auth?.loginUrlPattern || null,
        browserLoginConfigured: Boolean(state.profile.auth?.browser),
        refreshScriptConfigured: Boolean(state.profile.auth?.refreshScript)
      },
      actions: Object.keys(state.profile.actions || {}),
      monitorRunning: monitor.snapshot().running
    };
  }
);

addTool(
  "set_cookie",
  "手动设置会话 Cookie。可粘贴浏览器请求头里的整段 Cookie，或单条 Set-Cookie。设置后立即写入会话文件。",
  {
    cookie: z.string().describe("例如 JSESSIONID=xxx; route=yyy，或带 Path/Domain 的单条 Set-Cookie"),
    persist: z.boolean().optional().describe("是否写入 data/session.json，默认 true")
  },
  async ({ cookie, persist }) => {
    const added = state.client.setCookieString(cookie);
    if (persist !== false) await state.client.saveSession();
    return {
      added,
      persisted: persist !== false,
      cookieNames: state.client.jar.toJSON().map((item) => item.name),
      note: added === 0 ? "没有解析出任何 Cookie，请检查格式。" : "Cookie 已写入内存会话。"
    };
  }
);

addTool(
  "browser_login",
  "打开可交互的 Chromium 浏览器完成登录（验证码/扫码/统一认证都可以手动处理），登录成功后自动保存 Cookie 和浏览器状态。首次使用需安装 playwright。",
  {
    timeoutMs: z.number().int().min(5000).max(600000).optional().describe("等待登录完成的毫秒数，默认 300000"),
    headless: z.boolean().optional().describe("是否无头模式，默认 false（手动登录请保持 false）"),
    autoFill: z.boolean().optional().describe("是否用 CLASS_GRABBER_USERNAME / CLASS_GRABBER_PASSWORD 自动填充")
  },
  async (args) => {
    return browserLogin(state.profile, state.client, state.sessionFile, args);
  }
);

addTool(
  "list_courses",
  "调用 profile 的 list 动作查询可选课程，返回标准化后的课程列表和余量/可选状态。",
  {
    keyword: z.string().optional().describe("课程名、教师或课程代码关键字，透传给 {{keyword}}"),
    extra: extraSchema,
    limit: z.number().int().min(1).max(500).optional().describe("最多返回多少条，默认 100"),
    includeRaw: z.boolean().optional().describe("是否附带每条课程的原始字段，默认 false")
  },
  async ({ keyword = "", extra = {}, limit = 100, includeRaw = false }) => {
    const result = await state.client.runAction("list", { keyword, ...extra });
    const items = (result.items || []).map((item) => ({
      ...publicItem(item, { includeRaw }),
      available: getAvailability(item, state.profile)
    }));
    return {
      action: "list",
      success: result.success,
      successDetermined: result.successDetermined,
      message: result.message,
      count: items.length,
      returned: Math.min(items.length, limit),
      truncated: items.length > limit,
      items: items.slice(0, limit)
    };
  }
);

addTool(
  "run_action",
  "执行 profile 中任意自定义 action。教务 profile 常用：schedule（课表）、grades（成绩）、selected（已选课程）、selection_rounds（选课批次）、exams（考试安排）、innovation_credits（创新学分）；阳光晨跑 profile 常用：today、history、summary、warning、grade、punish、kw_today、kw_history、kw_requirement、kw_summary；PU校园 profile 常用：score_summary（各类型分数）、score_categories、apply_categories、my_activities_pending、my_activities_approved、my_activities_rejected、my_initiated_activities（活动监测）；学习通 profile 常用：home、courses、courses_list（结构化课程列表）、my_courses；门禁 profile 常用：person（人员信息）、inout_list_fas / inout_list_gas（通行记录，需要 date=YYYY-MM-DD）、leave_types（请假类型）、leave_list（请假记录，可传 queryFlag=1/2）、leave_detail（请假详情，需要 approvalId）、leave_apply（提交请假，需要 leaveType、startTime、endTime、reason）、leave_update（修改请假，需要 approvalId 和申请字段）、leave_cancel（撤回待审批请假，需要 approvalId）、leave_approve（审批/驳回，需要 approvalId、decision=1/2）。vars 会作为 {{变量}} 传给请求，返回标准化的 items。可以先调用 session_status 查看当前 profile 有哪些 action。",
  {
    action: z.string().describe("profile.actions 里的动作名"),
    vars: z.record(z.string(), z.any()).optional().describe("模板变量，例如 { xn: '2025-2026', xqm: '3' }"),
    limit: z.number().int().min(1).max(500).optional().describe("最多返回多少条，默认 100"),
    includeRaw: z.boolean().optional().describe("是否附带原始字段，默认 false")
  },
  async ({ action, vars = {}, limit = 100, includeRaw = false }) => {
    const result = await state.client.runAction(action, vars);
    const items = (result.items || []).map((item) => ({
      ...publicItem(item, { includeRaw }),
      available: getAvailability(item, state.profile)
    }));
    return {
      action,
      success: result.success,
      successDetermined: result.successDetermined,
      message: result.message,
      count: items.length,
      returned: Math.min(items.length, limit),
      truncated: items.length > limit,
      items: items.slice(0, limit)
    };
  }
);

addTool(
  "read_page",
  "用当前登录会话 GET 一个学校页面（支持相对路径），返回标题、正文、表单、链接和表格；接口返回 JSON 时直接返回 JSON。用于查看课表/成绩/通知，也用于摸清学校网站的真实接口。",
  {
    url: z.string().describe("完整 URL，或以 profile.baseUrl 为基准的相对路径"),
    maxChars: z.number().int().min(500).max(50000).optional().describe("正文/JSON 预览最大字符数，默认 6000")
  },
  async ({ url, maxChars = 6000 }) => {
    const result = await state.client.request(
      {
        method: "GET",
        path: url,
        headers: {
          accept: "text/html,application/xhtml+xml,application/json,text/plain,*/*"
        }
      },
      {},
      { allowAuthFailure: true }
    );
    const text = result.text || "";
    const contentType = result.headers.get("content-type") || "";
    const isJson = result.data !== undefined;
    const output = {
      status: result.status,
      url: result.url,
      contentType
    };

    if (isJson) {
      const jsonText = JSON.stringify(result.data);
      if (jsonText.length <= maxChars * 4) {
        output.json = result.data;
      } else {
        output.jsonPreview = truncate(jsonText, maxChars);
      }
      return output;
    }

    const parsed = parsePage(text, result.url);
    output.title = parsed.title;
    output.text = truncate(parsed.text, maxChars);
    output.forms = parsed.forms.slice(0, 20);
    output.links = parsed.links.slice(0, 60);
    output.tables = parsed.tables.slice(0, 10);
    return output;
  }
);

addTool(
  "check_course",
  "查询指定课程/教学班的当前状态。优先使用 profile 的 check 动作；没有 check 时调用 list 后按课程号/教学班号过滤。",
  {
    courseId: z.string().describe("课程号，例如 1001"),
    sectionId: z.string().optional().describe("教学班号/课序号，例如 01"),
    keyword: z.string().optional().describe("查询关键字，默认空"),
    extra: extraSchema
  },
  async ({ courseId, sectionId = "", keyword = "", extra = {} }) => {
    const actionName = state.profile.actions?.check ? "check" : "list";
    const vars = { courseId, sectionId, keyword, ...extra };
    const result = await state.client.runAction(actionName, vars);
    const matches = (result.items || []).filter((item) => {
      if (String(item.id ?? "").trim() !== String(courseId).trim()) return false;
      if (String(sectionId).trim() === "") return true;
      return String(item.section ?? "").trim() === String(sectionId).trim();
    });
    const publicMatches = matches.map((item) => ({
      ...publicItem(item),
      available: getAvailability(item, state.profile)
    }));
    return {
      action: actionName,
      success: result.success,
      successDetermined: result.successDetermined,
      message: result.message,
      courseId,
      sectionId,
      found: matches.length > 0,
      available: matches.length === 0
        ? null
        : publicMatches.some((item) => item.available === true)
          ? true
          : publicMatches.some((item) => item.available === false)
            ? false
            : null,
      matches: publicMatches
    };
  }
);

addTool(
  "grab_course",
  "执行一次选课。profile 配置了 list_enrolled 时会在选课后二次确认；不会自动重试，自动重试请用 start_monitor。",
  {
    courseId: z.string().describe("课程号"),
    sectionId: z.string().optional().describe("教学班号/课序号"),
    verify: z.boolean().optional().describe("是否用 list_enrolled 二次确认，默认 true"),
    extra: extraSchema
  },
  async ({ courseId, sectionId = "", verify, extra = {} }) => {
    const target = { courseId, sectionId };
    const result = await state.client.runAction("grab", { ...target, ...extra });
    let verified = null;
    if (result.success && verify !== false) {
      verified = await verifyEnrollment(state.client, state.profile, target);
    }
    const confirmed = verified === false ? false : result.success;
    return {
      success: confirmed,
      grabAccepted: result.success,
      verified,
      alreadyEnrolled: result.alreadyEnrolled,
      successDetermined: result.successDetermined,
      message: result.message,
      httpStatus: result.status,
      responsePreview: truncate(result.rawText, 3000),
      note:
        verified === null
          ? "profile 未配置 actions.list_enrolled，未做二次确认。"
          : undefined
    };
  }
);

addTool(
  "drop_course",
  "执行退课动作。仅在 profile 配置了 actions.drop 时可用；有 list_enrolled 时会简单确认课程已不在已选列表。",
  {
    courseId: z.string(),
    sectionId: z.string().optional(),
    extra: extraSchema
  },
  async ({ courseId, sectionId = "", extra = {} }) => {
    if (!state.profile.actions?.drop) {
      throw new Error("profile 未配置 actions.drop，无法退课。");
    }
    const target = { courseId, sectionId };
    const result = await state.client.runAction("drop", { ...target, ...extra });
    let verified = null;
    if (result.success && state.profile.actions.list_enrolled) {
      await sleep(600);
      const enrolled = await state.client.runAction("list_enrolled", target);
      verified = !findMatchingItem(enrolled.items || [], target);
    }
    return {
      success: verified === false ? false : result.success,
      dropAccepted: result.success,
      verified,
      message: result.message,
      httpStatus: result.status,
      responsePreview: truncate(result.rawText, 2000)
    };
  }
);

const targetSchema = z.union([
  z.string().describe("简写：courseId 或 courseId:sectionId"),
  z.object({
    courseId: z.string(),
    sectionId: z.string().optional(),
    name: z.string().optional(),
    extra: z.record(z.string(), z.any()).optional()
  })
]);

addTool(
  "start_monitor",
  "启动后台抢课监控。poll：先查列表，有余量/未知状态才选；spam：每轮直接发选课请求；hybrid：有列表时筛选，查不到时也尝试。抢到后会二次确认（如果配置了 list_enrolled）。",
  {
    targets: z.array(targetSchema).min(1).describe("目标课程列表"),
    strategy: z.enum(["poll", "spam", "hybrid"]).optional().describe("默认使用 profile.defaults.monitorStrategy，通常为 poll"),
    intervalMs: z.number().int().min(200).max(600000).optional().describe("每轮间隔毫秒，默认 profile.defaults.intervalMs"),
    concurrency: z.number().int().min(1).max(20).optional().describe("并发目标数，默认 3"),
    jitterMs: z.number().int().min(0).max(10000).optional().describe("随机抖动上限毫秒"),
    maxRounds: z.number().int().min(0).max(1000000).optional().describe("0 表示不限轮数"),
    stopOnSuccess: z.boolean().optional().describe("所有目标都成功后停止，默认 true"),
    verify: z.boolean().optional().describe("选课后是否查已选列表确认，默认 true"),
    dryRun: z.boolean().optional().describe("只检查不抢，默认 false"),
    keyword: z.string().optional().describe("传给 list 的查询关键字")
  },
  async (args) => {
    const started = monitor.start(args);
    return { started: true, monitor: started };
  }
);

addTool(
  "stop_monitor",
  "停止当前后台监控任务，等待正在进行的请求结束（最多 4 秒）。",
  {},
  async () => {
    const stopped = await monitor.stop();
    return { stopped: true, monitor: stopped };
  }
);

addTool(
  "monitor_status",
  "查看监控状态、轮次、尝试次数、各目标结果和最近日志。",
  {
    logLimit: z.number().int().min(0).max(300).optional().describe("返回最近多少条日志，默认 80")
  },
  async ({ logLimit = 80 }) => {
    const snapshot = monitor.snapshot();
    return {
      ...snapshot,
      logs: (snapshot.logs || []).slice(-logLimit)
    };
  }
);

addTool(
  "get_profile",
  "查看当前使用的 profile 结构（Cookie/Authorization 已脱敏），便于让模型帮助调整学校接口配置。",
  {},
  async () => {
    return {
      profilePath: state.profilePath,
      profile: redactProfile(state.profile)
    };
  }
);

addTool(
  "refresh_session",
  "运行 profile.auth.refreshScript 指定的登录脚本并重新加载会话。适合 CAS 统一认证等需要脚本处理 RSA 加密、票据回调的学校。",
  {},
  async () => {
    const script = state.profile.auth?.refreshScript;
    if (!script) {
      throw new Error("profile.auth.refreshScript 未配置，无法自动刷新登录。");
    }
    if (monitor.snapshot().running) await monitor.stop();
    const scriptPath = resolveProjectPath(script);
    try {
      await execFileAsync(process.execPath, [scriptPath], {
        cwd: PROJECT_ROOT,
        env: { ...process.env },
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true
      });
    } catch (error) {
      const detail = String(error.stderr || error.stdout || error.message || "")
        .replace(/([?&](?:ticket|ticket1)=)[^&\s]+/gi, "$1***")
        .replace(/ST-[A-Za-z0-9-]+/g, "ST-***");
      throw new Error(`登录脚本执行失败：${truncate(detail, 1200)}`);
    }
    state = await buildState(state.profilePath);
    return {
      refreshed: true,
      profile: state.profile.name,
      cookieCount: state.client.jar.size,
      sessionFile: state.sessionFile,
      monitorRunning: monitor.snapshot().running,
      output: "登录脚本执行完成，会话已重载。"
    };
  }
);

addTool(
  "reload_profile",
  "重新读取 profile 文件并重建会话客户端。会在必要时停止正在运行的监控。",
  {
    path: z.string().optional().describe("新的 profile 路径；省略时重新读取当前 CLASS_GRABBER_PROFILE 或默认 profile")
  },
  async ({ path: profilePath }) => {
    const current = monitor.snapshot();
    if (current.running) await monitor.stop();
    state = await buildState(profilePath || process.env.CLASS_GRABBER_PROFILE);
    return {
      reloaded: true,
      profile: state.profile.name,
      profilePath: state.profilePath,
      baseUrl: state.profile.baseUrl,
      actions: Object.keys(state.profile.actions || {}),
      cookieCount: state.client.jar.size,
      monitorRunning: monitor.snapshot().running
    };
  }
);

async function main() {
  state = await buildState(process.env.CLASS_GRABBER_PROFILE);
  const shutdown = async () => {
    try {
      await monitor.stop();
    } catch {
      // 忽略退出时的监控错误。
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  if (String(process.env.MCP_TRANSPORT || "").toLowerCase() === "http") {
    await startHttpMcp(createMcpServer, { profileName: state.profile.name });
    console.error(
      `[class-grabber-mcp] 已启动 HTTP MCP profile=${state.profile.name} baseUrl=${state.profile.baseUrl} actions=${Object.keys(state.profile.actions || {}).join(",")}`
    );
    return;
  }

  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `[class-grabber-mcp] 已启动 profile=${state.profile.name} baseUrl=${state.profile.baseUrl} actions=${Object.keys(state.profile.actions || {}).join(",")}`
  );
}

main().catch((error) => {
  console.error(`[class-grabber-mcp] 启动失败：${error.stack || error.message}`);
  process.exit(1);
});
