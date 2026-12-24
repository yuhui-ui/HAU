import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CookieJar } from "../src/http.js";
import { parsePage } from "../src/page.js";
import { readSecretJson, writeSecretJson } from "../src/secrets.js";

const DATA_DIR = path.resolve("data");
const SESSION_FILE = path.join(DATA_DIR, "hau-msign-session.json");
const CAS_BASE = "https://cas-new.hau.edu.cn";
const SERVICE = "https://msign.hau.edu.cn/caslogin.asp";

function safeUrl(value) {
  return String(value || "").replace(/([?&](?:ticket|ticket1)=)[^&\s]+/gi, "$1***");
}

function extractName(html) {
  return (
    html
      .match(/class="hello"[^>]*>[\s\S]*?<span>([^<]+)<\/span>/i)?.[1]
      ?.trim() || ""
  );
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

async function follow(jar, startUrl, headers = {}) {
  let current = startUrl;
  for (let hop = 0; hop < 20; hop += 1) {
    const response = await request(jar, current, { headers });
    console.log(`GET ${hop + 1} ${response.status} ${safeUrl(current).slice(0, 220)}`);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      current = new URL(location, current).toString();
      continue;
    }
    return { response, url: current };
  }
  throw new Error("重定向次数过多");
}

async function main() {
  const jar = new CookieJar();
  await fs.mkdir(DATA_DIR, { recursive: true });
  const loginUrl = `${CAS_BASE}/cas/login?service=${encodeURIComponent(SERVICE)}`;

  // 优先复用教务登录留下的 CAS TGC，避免第二次完整 CAS 登录。
  try {
    const jwcSession = await readSecretJson(path.join(DATA_DIR, "hau-jwc-session.json"));
    if (Array.isArray(jwcSession.cookies) && jwcSession.cookies.length) {
      jar.setCookies(jwcSession.cookies);
    }
  } catch {
    // 没有教务会话时走完整 CAS 登录。
  }

  let response = await request(jar, loginUrl, {
    headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" }
  });
  let currentUrl = loginUrl;
  const location = response.headers.get("location") || "";
  const ssoRedirect =
    response.status >= 300 &&
    response.status < 400 &&
    /msign\.hau\.edu\.cn/i.test(location);

  if (ssoRedirect) {
    console.log("复用教务 CAS 会话，跳过二次登录");
  } else {
    const loginHtml = await response.text();
    console.log("CAS login page", response.status, response.headers.get("content-type"), "len", loginHtml.length);
    const form = loginHtml.match(/<form[^>]*id="fm1"[\s\S]*?<\/form>/i)?.[0];
    if (!form) throw new Error("找不到 CAS 登录表单");
    const action = form.match(/\baction="([^"]*)"/i)?.[1] || "login";
    const execution = form.match(/\bname="execution"[^>]*\bvalue="([^"]*)"/i)?.[1];
    if (!execution) throw new Error("CAS 登录表单缺少 execution");

    const credentials = await readSecretJson(path.join(DATA_DIR, "credentials.json"));
    const keyResponse = await request(jar, `${CAS_BASE}/cas/jwt/publicKey`, {
      headers: { accept: "*/*", referer: loginUrl }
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

    const postUrl = new URL(action, loginUrl).toString();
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
        referer: loginUrl
      },
      body: body.toString()
    });
    console.log("CAS login POST", response.status, "location", safeUrl(response.headers.get("location")).slice(0, 220));
    currentUrl = postUrl;
  }

  let gotoHtml = null;
  let finalResponse = null;
  let finalUrl = currentUrl;
  for (let hop = 0; hop < 20; hop += 1) {
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      currentUrl = new URL(location, currentUrl).toString();
      const result = await follow(jar, currentUrl, {
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      });
      finalResponse = result.response;
      finalUrl = result.url;
      const text = await finalResponse.clone().text();
      if (/goto\.asp/.test(finalUrl) || /正在连接内网/.test(text)) {
        gotoHtml = text;
        break;
      }
      if (finalUrl.includes("/exercise/main")) {
        const page = parsePage(text, finalUrl);
        if (page.title === "阳光晨跑") {
          const session = {
            savedAt: new Date().toISOString(),
            cookies: jar.toJSON()
          };
          const name = extractName(text);
          if (name) session.user = { name };
          await writeSecretJson(SESSION_FILE, session);
          console.log("msign 登录成功", finalUrl);
          return;
        }
      }
      response = finalResponse;
      continue;
    }
    break;
  }

  if (!gotoHtml) {
    const text = finalResponse ? await finalResponse.text() : await response.text();
    console.log("未进入 goto.asp，最终页面:", finalUrl, "len", text.length);
    const page = parsePage(text, finalUrl);
    console.log("title:", page.title, "text:", page.text.slice(0, 300).replace(/\s+/g, " "));
    throw new Error("CAS 登录后未进入晨跑跳转页");
  }

  const targetBase = gotoHtml.match(/var\s+targetBase\s*=\s*"([^"]+)"/)?.[1];
  const cxxgh = gotoHtml.match(/cxxgh\s*:\s*"([^"]+)"/)?.[1];
  const phycardhao = gotoHtml.match(/phycardhao\s*:\s*"([^"]+)"/)?.[1];
  if (!targetBase || !cxxgh || !phycardhao) {
    throw new Error("无法从 goto.asp 解析晨跑登录参数");
  }
  const targetUrl = `${targetBase}?${new URLSearchParams({ cxxgh, phycardhao }).toString()}`;
  const result = await follow(jar, targetUrl, {
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
  });
  const finalText = await result.response.text();
  const page = parsePage(finalText, result.url);
  if (process.env.CLASS_GRABBER_DEBUG_HTML === "1") {
    await fs.writeFile(path.join(DATA_DIR, "hau-msign-after-login.html"), finalText, "utf8");
  }
  const session = {
    savedAt: new Date().toISOString(),
    cookies: jar.toJSON()
  };
  const name = extractName(finalText);
  if (name) session.user = { name };
  await writeSecretJson(SESSION_FILE, session);
  console.log("final", result.response.status, safeUrl(result.url), "title:", page.title);
  if (page.title !== "阳光晨跑") {
    throw new Error(`晨跑登录未成功，最终标题：${page.title}`);
  }
}

main().catch((error) => {
  console.error("FAILED:", error.stack || error.message);
  process.exitCode = 1;
});
