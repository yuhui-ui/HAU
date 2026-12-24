#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "data");
const TOKEN_FILE = path.join(DATA_DIR, "mcp-http-token");

const PROFILE_LABELS = {
  hau: "教务",
  "hau-msign": "阳光晨跑 / 课外锻炼",
  "hau-pu": "PU 校园",
  "hau-xxt": "学习通",
  "hau-evo": "门禁 / 请假"
};

function ensureToken() {
  const fromEnv = String(process.env.MCP_HTTP_TOKEN || "").trim();
  if (fromEnv) return { token: fromEnv, tokenFile: null };
  try {
    const existing = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (existing) return { token: existing, tokenFile: TOKEN_FILE };
  } catch {
    // 第一次启动时生成。
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(TOKEN_FILE, token, { encoding: "utf8", mode: 0o600 });
  return { token, tokenFile: TOKEN_FILE };
}

const { token, tokenFile } = ensureToken();
const host = String(process.env.MCP_HTTP_HOST || "127.0.0.1");
const basePort = Number(process.env.MOBILE_MCP_PORT || 8790);
const dashboardPort = String(process.env.DASHBOARD_PORT || 8788);
const requestedProfiles = String(
  process.env.MOBILE_PROFILES || Object.keys(PROFILE_LABELS).join(",")
)
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);

const children = [];
function start(name, args, extraEnv) {
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit"
  });
  child.on("exit", (code, signal) => {
    console.error(`[mobile] ${name} 已退出 code=${code} signal=${signal || ""}`);
  });
  children.push({ name, child });
}

start("dashboard", ["src/dashboard.js"], { DASHBOARD_PORT: dashboardPort });

const endpoints = [];
let port = basePort;
for (const name of requestedProfiles) {
  if (!PROFILE_LABELS[name]) {
    console.error(`[mobile] 跳过未知 profile：${name}`);
    continue;
  }
  const profilePath = path.join(ROOT, "profiles", `${name}.json`);
  if (!fs.existsSync(profilePath)) {
    console.error(`[mobile] 找不到 profile：${profilePath}`);
    continue;
  }
  const mcpPort = port;
  port += 1;
  start(`mcp:${name}`, ["src/index.js"], {
    CLASS_GRABBER_PROFILE: profilePath,
    MCP_TRANSPORT: "http",
    MCP_HTTP_HOST: host,
    MCP_HTTP_PORT: String(mcpPort),
    MCP_HTTP_TOKEN: token
  });
  endpoints.push({ name, label: PROFILE_LABELS[name], port: mcpPort });
}

await new Promise((resolve) => setTimeout(resolve, 800));

console.error("");
console.error("HAU 手机端已启动");
console.error(`数据面板：http://127.0.0.1:${dashboardPort}`);
if (host !== "127.0.0.1") {
  console.error(`MCP 监听地址：${host}（请只通过 Tailscale / HTTPS 隧道访问）`);
}
for (const endpoint of endpoints) {
  console.error(
    `MCP ${endpoint.label}：http://127.0.0.1:${endpoint.port}/mcp`
  );
}
if (tokenFile) console.error(`MCP Token 文件：${tokenFile}`);
else console.error("MCP Token：来自 MCP_HTTP_TOKEN 环境变量");
console.error(`MCP Token：${token}`);
console.error("按 Ctrl+C 停止全部服务。");

const shutdown = () => {
  for (const { child } of children) {
    try {
      child.kill();
    } catch {
      // 忽略重复停止。
    }
  }
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
