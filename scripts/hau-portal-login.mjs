import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CookieJar } from "../src/http.js";
import { readSecretJson, writeSecretJson } from "../src/secrets.js";

const DATA_DIR = path.resolve("data");
const CAS_BASE = "https://cas-new.hau.edu.cn";
const PORTAL = "https://portal.hau.edu.cn/";
const CAS_LOGIN = `${CAS_BASE}/cas/login?service=${encodeURIComponent(PORTAL)}`;
const ACCEPT_HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const SESSION_FILE = path.join(DATA_DIR, "hau-portal-session.json");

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

function decodePortalTicket(ticket) {
  const payload = JSON.parse(
    Buffer.from(String(ticket).split(".")[1], "base64url").toString("utf8")
  );
  return {
    payload,
    token: payload.idToken || ""
  };
}

async function main() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const credentials = await readSecretJson(path.join(DATA_DIR, "credentials.json"));
  const jar = new CookieJar();
  let currentUrl = CAS_LOGIN;
  let response = await request(jar, currentUrl, { headers: { accept: ACCEPT_HTML } });

  for (let hop = 0; hop < 8 && response.status >= 300 && response.status < 400; hop += 1) {
    const location = response.headers.get("location");
    if (!location) break;
    currentUrl = new URL(location, currentUrl).toString();
    response = await request(jar, currentUrl, { headers: { accept: ACCEPT_HTML } });
  }

  const loginHtml = await response.text();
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
      accept: ACCEPT_HTML,
      referer: currentUrl
    },
    body
  });

  let ticket = "";
  for (let hop = 0; hop < 12; hop += 1) {
    const location = response.headers.get("location");
    if (location) {
      const nextUrl = new URL(location, currentUrl).toString();
      console.log(`redirect ${hop + 1}: ${safeUrl(nextUrl).slice(0, 260)}`);
      const parsed = new URL(nextUrl);
      if (parsed.searchParams.get("ticket")) ticket = parsed.searchParams.get("ticket");
      if (ticket) break;
      currentUrl = nextUrl;
      response = await request(jar, currentUrl, { headers: { accept: ACCEPT_HTML } });
      continue;
    }
    break;
  }

  if (!ticket) {
    throw new Error("CAS 登录后未拿到综合服务门户 ticket");
  }

  const { payload, token } = decodePortalTicket(ticket);
  if (!token) throw new Error("门户 ticket 中缺少 idToken");
  const session = {
    savedAt: new Date().toISOString(),
    cookies: jar.toJSON(),
    ticket,
    token,
    user: {
      name: payload.name || credentials.username,
      username: credentials.username,
      organizationName: payload.organizationName || "",
      identityTypeCode: payload.identityTypeCode || ""
    }
  };
  await writeSecretJson(SESSION_FILE, session);
  console.log("portalsession", SESSION_FILE);
  console.log("token exp", payload.exp ? new Date(payload.exp * 1000).toISOString() : "unknown");

  const api = await fetch("https://portal.hau.edu.cn/portal-api/v2/personalData/getMyECard", {
    headers: {
      "X-Id-Token": token,
      "X-Device-Info": "PC",
      "X-Terminal-Info": "PC",
      accept: "application/json"
    }
  });
  console.log("card api", api.status);
  console.log((await api.text()).slice(0, 1200));
}

main().catch((error) => {
  console.error("FAILED:", error.stack || error.message);
  process.exit(1);
});
