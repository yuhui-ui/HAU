import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CookieJar } from "../src/http.js";
import { parsePage } from "../src/page.js";
import { readSecretJson, writeSecretJson } from "../src/secrets.js";

const DATA_DIR = path.resolve("data");
const CAS_BASE = "https://cas-new.hau.edu.cn";
const SERVICE = "http://jwc.hau.edu.cn/sso.jsp";
const LOGIN_URL = `${CAS_BASE}/cas/login?service=${encodeURIComponent(SERVICE)}`;
const ACCEPT_HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

function safeUrl(value) {
  return String(value || "").replace(/([?&](?:ticket|ticket1)=)[^&\s]+/gi, "$1***");
}

async function request(jar, url, options = {}) {
  const headers = { ...(options.headers || {}) };
  const cookie = jar.header(url);
  if (cookie) headers.cookie = cookie;
  const response = await fetch(url, {
    ...options,
    headers,
    redirect: options.redirect || "manual"
  });
  jar.ingestResponse(response.headers, url);
  return response;
}

async function followJwcRedirects(jar, response, currentUrl, maxHops = 16) {
  for (let hop = 0; hop < maxHops && response.status >= 300 && response.status < 400; hop += 1) {
    const location = response.headers.get("location");
    if (!location) break;
    currentUrl = new URL(location, currentUrl).toString();
    console.log(`redirect ${hop + 1}: ${safeUrl(currentUrl).slice(0, 240)}`);
    response = await request(jar, currentUrl, {
      headers: { accept: ACCEPT_HTML }
    });
  }
  return { response, currentUrl };
}

function isJwcLoginSuccess(text, currentUrl) {
  const page = parsePage(text, currentUrl);
  return /教学一体化服务平台/.test(page.title || "") || /xsMain/.test(currentUrl);
}

async function saveJwcSession(jar, text, currentUrl, fallbackUser = {}) {
  const sessionPath = path.join(DATA_DIR, "hau-jwc-session.json");
  const studentId = text.match(/var\s+userid\s*=\s*['"]([^'"]+)['"]/i)?.[1] || fallbackUser.studentId || "";
  const name =
    text
      .match(/class="glyphicon-class ckgrxx"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i)?.[1]
      ?.trim() ||
    fallbackUser.name ||
    "";
  const session = {
    savedAt: new Date().toISOString(),
    cookies: jar.toJSON()
  };
  if (studentId || name) {
    session.user = {};
    if (studentId) session.user.studentId = studentId;
    if (name) session.user.name = name;
  }
  await writeSecretJson(sessionPath, session);
  console.log("cookies", jar.toJSON().map((cookie) => `${cookie.name}@${cookie.domain}${cookie.path}`).join(", "));
  console.log("session", sessionPath);
  void currentUrl;
}

async function trySavedSessionRefresh() {
  let existing;
  try {
    existing = await readSecretJson(path.join(DATA_DIR, "hau-jwc-session.json"));
  } catch {
    return false;
  }
  const cookies = Array.isArray(existing?.cookies) ? existing.cookies : [];
  if (!cookies.length) return false;

  const jar = new CookieJar();
  jar.setCookies(cookies);
  let currentUrl = LOGIN_URL;
  let response = await request(jar, currentUrl, { headers: { accept: ACCEPT_HTML } });
  ({ response, currentUrl } = await followJwcRedirects(jar, response, currentUrl));
  let text = await response.text();
  for (let attempt = 0; attempt < 3 && !isJwcLoginSuccess(text, currentUrl); attempt += 1) {
    console.log(`使用已保存的 CAS 会话重试 /sso.jsp（第 ${attempt + 1} 次）`);
    currentUrl = SERVICE;
    response = await request(jar, currentUrl, { headers: { accept: ACCEPT_HTML } });
    ({ response, currentUrl } = await followJwcRedirects(jar, response, currentUrl));
    text = await response.text();
  }
  if (!isJwcLoginSuccess(text, currentUrl)) return false;
  console.log("已复用 CAS 会话刷新教务登录");
  await saveJwcSession(jar, text, currentUrl, existing.user || {});
  return true;
}

async function discardStaleSession() {
  const sessionPath = path.join(DATA_DIR, "hau-jwc-session.json");
  try {
    await fs.rename(sessionPath, `${sessionPath}.stale`);
  } catch {
    // 没有旧 session 时忽略。
  }
}

async function main() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  if (await trySavedSessionRefresh()) return;
  await discardStaleSession();
  const credentials = await readSecretJson(path.join(DATA_DIR, "credentials.json"));
  const jar = new CookieJar();
  const loginUrl = LOGIN_URL;

  let response = await request(jar, loginUrl, {
    headers: {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }
  });
  let currentUrl = loginUrl;
  for (let hop = 0; hop < 8 && response.status >= 300 && response.status < 400; hop += 1) {
    const location = response.headers.get("location");
    if (!location) break;
    currentUrl = new URL(location, currentUrl).toString();
    response = await request(jar, currentUrl, {
      headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
    });
  }
  const loginHtml = await response.clone().text();
  if (process.env.CLASS_GRABBER_DEBUG_HTML === "1") {
    await fs.writeFile(path.join(DATA_DIR, "hau-casnew-login.html"), loginHtml, "utf8");
  }
  console.log("login page", response.status, currentUrl.slice(0, 200), "len", loginHtml.length);

  const form = loginHtml.match(/<form[^>]*id="fm1"[\s\S]*?<\/form>/i)?.[0];
  if (!form) throw new Error("找不到 CAS 登录表单");
  const action = form.match(/\baction="([^"]*)"/i)?.[1] || "login";
  const execution = form.match(/\bname="execution"[^>]*\bvalue="([^"]*)"/i)?.[1];
  if (!execution) throw new Error("CAS 登录表单缺少 execution");

  const keyResponse = await request(jar, `${CAS_BASE}/cas/jwt/publicKey`, {
    headers: { accept: "*/*", referer: currentUrl }
  });
  const publicKey = (await keyResponse.text()).trim();
  if (!keyResponse.ok || !publicKey.includes("BEGIN PUBLIC KEY")) {
    throw new Error(`获取 CAS 公钥失败：HTTP ${keyResponse.status}`);
  }
  const encryptedPassword =
    "__RSA__" +
    crypto
      .publicEncrypt(
        { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING },
        Buffer.from(credentials.password, "utf8")
      )
      .toString("base64");

  const postUrl = new URL(action, currentUrl).toString();
  const body = new URLSearchParams({
    username: credentials.username,
    password: encryptedPassword,
    captcha: "",
    currentMenu: "1",
    failN: "-1",
    mfaState: "",
    execution,
    _eventId: "submit",
    geolocation: "",
    fpVisitorId: "",
    trustAgent: "",
    submit1: "Login1"
  });
  response = await request(jar, postUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      origin: CAS_BASE,
      referer: currentUrl
    },
    body: body.toString()
  });
  console.log(
    "login POST",
    response.status,
    "location",
    safeUrl(response.headers.get("location")).slice(0, 240),
    "content-type",
    response.headers.get("content-type")
  );

  currentUrl = postUrl;
  for (let hop = 0; hop < 16; hop += 1) {
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      currentUrl = new URL(location, currentUrl).toString();
      console.log(`redirect ${hop + 1}: ${safeUrl(currentUrl).slice(0, 240)}`);
      response = await request(jar, currentUrl, {
        headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
      });
      continue;
    }
    break;
  }

  let text = await response.text();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const currentPage = parsePage(text, currentUrl);
    if (/教学一体化服务平台/.test(currentPage.title || "") || /xsMain/.test(currentUrl)) break;
    console.log(`SSO 回调尚未完成，重新访问 /sso.jsp 换取强智登录票据（第 ${attempt + 1} 次）`);
    currentUrl = "http://jwc.hau.edu.cn/sso.jsp";
    response = await request(jar, currentUrl, {
      headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
    });
    for (let hop = 0; hop < 16; hop += 1) {
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) break;
        currentUrl = new URL(location, currentUrl).toString();
        console.log(`sso retry redirect ${attempt + 1}.${hop + 1}: ${safeUrl(currentUrl).slice(0, 240)}`);
        response = await request(jar, currentUrl, {
          headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
        });
        continue;
      }
      break;
    }
    text = await response.text();
  }
  if (process.env.CLASS_GRABBER_DEBUG_HTML === "1") {
    await fs.writeFile(path.join(DATA_DIR, "hau-jwc-after-sso.html"), text, "utf8");
  }
  const parsed = parsePage(text, currentUrl);
  console.log("final", response.status, safeUrl(currentUrl).slice(0, 240));
  console.log("content-type", response.headers.get("content-type"), "len", text.length);
  console.log("title", parsed.title);
  console.log("text", parsed.text.slice(0, 1000).replace(/\s+/g, " "));
  if (!/教学一体化服务平台/.test(parsed.title || "") && !/xsMain/.test(currentUrl)) {
    throw new Error(`教务登录未成功，最终页面：${parsed.title || safeUrl(currentUrl)}`);
  }

  await saveJwcSession(jar, text, currentUrl);
}

main().catch((error) => {
  console.error("FAILED:", error.stack || error.message);
  process.exitCode = 1;
});
