import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deepMerge } from "./util.js";

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_PROFILE_PATH = path.join(PROJECT_ROOT, "profiles", "example.json");

const DEFAULT_CONFIG = {
  defaults: {
    timeoutMs: 15000,
    intervalMs: 1500,
    concurrency: 3,
    jitterMs: 300,
    monitorStrategy: "poll"
  },
  auth: {
    detectHtmlLogin: true,
    sessionExpiredPatterns: [],
    browser: {
      headless: false
    }
  },
  availability: {
    openStatusValues: ["可选", "未选", "开放", "有余量", "1", "true"],
    closedStatusValues: ["已满", "不可选", "关闭", "无余量", "0", "false"],
    pollGrabWhenUnknown: true
  },
  alreadyPatterns: ["已选过", "已选该课", "重复选", "已经选过"]
};

export function resolveProjectPath(input) {
  if (!input) return input;
  return path.isAbsolute(input) ? input : path.resolve(PROJECT_ROOT, input);
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function validateSteps(actionName, action) {
  const steps = Array.isArray(action.steps) ? action.steps : [action];
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error(`actions.${actionName} 没有请求步骤`);
  }
  for (const [index, step] of steps.entries()) {
    if (!step || (!step.path && !step.url)) {
      throw new Error(`actions.${actionName} 的第 ${index + 1} 个步骤缺少 path`);
    }
    if (step.extract && typeof step.extract !== "object") {
      throw new Error(`actions.${actionName} 的 extract 必须是对象`);
    }
  }
}

export function validateProfile(profile) {
  if (!profile || typeof profile !== "object") throw new Error("profile 必须是 JSON 对象");
  if (!profile.baseUrl) throw new Error("profile 缺少 baseUrl");
  let base;
  try {
    base = new URL(profile.baseUrl);
  } catch {
    throw new Error(`profile.baseUrl 不是有效 URL：${profile.baseUrl}`);
  }
  if (!["http:", "https:"].includes(base.protocol)) {
    throw new Error("profile.baseUrl 只支持 http/https");
  }
  if (!profile.actions || typeof profile.actions !== "object") {
    throw new Error("profile 缺少 actions");
  }
  if (Object.keys(profile.actions).length === 0) {
    throw new Error("profile.actions 不能为空");
  }
  for (const [name, action] of Object.entries(profile.actions)) {
    validateSteps(name, action);
  }
}

export function applyDefaults(profile) {
  return deepMerge(DEFAULT_CONFIG, profile);
}

export async function loadProfile(profilePath) {
  const requested = profilePath || process.env.CLASS_GRABBER_PROFILE || DEFAULT_PROFILE_PATH;
  const absolutePath = resolveProjectPath(requested);
  let text;
  try {
    text = await fs.readFile(absolutePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(
        `找不到配置文件：${absolutePath}。请复制 profiles/example.json 为 profiles/my-school.json，并按 README 填入抓包结果。`
      );
    }
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch (error) {
    throw new Error(`配置文件 JSON 解析失败：${absolutePath}：${error.message}`);
  }
  validateProfile(parsed);
  const profile = applyDefaults(parsed);
  if (!profile.name) profile.name = path.basename(absolutePath, ".json");
  if (!profile.actions.list) {
    console.error("[class-grabber] 提示：profile 未配置 actions.list，list_courses 和 poll 监控不可用。");
  }
  if (!profile.actions.grab) {
    console.error("[class-grabber] 提示：profile 未配置 actions.grab，抢课/监控暂不可用。");
  }
  return { profile, path: absolutePath, dir: path.dirname(absolutePath) };
}

export function resolveSessionFile(profile) {
  const configured =
    process.env.CLASS_GRABBER_SESSION || profile.storage?.sessionFile || "data/session.json";
  return resolveProjectPath(configured);
}

export function redactProfile(profile) {
  const copy = structuredClone(profile);
  if (copy.auth?.cookie) copy.auth.cookie = "***";
  if (copy.auth?.headers) {
    for (const key of Object.keys(copy.auth.headers)) {
      if (/^(cookie|authorization)$/i.test(key)) copy.auth.headers[key] = "***";
    }
  }
  if (copy.headers) {
    for (const key of Object.keys(copy.headers)) {
      if (/^(cookie|authorization)$/i.test(key)) copy.headers[key] = "***";
    }
  }
  return copy;
}
