import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const README = path.join(ROOT, "README.md");
const INDEX = path.join(ROOT, "src", "index.js");
const PROFILES_DIR = path.join(ROOT, "profiles");

const TOOL_SUMMARIES = {
  session_status: "查看 profile、Cookie 名称/过期时间、可用 action、监控状态",
  set_cookie: "手动写入 Cookie（整段 Cookie 或单条 Set-Cookie）",
  browser_login: "打开浏览器手动登录并保存会话",
  list_courses: "查询可选课程，返回标准化课程列表与余量状态",
  check_course: "查询指定课程/教学班是否可选",
  grab_course: "选一次课，可选二次确认",
  drop_course: "退课（需要 profile 配置 `drop`）",
  start_monitor: "后台轮询：`poll` / `spam` / `hybrid`，自动重试直到成功",
  stop_monitor: "停止监控",
  monitor_status: "查看轮次、尝试次数、成功目标、日志",
  run_action: "执行任意自定义 action：课表、成绩、通行记录、请假等",
  read_page: "用当前会话 GET 页面，返回正文、表单、链接、表格；JSON 直接返回",
  refresh_session: "执行 `auth.refreshScript` 登录脚本并重载会话",
  get_profile: "查看当前 profile（Cookie/Authorization 脱敏）",
  reload_profile: "修改 profile 后热加载"
};

const PROFILE_LABELS = {
  "example.json": "Mock 演示",
  "hau.json": "教务系统",
  "hau-msign.json": "阳光晨跑 / 课外锻炼",
  "hau-pu.json": "PU 校园",
  "hau-xxt.json": "学习通",
  "hau-evo.json": "门禁通行 / 请假（大华 EVO）"
};

function decodeString(raw) {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw.replace(/\\"/g, '"').replace(/\\n/g, " ");
  }
}

function escapeTableCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

function firstSentence(text) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  const index = normalized.indexOf("。");
  return index >= 0 ? normalized.slice(0, index + 1) : normalized;
}

function extractTools(source) {
  const tools = [];
  const regex = /addTool\(\s*"([^"]+)"\s*,\s*"((?:\\.|[^"\\])*)"/gs;
  for (const match of source.matchAll(regex)) {
    tools.push({ name: match[1], description: decodeString(match[2]) });
  }
  return tools;
}

function renderTools(tools) {
  if (!tools.length) throw new Error("没有从 src/index.js 解析到 addTool 工具");
  const rows = tools.map((tool) => {
    const summary = TOOL_SUMMARIES[tool.name] || firstSentence(tool.description);
    return `| \`${tool.name}\` | ${escapeTableCell(summary)} |`;
  });
  return ["| 工具 | 作用 |", "|---|---|", ...rows].join("\n");
}

async function renderProfiles() {
  const entries = await fs.readdir(PROFILES_DIR, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort((a, b) => {
      const order = Object.keys(PROFILE_LABELS);
      const ai = order.indexOf(a);
      const bi = order.indexOf(b);
      if (ai !== -1 || bi !== -1) {
        if (ai === -1) return 1;
        if (bi === -1) return -1;
        return ai - bi;
      }
      return a.localeCompare(b);
    });

  const rows = [];
  for (const file of files) {
    const profile = JSON.parse(await fs.readFile(path.join(PROFILES_DIR, file), "utf8"));
    const actions = Object.keys(profile.actions || {});
    const actionText = actions.length
      ? actions.map((action) => `\`${action}\``).join("、")
      : "（无）";
    rows.push(
      `| \`${file}\` | ${escapeTableCell(PROFILE_LABELS[file] || profile.name || "")} | ${actionText} |`
    );
  }
  return ["| Profile | 用途 | actions |", "|---|---|---|", ...rows].join("\n");
}

function replaceBlock(text, name, body) {
  const begin = `<!-- BEGIN AUTO:${name} -->`;
  const end = `<!-- END AUTO:${name} -->`;
  const startIndex = text.indexOf(begin);
  const endIndex = text.indexOf(end);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    throw new Error(`README 缺少自动同步标记：${name}`);
  }
  return (
    text.slice(0, startIndex) +
    `${begin}\n${body}\n${end}` +
    text.slice(endIndex + end.length)
  );
}

const indexSource = await fs.readFile(INDEX, "utf8");
const readme = await fs.readFile(README, "utf8");
const tools = extractTools(indexSource);
let next = replaceBlock(readme, "TOOLS", renderTools(tools));
next = replaceBlock(next, "PROFILE_ACTIONS", await renderProfiles());

if (next === readme) {
  console.log("README 已是最新，无需修改");
} else {
  await fs.writeFile(README, next, "utf8");
  console.log(`README 已同步：${tools.length} 个 MCP 工具，${Object.keys(PROFILE_LABELS).length} 个已知 profile`);
}
