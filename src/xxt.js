import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CookieJar } from "./http.js";
import { readSecretJson, writeSecretJson } from "./secrets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "data");
const SESSION_FILE = path.join(DATA_DIR, "hau-xxt-session.json");
const COURSE_CACHE_FILE = path.join(DATA_DIR, "xxt-course-status.json");
const LOGIN_PAGE =
  "https://passport2.chaoxing.com/login?fid=&refer=" + encodeURIComponent("https://i.chaoxing.com");
const PASSPORT_ORIGIN = "https://passport2.chaoxing.com";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

let activeLogin = null;

function extractInputValue(html, id) {
  const tags = html.match(/<input\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const idMatch = tag.match(/\bid\s*=\s*["']([^"']+)["']/i);
    if (!idMatch || idMatch[1] !== id) continue;
    const valueMatch = tag.match(/\bvalue\s*=\s*["']([^"']*)["']/i);
    return valueMatch ? valueMatch[1] : "";
  }
  return "";
}

async function request(jar, url, options = {}) {
  const headers = { ...(options.headers || {}) };
  const cookie = jar.header(url);
  if (cookie) headers.cookie = cookie;
  const response = await fetch(url, {
    ...options,
    headers,
    redirect: options.redirect || "manual",
    signal: AbortSignal.timeout(20000)
  });
  jar.ingestResponse(response.headers, url);
  return response;
}

async function follow(jar, url, options = {}) {
  let current = url;
  for (let hop = 0; hop < 10; hop += 1) {
    const response = await request(jar, current, options);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return { response, url: current };
      current = new URL(location, current).toString();
      continue;
    }
    return { response, url: current };
  }
  throw new Error("学习通登录重定向次数过多");
}

async function fetchQrImage(jar, uuid, fid) {
  const url = `${PASSPORT_ORIGIN}/createqr?uuid=${encodeURIComponent(uuid)}&fid=${encodeURIComponent(fid)}`;
  const response = await request(jar, url, {
    headers: {
      accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      referer: LOGIN_PAGE
    }
  });
  if (!response.ok) throw new Error(`获取学习通二维码失败：HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  let type = "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8) type = "image/jpeg";
  else if (buffer.subarray(0, 4).toString("ascii") === "RIFF") type = "image/webp";
  return `data:${type};base64,${buffer.toString("base64")}`;
}

export async function startXxtQrLogin() {
  const jar = new CookieJar();
  const page = await follow(jar, LOGIN_PAGE, {
    headers: {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "user-agent": USER_AGENT
    }
  });
  const html = await page.response.text();
  const uuid = extractInputValue(html, "uuid");
  const enc = extractInputValue(html, "enc");
  if (!uuid || !enc) {
    throw new Error("无法从学习通登录页解析二维码参数");
  }
  const fid = extractInputValue(html, "fid") || "-1";
  const doubleFactorLogin = extractInputValue(html, "doubleFactorLogin") || "0";
  const forbidotherlogin = extractInputValue(html, "forbidotherlogin") || "0";
  const qrDataUrl = await fetchQrImage(jar, uuid, fid);
  const id = crypto.randomUUID();
  const now = Date.now();
  activeLogin = {
    id,
    jar,
    uuid,
    enc,
    fid,
    doubleFactorLogin,
    forbidotherlogin,
    createdAt: now,
    expiresAt: now + 180000,
    status: "pending",
    message: "请使用学习通 APP 扫码",
    user: null
  };
  return {
    ok: true,
    id,
    status: activeLogin.status,
    message: activeLogin.message,
    qrDataUrl,
    expiresAt: activeLogin.expiresAt
  };
}

function publicLoginState(login) {
  return {
    ok: true,
    id: login.id,
    status: login.status,
    message: login.message,
    user: login.user || null,
    expiresAt: login.expiresAt
  };
}

export async function pollXxtQrLogin(id) {
  if (!activeLogin || (id && activeLogin.id !== id)) {
    return { ok: false, status: "missing", message: "二维码会话不存在，请重新生成" };
  }
  const login = activeLogin;
  if (login.status === "success") return publicLoginState(login);
  if (login.status === "expired" || Date.now() > login.expiresAt) {
    login.status = "expired";
    login.message = "二维码已失效，请重新生成";
    return publicLoginState(login);
  }

  const body = new URLSearchParams({
    enc: login.enc,
    uuid: login.uuid,
    doubleFactorLogin: login.doubleFactorLogin,
    forbidotherlogin: login.forbidotherlogin
  });
  const response = await request(login.jar, `${PASSPORT_ORIGIN}/getauthstatus/v2`, {
    method: "POST",
    headers: {
      accept: "application/json, text/javascript, */*; q=0.01",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: PASSPORT_ORIGIN,
      referer: LOGIN_PAGE,
      "x-requested-with": "XMLHttpRequest",
      "user-agent": USER_AGENT
    },
    body: body.toString()
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    login.status = "error";
    login.message = "学习通返回了无法识别的登录状态";
    return publicLoginState(login);
  }

  if (data.status) {
    const scanned = login.user || {};
    const user = {
      name: scanned.name || scanned.nickname || "",
      uid: scanned.uid || data.uid || ""
    };
    try {
      // 登录成功后访问一次主页，拿齐后续接口需要的 Cookie。
      await follow(login.jar, "https://i.chaoxing.com/", {
        headers: {
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "user-agent": USER_AGENT
        }
      });
    } catch {
      // 主页访问失败不阻止保存登录态。
    }
    await writeSecretJson(SESSION_FILE, {
      savedAt: new Date().toISOString(),
      cookies: login.jar.toJSON(),
      user
    });
    await fs.rm(COURSE_CACHE_FILE, { force: true });
    login.status = "success";
    login.message = "学习通登录成功";
    login.user = user;
    return publicLoginState(login);
  }

  const type = Number(data.type);
  if (type === 4) {
    login.user = {
      name: data.nickname || "",
      uid: data.uid || ""
    };
    login.status = "scanned";
    login.message = `已扫码：${login.user.name || "请在手机上确认登录"}`;
  } else if (type === 2) {
    login.status = "expired";
    login.message = "二维码已失效，请重新生成";
  } else if (type === 6) {
    login.status = "canceled";
    login.message = "已取消登录，请重新扫码";
  } else if (type === 7) {
    login.status = "error";
    login.message = data.mes || data.msg || "学习通登录失败，请重新扫码";
  } else {
    login.status = "pending";
    login.message = "请使用学习通 APP 扫码";
  }
  return publicLoginState(login);
}

export async function getXxtStatus() {
  try {
    const session = await readSecretJson(SESSION_FILE);
    const cookies = Array.isArray(session.cookies) ? session.cookies : [];
    return {
      loggedIn: cookies.length > 0,
      user: session.user || {},
      savedAt: session.savedAt || null
    };
  } catch {
    return { loggedIn: false, user: {}, savedAt: null };
  }
}

export async function clearXxtLogin() {
  activeLogin = null;
  await fs.rm(SESSION_FILE, { force: true });
  await fs.rm(COURSE_CACHE_FILE, { force: true });
  return { ok: true, loggedIn: false, user: {} };
}
