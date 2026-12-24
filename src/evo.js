import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSecretJson, writeSecretJson } from "./secrets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = process.env.CLASS_GRABBER_EVO_DIR || path.join(ROOT, "data");
const SESSION_FILE = path.join(DATA_DIR, "hau-evo-session.json");
const CREDENTIALS_FILE = path.join(DATA_DIR, "hau-evo-credentials.json");

const CLIENT_ID = "app_client";
const USER_CLIENT = "6";
const DEFAULT_TIMEOUT_MS = 15000;

export class EvoAuthError extends Error {
  constructor(message = "门禁登录已失效，请重新登录") {
    super(message);
    this.name = "EvoAuthError";
    this.code = "EVO_AUTH";
  }
}

function errorMessage(raw, fallback) {
  if (!raw || typeof raw !== "object") return fallback;
  return (
    raw.message ||
    raw.msg ||
    raw.errMsg ||
    raw.errorMessage ||
    raw.error ||
    fallback
  );
}

export function normalizeEvoServer(server, port) {
  let raw = String(server || "").trim();
  if (!raw) throw new Error("请输入门禁服务器地址");
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("门禁服务器地址格式不正确");
  }
  if (port !== undefined && port !== null && String(port).trim() !== "") {
    const value = Number(port);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new Error("门禁服务器端口格式不正确");
    }
    url.port = String(value);
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${pathname === "/" ? "" : pathname}`;
}

function chooseEvoPersonType(value) {
  const roles = String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const allowed = roles.find((role) => [0, 1, 2, 6].includes(Number(role)));
  return allowed ?? roles[0] ?? "";
}

export function defaultEvoDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function queryString(query) {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

function requestRaw(url, { method, headers, body, timeoutMs, insecureTls }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const request = lib.request(
      url,
      {
        method,
        headers,
        timeout: timeoutMs,
        rejectUnauthorized: !insecureTls
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode || 0,
            ok: (response.statusCode || 0) >= 200 && (response.statusCode || 0) < 300,
            text: Buffer.concat(chunks).toString("utf8")
          })
        );
      }
    );
    request.on("timeout", () => request.destroy(new Error("请求超时")));
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

async function requestEvoJson(baseUrl, pathName, options = {}) {
  const {
    method = "GET",
    token,
    body,
    query,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    insecureTls = false
  } = options;
  const relative = String(pathName).replace(/^\/+/, "");
  const url = new URL(`${relative}${queryString(query)}`, `${baseUrl}/`);
  const headers = {
    Accept: "application/json",
    "User-Client": USER_CLIENT
  };
  if (token) headers.Authorization = `bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json;charset=utf-8";

  let response;
  try {
    response = await requestRaw(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs,
      insecureTls
    });
  } catch (error) {
    const reason = error?.message || String(error);
    const hint = /self[- ]signed|certificate|unable to verify/i.test(reason)
      ? "（如果学校使用自签证书，请勾选「忽略证书错误」后重试）"
      : "";
    throw new Error(`无法连接门禁服务器 ${url.origin}：${reason}${hint}`);
  }

  const text = response.text;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }

  if (response.status === 401 || (raw && String(raw.code) === "27001007")) {
    throw new EvoAuthError();
  }
  if (!response.ok) {
    throw new Error(
      `门禁服务器返回 HTTP ${response.status}${raw ? `：${errorMessage(raw, "")}` : ""}`
    );
  }
  if (!raw || typeof raw !== "object") {
    throw new Error(`门禁服务器返回了非 JSON 响应：${String(text).slice(0, 180)}`);
  }
  if (raw.success === false) {
    const code = raw.code === undefined ? "" : String(raw.code);
    if (code === "27001007") throw new EvoAuthError();
    throw new Error(errorMessage(raw, `门禁接口失败${code ? `（${code}）` : ""}`));
  }
  if (
    raw.success !== true &&
    raw.code !== undefined &&
    !["0", "200", 0, 200].includes(raw.code)
  ) {
    throw new Error(errorMessage(raw, `门禁接口失败（${raw.code}）`));
  }
  return raw;
}

async function requestEvoMultipart(
  baseUrl,
  pathName,
  { token, buffer, filename = "photo.jpg", contentType = "image/jpeg", insecureTls = false } = {}
) {
  const relative = String(pathName).replace(/^\/+/, "");
  const url = new URL(relative, `${baseUrl}/`);
  const boundary = `----ClassGrabber${crypto.randomBytes(12).toString("hex")}`;
  const safeName = String(filename || "photo.jpg").replace(/["\r\n]/g, "_");
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${
      contentType || "application/octet-stream"
    }\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body = Buffer.concat([head, buffer, tail]);
  const headers = {
    Accept: "application/json",
    "User-Client": USER_CLIENT,
    Authorization: `bearer ${token}`,
    "Content-Type": `multipart/form-data; boundary=${boundary}`,
    "Content-Length": String(body.length)
  };
  let response;
  try {
    response = await requestRaw(url, {
      method: "POST",
      headers,
      body,
      timeoutMs: 30000,
      insecureTls
    });
  } catch (error) {
    throw new Error(`无法连接门禁服务器 ${url.origin}：${error.message || error}`);
  }
  const text = response.text;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  if (response.status === 401 || (raw && String(raw.code) === "27001007")) {
    throw new EvoAuthError();
  }
  if (!response.ok) {
    throw new Error(
      `门禁服务器返回 HTTP ${response.status}${raw ? `：${errorMessage(raw, "")}` : ""}`
    );
  }
  if (!raw || typeof raw !== "object") {
    throw new Error(`门禁服务器返回了非 JSON 响应：${String(text).slice(0, 180)}`);
  }
  if (raw.success === false) {
    const code = raw.code === undefined ? "" : String(raw.code);
    if (code === "27001007") throw new EvoAuthError();
    throw new Error(errorMessage(raw, `门禁接口失败${code ? `（${code}）` : ""}`));
  }
  return raw;
}

function unwrapEvoData(raw) {
  if (raw && typeof raw === "object" && raw.data !== undefined) return raw.data;
  return raw;
}

export async function discoverEvoVersions(baseUrl, { insecureTls = false } = {}) {
  const brmRaw = await requestEvoJson(baseUrl, "/evo-apigw/evo-brm/version", { insecureTls });
  const brm = unwrapEvoData(brmRaw);
  const brmVersion = brm?.version || brm?.["evo-brm"];
  if (!brmVersion) throw new Error("门禁服务器没有返回 evo-brm 版本");

  const configRaw = await requestEvoJson(
    baseUrl,
    `/evo-apigw/evo-brm/${encodeURIComponent(brmVersion)}/config/get-version`,
    { insecureTls }
  );
  const config = unwrapEvoData(configRaw);
  const list = config?.versionInfo || config?.version_info || [];
  const versions = { "evo-brm": brmVersion };
  if (Array.isArray(list)) {
    for (const item of list) {
      if (item?.systemName && item?.version) versions[item.systemName] = item.version;
    }
  } else if (list && typeof list === "object") {
    Object.assign(versions, list);
  }
  if (!Object.keys(versions).length) throw new Error("门禁服务器没有返回模块版本信息");
  return versions;
}

async function getEvoPublicKey(baseUrl, versions, { insecureTls = false } = {}) {
  const oauthVersion = versions["evo-oauth"] || versions["evo-edu-oauth"];
  if (!oauthVersion) throw new Error("门禁服务器版本信息缺少 evo-oauth");
  const raw = await requestEvoJson(
    baseUrl,
    `/evo-apigw/evo-oauth/${encodeURIComponent(oauthVersion)}/oauth/public-key`,
    { insecureTls }
  );
  const data = unwrapEvoData(raw);
  const publicKey = data?.publicKey || data?.public_key || data?.publickey;
  if (!publicKey) throw new Error("门禁服务器没有返回登录公钥");
  return publicKey;
}

function encryptEvoPassword(password, publicKey) {
  let key = String(publicKey).trim();
  if (!key.includes("-----BEGIN")) {
    const body = key.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") || key;
    key = `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
  }
  return crypto
    .publicEncrypt(
      { key, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(String(password), "utf8")
    )
    .toString("base64");
}

async function getEvoPerson(baseUrl, ermVersion, token, { insecureTls = false } = {}) {
  const raw = await requestEvoJson(
    baseUrl,
    `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/person/permission`,
    { token, insecureTls }
  );
  return unwrapEvoData(raw) || {};
}

export async function loginEvo({ server, port, username, password, insecureTls = false }) {
  const baseUrl = normalizeEvoServer(server, port);
  const account = String(username || "").trim();
  const secret = typeof password === "string" ? password : "";
  if (!account) throw new Error("请输入门禁账号");
  if (!secret) throw new Error("请输入门禁密码");
  const allowInsecureTls = Boolean(insecureTls) || process.env.EVO_INSECURE_TLS === "1";

  const versions = await discoverEvoVersions(baseUrl, { insecureTls: allowInsecureTls });
  const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
  if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
  const publicKey = await getEvoPublicKey(baseUrl, versions, { insecureTls: allowInsecureTls });
  const encryptedPassword = encryptEvoPassword(secret.trim(), publicKey);
  const loginRaw = await requestEvoJson(
    baseUrl,
    `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/login`,
    {
      method: "POST",
      insecureTls: allowInsecureTls,
      body: {
        phone: account,
        password: encryptedPassword,
        public_key: publicKey,
        grant_type: "sms_password",
        client_id: CLIENT_ID,
        client_secret: CLIENT_ID,
        loginId: account
      }
    }
  );
  const loginData = unwrapEvoData(loginRaw) || {};
  const token = loginData.access_token || loginData.accessToken || loginData.token;
  if (!token) throw new Error("门禁登录没有返回 access_token");

  let person = {};
  try {
    person = await getEvoPerson(baseUrl, ermVersion, token, { insecureTls: allowInsecureTls });
  } catch (error) {
    if (error.code === "EVO_AUTH") throw error;
  }
  const personId =
    person.personId ?? person.id ?? loginData.personId ?? loginData.userId ?? "";
  const personType = person.personType ?? loginData.personType ?? "";
  const nowPersonType = chooseEvoPersonType(personType);
  const orgCode = person.orgCode || person.nowOrgCode || person.org?.code || "";
  const orgId = person.orgId || person.nowOrgId || person.org?.id || "";
  const user = {
    name: person.name || loginData.name || "",
    code: person.code || loginData.code || "",
    loginName: person.loginName || account,
    phone: person.phone || "",
    personId,
    personType,
    nowPersonType,
    orgCode,
    orgId
  };
  const vars = {
    evoErmVersion: ermVersion,
    evoFasVersion: versions["evo-edu-fas"] || "",
    evoGasVersion: versions["evo-edu-gas"] || "",
    personId: personId ? String(personId) : "",
    personType: personType ? String(personType) : "",
    nowPersonType: nowPersonType ? String(nowPersonType) : "",
    orgCode: orgCode || ""
  };
  const savedAt = new Date().toISOString();
  await writeSecretJson(SESSION_FILE, {
    savedAt,
    baseUrl,
    token,
    refreshToken: loginData.refresh_token || loginData.refreshToken || "",
    versions,
    user,
    personId: personId ? String(personId) : "",
    nowPersonType: nowPersonType ? String(nowPersonType) : "",
    orgCode: orgCode || "",
    vars,
    insecureTls: allowInsecureTls
  });
  await writeSecretJson(CREDENTIALS_FILE, {
    savedAt,
    server: baseUrl,
    username: account,
    password: secret,
    insecureTls: allowInsecureTls
  });
  return {
    loggedIn: true,
    server: baseUrl,
    user,
    personId: personId ? String(personId) : "",
    nowPersonType: nowPersonType ? String(nowPersonType) : "",
    orgCode: orgCode || "",
    savedAt,
    versions,
    insecureTls: allowInsecureTls
  };
}

export async function getEvoStatus() {
  try {
    const session = await readSecretJson(SESSION_FILE);
    return {
      loggedIn: Boolean(session?.token),
      server: session?.baseUrl || "",
      user: session?.user || {},
      personId: session?.personId || session?.vars?.personId || "",
      nowPersonType: session?.nowPersonType || session?.user?.nowPersonType || "",
      orgCode: session?.orgCode || session?.user?.orgCode || "",
      savedAt: session?.savedAt || null,
      insecureTls: Boolean(session?.insecureTls)
    };
  } catch {
    return {
      loggedIn: false,
      server: "",
      user: {},
      personId: "",
      nowPersonType: "",
      orgCode: "",
      savedAt: null,
      insecureTls: false
    };
  }
}

async function requireEvoSession() {
  let session;
  try {
    session = await readSecretJson(SESSION_FILE);
  } catch {
    throw new EvoAuthError();
  }
  if (!session?.token) throw new EvoAuthError();
  return session;
}

async function withEvoAuthRetry(fn) {
  try {
    return await fn();
  } catch (error) {
    if (error.code !== "EVO_AUTH") throw error;
    let credentials;
    try {
      credentials = await readSecretJson(CREDENTIALS_FILE);
    } catch {
      credentials = null;
    }
    if (!credentials?.username || !credentials?.password) throw error;
    await loginEvo({
      server: credentials.server,
      username: credentials.username,
      password: credentials.password,
      insecureTls: Boolean(credentials.insecureTls)
    });
    return await fn();
  }
}

function evoLeaveSessionContext(session) {
  const personId = session.personId || session.vars?.personId || session.user?.personId || "";
  const personType =
    session.nowPersonType ||
    session.vars?.nowPersonType ||
    session.user?.nowPersonType ||
    session.user?.personType ||
    "";
  const orgCode = session.orgCode || session.vars?.orgCode || session.user?.orgCode || "";
  const personTypeValue = /^\d+$/.test(String(personType)) ? Number(personType) : personType;
  return { personId, personType: personTypeValue, orgCode };
}

function normalizeEvoLeaveTypes(data) {
  const source = data && typeof data === "object" && data.types ? data.types : data;
  if (Array.isArray(source)) {
    return source
      .map((item) => ({
        value: Number(item.value ?? item.id ?? item.code),
        name: item.name ?? item.label ?? item.text ?? ""
      }))
      .filter((item) => Number.isFinite(item.value) && item.name);
  }
  if (source && typeof source === "object") {
    return Object.entries(source)
      .filter(([key, value]) => /^\d+$/.test(key) && typeof value === "string")
      .map(([key, value]) => ({ value: Number(key), name: value }));
  }
  return [];
}

function normalizeEvoDateTime(value, label) {
  let text = String(value || "").trim().replace("T", " ");
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text)) text += ":00";
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) {
    throw new Error(`${label}格式不正确，应为 YYYY-MM-DD HH:mm:ss`);
  }
  return text;
}

function normalizeEvoLeave(item) {
  return {
    id: item?.id ?? item?.approvalId ?? "",
    approvalId: item?.approvalId ?? item?.id ?? "",
    personName: item?.personName || "",
    personCode: item?.personCode || "",
    orgName: item?.orgName || "",
    leaveType: item?.leaveType ?? "",
    applyTime: item?.applyTime || "",
    startTime: item?.leaveStartTime || item?.startTime || "",
    endTime: item?.leaveEndTime || item?.endTime || "",
    approvalStat: item?.approvalStat ?? "",
    leaveState: item?.leaveState ?? "",
    reason: item?.reason || "",
    approvalPhoto: item?.approvalPhoto || "",
    raw: item
  };
}

export async function getEvoLeaveTypes() {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/leave/type`,
      { token: session.token, insecureTls: Boolean(session.insecureTls) }
    );
    const data = unwrapEvoData(raw);
    return { types: normalizeEvoLeaveTypes(data), raw: data };
  });
}

export async function getEvoLeaveList({ queryFlag = 1, pageNum = 1, pageSize = 20 } = {}) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    const context = evoLeaveSessionContext(session);
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/leave/info`,
      {
        token: session.token,
        insecureTls: Boolean(session.insecureTls),
        query: {
          personId: context.personId,
          personType: context.personType,
          orgCode: context.orgCode,
          queryFlag: Number(queryFlag) || 1,
          pageNum: Number(pageNum) || 1,
          pageSize: Number(pageSize) || 20
        }
      }
    );
    const data = unwrapEvoData(raw) || {};
    const list = Array.isArray(data)
      ? data
      : Array.isArray(data.list)
        ? data.list
        : Array.isArray(data.records)
          ? data.records
          : [];
    const pages = Number(data.pages ?? data.totalPages ?? 1) || 1;
    const total = Number(data.total ?? data.totalNum ?? list.length) || list.length;
    return { list: list.map(normalizeEvoLeave), pages, total, queryFlag: Number(queryFlag) || 1 };
  });
}

export async function applyEvoLeave({
  leaveType,
  startTime,
  endTime,
  reason,
  approvalPhoto = ""
}) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    const context = evoLeaveSessionContext(session);
    if (!context.personId) throw new Error("门禁账号缺少人员 ID，无法提交请假");
    if (!String(leaveType || "").trim()) throw new Error("请选择请假类型");
    const typeValue = Number(leaveType);
    if (!Number.isFinite(typeValue)) throw new Error("请假类型格式不正确");
    if (!String(reason || "").trim()) throw new Error("请填写请假原因");
    const start = normalizeEvoDateTime(startTime, "开始时间");
    const end = normalizeEvoDateTime(endTime, "结束时间");
    if (new Date(start.replace(" ", "T")) >= new Date(end.replace(" ", "T"))) {
      throw new Error("开始时间必须早于结束时间");
    }
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/leave`,
      {
        method: "POST",
        token: session.token,
        insecureTls: Boolean(session.insecureTls),
        body: {
          personId: context.personId,
          proposerId: context.personId,
          leaveType: typeValue,
          startTime: start,
          endTime: end,
          reason: String(reason).trim(),
          approvalPhoto: String(approvalPhoto || ""),
          personType: context.personType,
          approvalStat: 0
        }
      }
    );
    const data = unwrapEvoData(raw) || {};
    return { ok: true, id: data.value ?? data.id ?? data.approvalId ?? "", raw: data };
  });
}

export async function cancelEvoLeave({ approvalId }) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    if (!approvalId) throw new Error("缺少请假申请 ID");
    const context = evoLeaveSessionContext(session);
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/change/recall`,
      {
        method: "POST",
        token: session.token,
        insecureTls: Boolean(session.insecureTls),
        body: {
          approvalStat: 4,
          type: 1,
          id: approvalId,
          personType: context.personType
        }
      }
    );
    return { ok: true, raw: unwrapEvoData(raw) };
  });
}

export async function getEvoLeaveDetail({ approvalId }) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    if (!approvalId) throw new Error("缺少请假申请 ID");
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/leave/detail/${encodeURIComponent(
        approvalId
      )}`,
      { token: session.token, insecureTls: Boolean(session.insecureTls) }
    );
    const detail = unwrapEvoData(raw) || {};
    return {
      detail,
      normalized: normalizeEvoLeave(detail),
      approvalPowerList: Array.isArray(detail.approvalPowerList)
        ? detail.approvalPowerList
        : []
    };
  });
}

export async function updateEvoLeave({
  approvalId,
  leaveType,
  startTime,
  endTime,
  reason,
  approvalPhoto = ""
}) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    const context = evoLeaveSessionContext(session);
    if (!approvalId) throw new Error("缺少请假申请 ID");
    if (!context.personId) throw new Error("门禁账号缺少人员 ID，无法修改请假");
    const typeValue = Number(leaveType);
    if (!Number.isFinite(typeValue)) throw new Error("请假类型格式不正确");
    if (!String(reason || "").trim()) throw new Error("请填写请假原因");
    const start = normalizeEvoDateTime(startTime, "开始时间");
    const end = normalizeEvoDateTime(endTime, "结束时间");
    if (new Date(start.replace(" ", "T")) >= new Date(end.replace(" ", "T"))) {
      throw new Error("开始时间必须早于结束时间");
    }
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/leave/info`,
      {
        method: "PUT",
        token: session.token,
        insecureTls: Boolean(session.insecureTls),
        body: {
          id: approvalId,
          approvalStat: 5,
          personId: context.personId,
          proposerId: context.personId,
          leaveType: typeValue,
          startTime: start,
          endTime: end,
          reason: String(reason).trim(),
          approvalPhoto: String(approvalPhoto || ""),
          personType: context.personType
        }
      }
    );
    const data = unwrapEvoData(raw) || {};
    return { ok: true, id: data.value ?? data.id ?? approvalId, raw: data };
  });
}

export async function approveEvoLeave({ approvalId, decision }) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    if (!approvalId) throw new Error("缺少请假申请 ID");
    const approvalStat = Number(decision);
    if (![1, 2].includes(approvalStat)) throw new Error("审批结果只能是同意或驳回");
    const raw = await requestEvoJson(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/${encodeURIComponent(
        approvalId
      )}`,
      {
        method: "PUT",
        token: session.token,
        insecureTls: Boolean(session.insecureTls),
        body: { approvalStat, type: 1, id: approvalId }
      }
    );
    return { ok: true, raw: unwrapEvoData(raw) };
  });
}

export async function uploadEvoLeavePhoto({ name, type, data } = {}) {
  return withEvoAuthRetry(async () => {
    const session = await requireEvoSession();
    const versions = session.versions || {};
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (!ermVersion) throw new Error("门禁服务器版本信息缺少 evo-erm");
    const base64 = String(data || "").replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(base64, "base64");
    if (!buffer.length) throw new Error("照片内容为空");
    if (buffer.length > 10 * 1024 * 1024) throw new Error("单张照片不能超过 10MB");
    const raw = await requestEvoMultipart(
      session.baseUrl,
      `/evo-apigw/evo-erm/${encodeURIComponent(ermVersion)}/approval/photo/upload`,
      {
        token: session.token,
        buffer,
        filename: name || "photo.jpg",
        contentType: type || "image/jpeg",
        insecureTls: Boolean(session.insecureTls)
      }
    );
    const uploaded = unwrapEvoData(raw);
    const list = Array.isArray(uploaded)
      ? uploaded
      : Array.isArray(uploaded?.list)
        ? uploaded.list
        : uploaded?.ossUrl
          ? [uploaded]
          : [];
    const files = list
      .map((item) => ({
        url: item?.ossUrl || item?.url || item?.path || "",
        raw: item
      }))
      .filter((item) => item.url);
    if (!files.length) throw new Error("门禁服务器没有返回照片地址");
    return { files };
  });
}

export async function clearEvoLogin() {
  await fs.rm(SESSION_FILE, { force: true });
  await fs.rm(CREDENTIALS_FILE, { force: true });
  return { ok: true, loggedIn: false, user: {} };
}

function extractEvoRecordArray(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (typeof data !== "object") return [];
  for (const key of [
    "value",
    "recognitionRecord",
    "recognitionRecords",
    "eventRecord",
    "eventRecords",
    "eventRecordList",
    "records",
    "list"
  ]) {
    if (Array.isArray(data[key])) return data[key];
  }
  for (const key of ["data", "result"]) {
    if (data[key] && typeof data[key] === "object") {
      const nested = extractEvoRecordArray(data[key]);
      if (nested.length) return nested;
    }
  }
  return [];
}

function normalizeEvoRecord(item, source) {
  const rawType = item?.inoutType ?? item?.eventType ?? item?.inOutType ?? item?.type ?? "";
  const typeText = String(rawType);
  return {
    time: item?.eventTime || item?.inoutTime || item?.eventTimeStr || item?.time || "",
    type: rawType,
    direction: typeText === "1" ? "进入" : typeText === "2" ? "离开" : "",
    channel:
      item?.channelName || item?.deviceName || item?.doorName || item?.channel || "",
    temperature: item?.temperature ?? null,
    overTemperature: item?.overTemperature ?? null,
    temperatureStat: item?.temperatureStat ?? null,
    source
  };
}

async function queryEvoRecords(date) {
  let session;
  try {
    session = await readSecretJson(SESSION_FILE);
  } catch {
    throw new EvoAuthError();
  }
  if (!session?.token) throw new EvoAuthError();
  const baseUrl = session.baseUrl;
  if (!baseUrl) throw new Error("门禁会话缺少服务器地址，请重新登录");
  const insecureTls = Boolean(session.insecureTls);
  const versions = session.versions || {};
  let personId =
    session.personId || session.vars?.personId || session.user?.personId || "";
  if (!personId) {
    const ermVersion = versions["evo-erm"] || versions["evo-edu-erm"];
    if (ermVersion) {
      const person = await getEvoPerson(baseUrl, ermVersion, session.token, { insecureTls });
      personId = person.personId ?? person.id ?? "";
    }
  }
  if (!personId) throw new Error("门禁账号没有返回人员 ID，无法查询通行记录");

  const targets = [];
  const fasVersion = versions["evo-edu-fas"];
  if (fasVersion) {
    targets.push({
      source: "fas",
      path: `/evo-apigw/evo-edu-fas/${encodeURIComponent(
        fasVersion
      )}/recognition-record/inout/list`
    });
  }
  const gasVersion = versions["evo-edu-gas"];
  if (gasVersion) {
    targets.push({
      source: "gas",
      path: `/evo-apigw/evo-edu-gas/${encodeURIComponent(
        gasVersion
      )}/event-record/event/list`
    });
  }
  if (!targets.length) throw new Error("门禁服务器没有返回通行记录模块版本");

  const records = [];
  const seen = new Set();
  const sources = [];
  const errors = [];
  for (const target of targets) {
    try {
      const raw = await requestEvoJson(baseUrl, target.path, {
        token: session.token,
        query: { date, personId },
        insecureTls
      });
      const data = unwrapEvoData(raw);
      const items = extractEvoRecordArray(data);
      sources.push({ source: target.source, count: items.length });
      for (const item of items) {
        const record = normalizeEvoRecord(item, target.source);
        const key = `${record.time}|${record.type}|${record.channel}`;
        if (seen.has(key)) continue;
        seen.add(key);
        records.push(record);
      }
    } catch (error) {
      if (error.code === "EVO_AUTH") throw error;
      errors.push({ source: target.source, message: error.message });
    }
  }
  records.sort((a, b) => String(b.time || "").localeCompare(String(a.time || "")));
  return { date, records, sources, errors };
}

export async function getEvoRecords({ date } = {}) {
  const useDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))
    ? String(date)
    : defaultEvoDate();
  try {
    return await queryEvoRecords(useDate);
  } catch (error) {
    if (error.code !== "EVO_AUTH") throw error;
    let credentials;
    try {
      credentials = await readSecretJson(CREDENTIALS_FILE);
    } catch {
      credentials = null;
    }
    if (!credentials?.username || !credentials?.password) throw error;
    await loginEvo({
      server: credentials.server,
      username: credentials.username,
      password: credentials.password,
      insecureTls: Boolean(credentials.insecureTls)
    });
    return await queryEvoRecords(useDate);
  }
}
