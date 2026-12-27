import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSecretJson } from "./secrets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SESSION_FILE = path.join(ROOT, "data", "hau-portal-session.json");
const LOGIN_SCRIPT = path.join(ROOT, "scripts", "hau-portal-login.mjs");
const CARD_API = "https://portal.hau.edu.cn/portal-api/v2/personalData/getMyECard";

let refreshPromise = null;

function tokenExpiry(token) {
  try {
    const payload = JSON.parse(
      Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")
    );
    return Number(payload.exp || 0) * 1000;
  } catch {
    return 0;
  }
}

async function readPortalSession() {
  try {
    return await readSecretJson(SESSION_FILE);
  } catch {
    return null;
  }
}

async function refreshPortalSession() {
  if (!refreshPromise) {
    refreshPromise = new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        [LOGIN_SCRIPT],
        {
          cwd: ROOT,
          env: process.env,
          timeout: 60000,
          maxBuffer: 2 * 1024 * 1024
        },
        (error, stdout, stderr) => {
          if (error) {
            reject(new Error(String(stderr || stdout || error.message).trim().slice(0, 600)));
            return;
          }
          resolve();
        }
      );
    }).finally(() => {
      refreshPromise = null;
    });
  }
  await refreshPromise;
  return readPortalSession();
}

async function requestCard(token) {
  const response = await fetch(CARD_API, {
    headers: {
      "X-Id-Token": token,
      "X-Device-Info": "PC",
      "X-Terminal-Info": "PC",
      accept: "application/json"
    }
  });
  const json = await response.json().catch(() => null);
  return { response, json };
}

export async function getPortalSession() {
  let session = await readPortalSession();
  const credentials = await readSecretJson(path.join(ROOT, "data", "credentials.json")).catch(
    () => null
  );
  const expiry = tokenExpiry(session?.token);
  const accountMismatch =
    credentials?.username &&
    session?.user?.username &&
    String(credentials.username) !== String(session.user.username);
  if (
    !session?.token ||
    accountMismatch ||
    (expiry && expiry < Date.now() + 60000)
  ) {
    session = await refreshPortalSession();
  }
  return session;
}

export async function getPortalECard() {
  let session = await getPortalSession();
  if (!session?.token) throw new Error("综合服务门户尚未登录");

  let { response, json } = await requestCard(session.token);
  if (response.status === 401 || json?.code === 401 || json?.code === -1001) {
    session = await refreshPortalSession();
    ({ response, json } = await requestCard(session.token));
  }
  if (!response.ok || !json || json.code !== 0) {
    throw new Error(json?.message || `综合服务门户返回 HTTP ${response.status}`);
  }
  return {
    ...json.data,
    savedAt: session.savedAt,
    user: session.user
  };
}
