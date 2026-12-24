import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { loadProfile, resolveSessionFile } from "../src/config.js";
import { CourseClient } from "../src/http.js";
import { readSecretJson, writeSecretJson } from "../src/secrets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "data");
const ACCOUNTS_DIR = path.join(DATA_DIR, "accounts");
const CREDENTIALS_FILE = path.join(DATA_DIR, "credentials.json");
const ACTIVE_FILE = path.join(DATA_DIR, "active-account.json");
const BACKUP_DIR = path.join(DATA_DIR, ".switch-backup");
const SESSION_FILES = ["hau-jwc-session.json", "hau-msign-session.json"];
const LOGIN_SCRIPTS = ["scripts/hau-cas-login.mjs", "scripts/hau-msign-login.mjs"];
const NONINTERACTIVE = process.env.SWITCH_NONINTERACTIVE === "1";
const SKIP_DASHBOARD_RELOAD = process.env.SWITCH_NO_RELOAD === "1";
const FAST_SWITCH = process.env.SWITCH_FAST !== "0";

function accountDir(username) {
  return path.join(ACCOUNTS_DIR, username);
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function copyIfExists(source, target) {
  try {
    await fs.copyFile(source, target);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function readJson(filePath) {
  try {
    return await readSecretJson(filePath);
  } catch {
    return null;
  }
}

async function currentCredentials() {
  return readJson(CREDENTIALS_FILE);
}

async function readJwcUser() {
  const session = await readJson(path.join(DATA_DIR, "hau-jwc-session.json"));
  return session?.user?.studentId ? session.user : null;
}

async function validateProfileSession(profileFile, pathToCheck, check) {
  try {
    const loaded = await loadProfile(path.join(ROOT, profileFile));
    const client = new CourseClient(loaded.profile, {
      sessionFile: resolveSessionFile(loaded.profile)
    });
    await client.init();
    const result = await client.request({
      method: "GET",
      path: pathToCheck,
      headers: { accept: "text/html" }
    });
    return result.status === 200 && check(result.text || "");
  } catch {
    return false;
  }
}

async function validateSavedSessions() {
  const results = await Promise.all([
    validateProfileSession(
      "profiles/hau.json",
      "/jsxsd/framework/xsMain.jsp",
      (text) => /教学一体化服务平台/.test(text)
    ),
    validateProfileSession(
      "profiles/hau-msign.json",
      "/exercise/main",
      (text) => /阳光晨跑/.test(text)
    )
  ]);
  return results.every(Boolean);
}

async function listSavedAccounts() {
  try {
    const entries = await fs.readdir(ACCOUNTS_DIR, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

async function saveActiveToAccount(username) {
  const dir = accountDir(username);
  await fs.mkdir(dir, { recursive: true });
  await copyIfExists(CREDENTIALS_FILE, path.join(dir, "credentials.json"));
  for (const session of SESSION_FILES) {
    await copyIfExists(path.join(DATA_DIR, session), path.join(dir, session));
  }
}

async function snapshotActive() {
  await fs.rm(BACKUP_DIR, { recursive: true, force: true });
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  await copyIfExists(CREDENTIALS_FILE, path.join(BACKUP_DIR, "credentials.json"));
  for (const session of SESSION_FILES) {
    await copyIfExists(path.join(DATA_DIR, session), path.join(BACKUP_DIR, session));
  }
}

async function restoreSnapshot() {
  for (const file of ["credentials.json", ...SESSION_FILES]) {
    const source = path.join(BACKUP_DIR, file);
    const target = path.join(DATA_DIR, file);
    if (await exists(source)) await fs.copyFile(source, target);
    else await fs.rm(target, { force: true });
  }
}

async function restoreSavedAccount(username) {
  const dir = accountDir(username);
  const credentials = await readJson(path.join(dir, "credentials.json"));
  if (!credentials?.username || !credentials?.password) {
    throw new Error(`没有找到已保存账号 ${username} 的凭据`);
  }
  await writeSecretJson(CREDENTIALS_FILE, {
    username: credentials.username,
    password: credentials.password
  });
  for (const session of SESSION_FILES) {
    const source = path.join(dir, session);
    const target = path.join(DATA_DIR, session);
    if (await exists(source)) await fs.copyFile(source, target);
    else await fs.rm(target, { force: true });
  }
  return credentials;
}

async function writeNewCredentials(username, password) {
  await writeSecretJson(CREDENTIALS_FILE, { username, password });
  for (const session of SESSION_FILES) {
    await fs.rm(path.join(DATA_DIR, session), { force: true });
  }
}

function runScript(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, script)], {
      cwd: ROOT,
      stdio: "inherit",
      windowsHide: true
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} 退出码 ${code ?? signal}`));
    });
  });
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question(question, (answer) => {
        rl.close();
        resolve(answer);
      });
      return;
    }

    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");

    let value = "";
    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener("data", onData);
    };
    const onData = (char) => {
      if (char === "\u0003") {
        cleanup();
        process.stdout.write("\n");
        reject(new Error("已取消"));
        return;
      }
      if (char === "\r" || char === "\n") {
        cleanup();
        process.stdout.write("\n");
        resolve(value);
        return;
      }
      if (char === "\u007f" || char === "\b") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          process.stdout.write("\b \b");
        }
        return;
      }
      if (char >= " ") {
        value += char;
        process.stdout.write("*");
      }
    };
    process.stdin.on("data", onData);
  });
}

async function readIdentity() {
  try {
    const loaded = await loadProfile(path.join(ROOT, "profiles", "hau-msign.json"));
    const sessionFile = resolveSessionFile(loaded.profile);
    const client = new CourseClient(loaded.profile, { sessionFile });
    await client.init();
    const result = await client.runAction("warning", {});
    const text = result.items?.[0]?.text || "";
    const match = text.match(/学号\s*(\d+)\s*姓名\s*(\S+)\s*班级\s*(\S+)/);
    return match ? { studentId: match[1], name: match[2], className: match[3] } : null;
  } catch {
    return null;
  }
}

async function reloadDashboard() {
  if (SKIP_DASHBOARD_RELOAD) return;
  const port = Number(process.env.DASHBOARD_PORT) || 8788;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/reload`, {
      method: "POST",
      signal: AbortSignal.timeout(2500)
    });
    if (response.ok) console.log("数据面板已请求刷新。");
  } catch {
    // 面板没在运行，忽略。
  }
}

async function main() {
  const active = await currentCredentials();
  const saved = await listSavedAccounts();
  const useIndex = process.argv.indexOf("--use");
  const requested =
    (useIndex >= 0 ? process.argv[useIndex + 1] : undefined) ||
    process.env.SWITCH_USE ||
    undefined;

  console.log(`当前账号：${active?.username || "（未知）"}`);
  console.log(`已保存账号：${saved.length ? saved.join("、") : "（无）"}`);

  let username = requested || process.env.SWITCH_USER;
  if (requested && !saved.includes(requested)) {
    throw new Error(`没有已保存账号 ${requested}，请先输入密码登录一次`);
  }
  if (!username) {
    if (NONINTERACTIVE) throw new Error("缺少目标学号");
    username = await ask("要切换到的学号（输入已保存的学号可直接切换）：");
  }
  if (!username) throw new Error("没有输入学号");
  if (!/^[A-Za-z0-9_-]+$/.test(username)) {
    throw new Error("学号只能包含字母、数字、下划线和短横线");
  }

  const savedCredentials = await readJson(path.join(accountDir(username), "credentials.json"));
  let password = process.env.SWITCH_PASSWORD || "";
  if (!password && savedCredentials?.username === username && savedCredentials?.password) {
    password = savedCredentials.password;
    console.log(`使用已保存账号 ${username} 的凭据。`);
  }
  if (!password) {
    if (NONINTERACTIVE) throw new Error("缺少 CAS 密码");
    password = await askHidden(`输入 ${username} 的 CAS 密码（输入时不显示）：`);
    if (!password) throw new Error("没有输入密码");
  }

  const savedMeta = await readJson(path.join(accountDir(username), "meta.json"));

  await snapshotActive();
  try {
    if (active?.username) await saveActiveToAccount(active.username);
    const sameAsSaved =
      savedCredentials?.username === username && savedCredentials?.password === password;
    let identity = null;
    if (FAST_SWITCH && sameAsSaved) {
      await restoreSavedAccount(username);
      if (savedMeta?.studentId === username && (await validateSavedSessions())) {
        identity = savedMeta;
        console.log("\n已保存的登录会话仍然有效，跳过重新登录。");
      }
    } else {
      await writeNewCredentials(username, password);
    }

    if (!identity) {
      console.log("\n正在登录教务系统…");
      await runScript(LOGIN_SCRIPTS[0]);
      console.log("\n正在登录阳光晨跑…");
      await runScript(LOGIN_SCRIPTS[1]);

      const jwcUser = await readJwcUser();
      if (jwcUser?.studentId && jwcUser.studentId !== username) {
        throw new Error("登录后学号不匹配");
      }
      identity =
        savedMeta?.studentId === username ? savedMeta : await readIdentity();
      if (!identity || identity.studentId !== username) {
        throw new Error("登录后身份校验失败，未确认切换到目标账号");
      }
    }

    await saveActiveToAccount(username);
    await writeSecretJson(path.join(accountDir(username), "meta.json"), identity);
    await writeSecretJson(ACTIVE_FILE, {
      username,
      ...identity,
      switchedAt: new Date().toISOString()
    });
    await reloadDashboard();
    await fs.rm(BACKUP_DIR, { recursive: true, force: true });
    console.log(`\n切换成功：${identity.name}（${identity.studentId}，${identity.className}）`);
    console.log("数据面板会自动读取新会话；MCP 下次查询也会自动使用新账号。");
  } catch (error) {
    console.error("\n切换失败，正在恢复原账号…");
    await restoreSnapshot();
    await reloadDashboard();
    console.error(error.message);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exitCode = 1;
});
