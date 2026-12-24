import fs from "node:fs/promises";
import path from "node:path";
import { CookieJar } from "../src/http.js";
import { readSecretJson, writeSecretJson } from "../src/secrets.js";

const DATA_DIR = path.resolve("data");
const CREDENTIALS_FILE = path.join(DATA_DIR, "pu-credentials.json");
const SESSION_FILE = path.join(DATA_DIR, "hau-pu-session.json");
const API_BASE = process.env.PU_API_BASE || "https://apis.pocketuni.net";
const SCHOOL_ID = Number(process.env.PU_SCHOOL_ID || 222766448640000);

async function loadCredentials() {
  if (process.env.PU_USER && process.env.PU_PASSWORD) {
    return {
      username: process.env.PU_USER,
      password: process.env.PU_PASSWORD,
      fromEnv: true
    };
  }
  const saved = await readSecretJson(CREDENTIALS_FILE);
  if (!saved?.username || !saved?.password) {
    throw new Error("没有保存 PU 账号，请先在面板输入 PU 账号和密码");
  }
  return { ...saved, fromEnv: false };
}

async function api(url, options = {}) {
  const response = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      accept: "application/json, text/plain, */*",
      origin: "https://class.pocketuni.net",
      referer: "https://class.pocketuni.net/",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(30000)
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`PU 接口返回非 JSON（HTTP ${response.status}）`);
  }
  if (!response.ok) {
    throw new Error(data.message || data.msg || `PU HTTP ${response.status}`);
  }
  return { data, response };
}

async function main() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const credentials = await loadCredentials();

  const jar = new CookieJar();
  const addCookies = (response) => {
    for (const header of response.headers.getSetCookie?.() || []) {
      try {
        jar.setFromHeaderString(header, API_BASE);
      } catch {
        // 忽略无法解析的 Set-Cookie。
      }
    }
  };

  const loginResult = await api("/uc/user/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      userName: credentials.username,
      password: credentials.password,
      sid: SCHOOL_ID,
      device: "pc"
    })
  });
  addCookies(loginResult.response);
  const login = loginResult.data;
  if (Number(login.code) !== 0) {
    throw new Error(login.message || login.msg || "PU 登录失败，账号或密码错误");
  }
  if (login.data?.mobileLogin?.needCheck) {
    throw new Error(
      "该 PU 账号需要先完成手机号验证或账号合并，请先用浏览器登录 PU 网页/APP 处理后再试"
    );
  }

  const token = login.data?.token;
  const sid = login.data?.sid || SCHOOL_ID;
  if (!token) throw new Error("PU 登录响应中没有 token");

  const base = login.data?.baseUserInfo || {};
  let profile = {};
  const hasBaseName = Boolean(base.realname || base.realName || base.name);
  if (!hasBaseName) {
    try {
      const infoResult = await api("/apis/user/pc-info", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}:${sid}`
        },
        body: "{}"
      });
      addCookies(infoResult.response);
      const info = infoResult.data;
      if (Number(info.code) === 0 && info.data) profile = info.data;
    } catch {
      // 个人资料接口失败不影响登录本身。
    }
  }

  const user = {
    name:
      profile.realname ||
      profile.realName ||
      profile.name ||
      base.realname ||
      base.realName ||
      base.name ||
      "",
    username: profile.username || base.username || credentials.username,
    studentId: profile.studentId || base.username || credentials.username,
    className: profile.className || profile.classname || base.className || "",
    schoolName: profile.schoolName || base.schoolName || "淮安大学"
  };

  if (credentials.fromEnv) {
    await writeSecretJson(CREDENTIALS_FILE, {
      username: credentials.username,
      password: credentials.password
    });
  }
  await writeSecretJson(SESSION_FILE, {
    savedAt: new Date().toISOString(),
    cookies: jar.toJSON(),
    token,
    sid,
    user
  });

  console.log(
    `PU 登录成功：${user.name || user.username || credentials.username}（${user.username || credentials.username}）`
  );
}

main().catch((error) => {
  console.error(`PU 登录失败：${error.message}`);
  process.exitCode = 1;
});
