import fs from "node:fs/promises";
import path from "node:path";
import {
  extractItems,
  getByPath,
  looksLikeHtml,
  matchCondition,
  parseMaybeJson,
  renderString,
  renderValue,
  toArray,
  truncate
} from "./util.js";
import { normalizeItems } from "./actions.js";
import { parsePage } from "./page.js";
import { encryptSecretText, parseSecretText } from "./secrets.js";

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
    this.code = "CONFIG";
  }
}

export class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuthError";
    this.code = "AUTH_EXPIRED";
  }
}

export class HttpError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = "HttpError";
    this.code = info.code || "HTTP";
    this.status = info.status;
    this.url = info.url;
    this.body = info.body;
  }
}

function normalizeDomain(domain, fallbackHost) {
  const value = String(domain || fallbackHost || "").trim().toLowerCase().replace(/^\./, "");
  return value;
}

function normalizeExpires(cookie) {
  if (cookie.maxAge !== undefined && cookie.maxAge !== null && cookie.maxAge !== "") {
    const seconds = Number(cookie.maxAge);
    if (!Number.isNaN(seconds)) return Date.now() + seconds * 1000;
  }
  const raw = cookie.expires;
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw === "number") {
    if (raw <= 0) return null;
    return raw > 1e12 ? raw : raw * 1000;
  }
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : parsed;
}

function isCookieAttribute(key) {
  return [
    "path",
    "domain",
    "expires",
    "max-age",
    "secure",
    "httponly",
    "samesite",
    "priority",
    "partitioned"
  ].includes(String(key).toLowerCase());
}

function getSetCookieHeaders(headers) {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const raw = headers.get("set-cookie");
  if (!raw) return [];
  return raw.split(/,(?=\s*[^;,=]+=)/);
}

export class CookieJar {
  constructor(cookies = []) {
    this.cookies = [];
    this.setCookies(cookies);
  }

  setCookies(cookies = []) {
    this.cookies = [];
    for (const cookie of toArray(cookies)) {
      if (cookie && cookie.name) this.setCookie(cookie);
    }
  }

  setCookie(cookie) {
    if (!cookie || !cookie.name) return;
    const name = String(cookie.name);
    const value = cookie.value === undefined ? "" : String(cookie.value);
    const domain = normalizeDomain(cookie.domain, cookie.host);
    const cookiePath = cookie.path || "/";
    const expires = normalizeExpires(cookie);
    const normalized = {
      name,
      value,
      domain,
      path: cookiePath,
      expires,
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly),
      sameSite: cookie.sameSite || null
    };
    const index = this.cookies.findIndex(
      (item) => item.name === name && item.domain === domain && item.path === cookiePath
    );
    if (expires !== null && expires <= Date.now()) {
      if (index !== -1) this.cookies.splice(index, 1);
      return;
    }
    if (index !== -1) this.cookies[index] = normalized;
    else this.cookies.push(normalized);
  }

  // 既支持一整条 Cookie 请求头（a=1; b=2），也支持单条 Set-Cookie（带 Path/Domain）。
  setFromHeaderString(header, requestUrl) {
    if (!header || typeof header !== "string") return 0;
    let text = header.trim().replace(/^cookie\s*:\s*/i, "");
    if (!text) return 0;
    let url;
    try {
      url = new URL(requestUrl);
    } catch {
      url = new URL("http://localhost/");
    }
    let added = 0;
    for (const line of text.split(/\r?\n/)) {
      const parts = line.split(";").map((part) => part.trim()).filter(Boolean);
      if (parts.length === 0) continue;
      const attributes = {};
      const pairs = [];
      for (const part of parts) {
        const eq = part.indexOf("=");
        if (eq === -1) {
          if (/^secure$/i.test(part)) attributes.secure = true;
          if (/^httponly$/i.test(part)) attributes.httpOnly = true;
          continue;
        }
        const key = part.slice(0, eq).trim();
        const value = part.slice(eq + 1).trim();
        if (isCookieAttribute(key)) {
          attributes[key.toLowerCase()] = value;
        } else {
          pairs.push([key, value]);
        }
      }
      for (const [name, value] of pairs) {
        this.setCookie({
          name,
          value,
          domain: attributes.domain || url.hostname,
          path: attributes.path || "/",
          expires: attributes.expires,
          maxAge: attributes["max-age"],
          secure: attributes.secure === "true" || attributes.secure === "" || attributes.secure === true,
          httpOnly: attributes.httponly === "true" || attributes.httponly === "" || attributes.httponly === true,
          sameSite: attributes.samesite || null
        });
        added += 1;
      }
    }
    return added;
  }

  ingestSetCookie(setCookie, requestUrl) {
    const text = typeof setCookie === "string" ? setCookie.trim() : "";
    if (!text) return;
    const [pair, ...attributeParts] = text.split(";").map((part) => part.trim());
    const eq = pair.indexOf("=");
    if (eq === -1) return;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const attributes = {};
    for (const part of attributeParts) {
      const index = part.indexOf("=");
      if (index === -1) {
        if (/^secure$/i.test(part)) attributes.secure = true;
        if (/^httponly$/i.test(part)) attributes.httpOnly = true;
        continue;
      }
      attributes[part.slice(0, index).trim().toLowerCase()] = part.slice(index + 1).trim();
    }
    let url;
    try {
      url = new URL(requestUrl);
    } catch {
      url = new URL("http://localhost/");
    }
    this.setCookie({
      name,
      value,
      domain: attributes.domain || url.hostname,
      path: attributes.path || "/",
      expires: attributes.expires,
      maxAge: attributes["max-age"],
      secure: attributes.secure === true || attributes.secure === "",
      httpOnly: attributes.httponly === true || attributes.httponly === "",
      sameSite: attributes.samesite || null
    });
  }

  ingestResponse(headers, requestUrl) {
    for (const setCookie of getSetCookieHeaders(headers)) {
      this.ingestSetCookie(setCookie, requestUrl);
    }
  }

  domainMatches(hostname, domain) {
    if (!domain) return true;
    const host = hostname.toLowerCase();
    const target = domain.toLowerCase();
    return host === target || host.endsWith(`.${target}`);
  }

  pathMatches(requestPath, cookiePath) {
    if (!cookiePath || cookiePath === "/") return true;
    if (requestPath === cookiePath) return true;
    if (cookiePath.endsWith("/")) return requestPath.startsWith(cookiePath);
    return requestPath.startsWith(`${cookiePath}/`);
  }

  header(requestUrl) {
    let url;
    try {
      url = new URL(requestUrl);
    } catch {
      return "";
    }
    const now = Date.now();
    const matched = this.cookies.filter((cookie) => {
      if (cookie.expires !== null && cookie.expires <= now) return false;
      if (cookie.secure && url.protocol !== "https:") return false;
      if (!this.domainMatches(url.hostname, cookie.domain)) return false;
      return this.pathMatches(url.pathname || "/", cookie.path);
    });
    matched.sort((a, b) => (b.path || "").length - (a.path || "").length);
    return matched.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }

  getCookieValue(name, requestUrl) {
    let url;
    try {
      url = new URL(requestUrl);
    } catch {
      return undefined;
    }
    const now = Date.now();
    const found = this.cookies.find(
      (cookie) =>
        cookie.name === name &&
        (cookie.expires === null || cookie.expires > now) &&
        (!cookie.secure || url.protocol === "https:") &&
        this.domainMatches(url.hostname, cookie.domain) &&
        this.pathMatches(url.pathname || "/", cookie.path)
    );
    return found?.value;
  }

  toJSON() {
    return this.cookies.map((cookie) => ({ ...cookie }));
  }

  get size() {
    return this.cookies.length;
  }
}

const REQUEST_KEYS = [
  "method",
  "path",
  "url",
  "query",
  "headers",
  "body",
  "contentType",
  "timeoutMs",
  "redirect"
];

function mergeHeaders(sources, vars) {
  const output = {};
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || value === null) continue;
      output[key.toLowerCase()] = renderString(String(value), vars, { encode: false });
    }
  }
  return output;
}

function appendQuery(url, query, vars) {
  if (!query) return;
  for (const [key, value] of Object.entries(query)) {
    const rendered = renderValue(value, vars, { encode: false });
    if (rendered === undefined || rendered === null) continue;
    if (Array.isArray(rendered)) {
      for (const item of rendered) url.searchParams.append(key, String(item));
    } else if (typeof rendered === "object") {
      url.searchParams.set(key, JSON.stringify(rendered));
    } else {
      url.searchParams.set(key, String(rendered));
    }
  }
}

export class CourseClient {
  constructor(profile, { sessionFile } = {}) {
    this.profile = profile;
    this.sessionFile = sessionFile;
    this.initialBaseUrl = String(profile.baseUrl || "").replace(/\/+$/, "");
    this.baseUrl = this.initialBaseUrl;
    this.jar = new CookieJar();
    this.debug = process.env.CLASS_GRABBER_DEBUG === "1";
    this.defaultTimeoutMs = profile.defaults?.timeoutMs ?? 15000;
    this.sessionFingerprint = null;
    this.sessionSyncPromise = null;
    this.bearer = null;
    this.sessionMeta = null;
    this.sessionVars = null;
    this.actionCache = new Map();
  }

  async init() {
    await this.loadSession();
    this.applyProfileCookies();
    return this;
  }

  applyProfileCookies() {
    if (this.profile.auth?.cookie) {
      this.jar.setFromHeaderString(this.profile.auth.cookie, this.baseUrl);
    }
    if (Array.isArray(this.profile.auth?.cookies)) {
      for (const cookie of this.profile.auth.cookies) this.jar.setCookie(cookie);
    }
  }

  // 返回 true 表示会话文件内容发生了变化并已重新加载。
  async loadSession() {
    if (!this.sessionFile) return false;
    let text;
    try {
      text = await fs.readFile(this.sessionFile, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        if (this.sessionFingerprint !== null) {
          this.jar = new CookieJar();
          this.bearer = null;
          this.sessionMeta = null;
          this.sessionVars = null;
          this.baseUrl = this.initialBaseUrl;
          this.sessionFingerprint = null;
          this.actionCache.clear();
          return true;
        }
        return false;
      }
      console.error(`[class-grabber] 读取会话文件失败（已忽略）：${error.message}`);
      return false;
    }
    if (text === this.sessionFingerprint) return false;
    try {
      const parsed = await parseSecretText(text);
      if (!parsed || typeof parsed !== "object") return false;
      this.jar = new CookieJar();
      const cookies = Array.isArray(parsed) ? parsed : parsed.cookies;
      if (Array.isArray(cookies)) this.jar.setCookies(cookies);
      const token = parsed.token || parsed.bearer?.token;
      const sid = parsed.sid ?? parsed.bearer?.sid;
      this.bearer = token ? { token, sid } : null;
      this.sessionMeta = parsed.user ? { user: parsed.user } : null;
      this.sessionVars =
        parsed.vars && typeof parsed.vars === "object" && !Array.isArray(parsed.vars)
          ? parsed.vars
          : null;
      this.baseUrl =
        typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim().replace(/\/+$/, "")
          : this.initialBaseUrl;
      this.sessionFingerprint = text;
      this.actionCache.clear();
      return true;
    } catch (error) {
      console.error(`[class-grabber] 解析会话文件失败（已忽略）：${error.message}`);
      return false;
    }
  }

  // 账号切换脚本会改写 session 文件；每次动作前检查一次，运行中的 MCP/面板无需重启。
  async syncSession() {
    if (!this.sessionFile) return;
    if (this.sessionSyncPromise) return this.sessionSyncPromise;
    this.sessionSyncPromise = (async () => {
      const changed = await this.loadSession();
      if (changed) this.applyProfileCookies();
    })().finally(() => {
      this.sessionSyncPromise = null;
    });
    return this.sessionSyncPromise;
  }

  async saveSession() {
    if (!this.sessionFile) return;
    await fs.mkdir(path.dirname(this.sessionFile), { recursive: true });
    const session = {
      savedAt: new Date().toISOString(),
      cookies: this.jar.toJSON()
    };
    if (this.bearer?.token) {
      session.token = this.bearer.token;
      session.sid = this.bearer.sid;
    }
    if (this.sessionMeta?.user) session.user = this.sessionMeta.user;
    if (this.baseUrl && this.baseUrl !== this.initialBaseUrl) session.baseUrl = this.baseUrl;
    if (this.sessionVars) session.vars = this.sessionVars;
    const payload = await encryptSecretText(JSON.stringify(session));
    const tempFile = `${this.sessionFile}.${process.pid}.tmp`;
    await fs.writeFile(tempFile, payload, "utf8");
    await fs.rename(tempFile, this.sessionFile);
    this.sessionFingerprint = payload;
  }

  setCookieString(header) {
    return this.jar.setFromHeaderString(header, this.baseUrl);
  }

  async runAction(name, input = {}) {
    await this.syncSession();
    const action = this.profile.actions?.[name];
    if (!action) throw new ConfigError(`profile 缺少 actions.${name}`);

    const cacheTtlMs = Number(action.cacheTtlMs ?? this.profile.cacheTtlMs ?? 0);
    let cacheKey = null;
    if (cacheTtlMs > 0 && action.noCache !== true) {
      cacheKey = `${name}:${JSON.stringify(input ?? {})}`;
      const cached = this.actionCache.get(cacheKey);
      if (cached && Date.now() - cached.at < cacheTtlMs) return cached.result;
    }

    const base = {};
    for (const key of REQUEST_KEYS) {
      if (action[key] !== undefined) base[key] = action[key];
    }
    const steps = Array.isArray(action.steps)
      ? action.steps.map((step) => ({ ...base, ...step }))
      : [{ ...base, ...action }];

    const vars = {
      ...(this.profile.vars || {}),
      ...(this.sessionVars || {}),
      ...input,
      baseUrl: this.baseUrl
    };

    let lastResult;
    for (const step of steps) {
      if (!step.path && !step.url) {
        throw new ConfigError(`actions.${name} 的步骤缺少 path`);
      }
      lastResult = await this.request(step, vars);
      if (step.extract) this.extractIntoVars(step.extract, lastResult, vars);
    }

    const result = this.buildActionResult(name, action, lastResult);
    if (cacheKey && result?.success !== false) {
      this.actionCache.set(cacheKey, { at: Date.now(), result });
    }
    return result;
  }

  async request(step, vars, options = {}) {
    const method = String(step.method || "GET").toUpperCase();
    const pathTemplate = step.path ?? step.url ?? "/";
    const renderedPath = renderString(pathTemplate, vars, { encode: true });
    let url;
    try {
      url = /^https?:\/\//i.test(renderedPath)
        ? new URL(renderedPath)
        : new URL(renderedPath, `${this.baseUrl}/`);
    } catch (error) {
      throw new ConfigError(`无效的请求地址 ${pathTemplate}：${error.message}`);
    }
    appendQuery(url, step.query, vars);

    const headers = mergeHeaders(
      [
        {
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          accept: "application/json, text/plain, */*",
          "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
          referer: `${this.baseUrl}/`
        },
        this.profile.headers || {},
        this.profile.auth?.headers || {},
        step.headers || {}
      ],
      vars
    );

    const jarCookie = this.jar.header(url.toString());
    if (jarCookie) {
      headers.cookie = headers.cookie ? `${headers.cookie}; ${jarCookie}` : jarCookie;
    }
    if (this.bearer?.token && !headers.authorization) {
      const bearerValue = this.bearer.sid
        ? `${this.bearer.token}:${this.bearer.sid}`
        : this.bearer.token;
      headers.authorization = `Bearer ${bearerValue}`;
    }

    let body;
    if (step.body !== undefined && step.body !== null) {
      const contentType = String(
        step.contentType || (typeof step.body === "string" ? "raw" : "json")
      ).toLowerCase();
      const renderedBody = renderValue(step.body, vars, { encode: false });
      if (contentType === "form") {
        if (typeof renderedBody === "string") {
          body = renderedBody;
        } else {
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(renderedBody || {})) {
            if (value === undefined || value === null) continue;
            if (Array.isArray(value)) {
              for (const item of value) params.append(key, String(item));
            } else if (typeof value === "object") {
              params.append(key, JSON.stringify(value));
            } else {
              params.append(key, String(value));
            }
          }
          body = params.toString();
        }
        if (!headers["content-type"]) {
          headers["content-type"] = "application/x-www-form-urlencoded; charset=UTF-8";
        }
      } else if (contentType === "json") {
        body = typeof renderedBody === "string" ? renderedBody : JSON.stringify(renderedBody);
        if (!headers["content-type"]) headers["content-type"] = "application/json; charset=UTF-8";
      } else {
        body = typeof renderedBody === "string" ? renderedBody : String(renderedBody);
        if (!headers["content-type"]) headers["content-type"] = "text/plain; charset=UTF-8";
      }
    }

    const timeoutMs = Number(step.timeoutMs || this.defaultTimeoutMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();
    let response;
    let text;
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
        redirect: step.redirect || "follow",
        signal: controller.signal
      });
      text = await response.text();
    } catch (error) {
      if (error.name === "AbortError" || controller.signal.aborted) {
        throw new HttpError(`请求超时（${timeoutMs}ms）：${method} ${url}`, {
          code: "TIMEOUT",
          url: url.toString()
        });
      }
      throw new HttpError(`请求失败：${method} ${url}：${error.message}`, {
        code: "NETWORK",
        url: url.toString()
      });
    } finally {
      clearTimeout(timer);
    }

    this.jar.ingestResponse(response.headers, response.url || url.toString());

    const elapsedMs = Date.now() - startedAt;
    if (this.debug) {
      console.error(
        `[class-grabber] ${method} ${url.pathname}${url.search} -> ${response.status} (${elapsedMs}ms)`
      );
    }

    if (!options.allowAuthFailure && this.isAuthFailure(response, text, url)) {
      throw new AuthError(
        "登录会话已失效或请求被重定向到登录页。请重新 browser_login 或 set_cookie。"
      );
    }

    const data = parseMaybeJson(text);
    return {
      status: response.status,
      httpOk: response.ok,
      url: response.url || url.toString(),
      headers: response.headers,
      text,
      data,
      elapsedMs
    };
  }

  isAuthFailure(response, text, requestUrl) {
    const auth = this.profile.auth || {};
    if (auth.treat401AsAuthFailure && response.status === 401) return true;
    const candidates = [];
    if (response.url) candidates.push(response.url);
    const location = response.headers.get("location");
    if (location) {
      try {
        candidates.push(new URL(location, response.url || requestUrl).toString());
      } catch {
        candidates.push(location);
      }
    }
    if (auth.loginUrlPattern) {
      let regex;
      try {
        regex = new RegExp(auth.loginUrlPattern, "i");
      } catch {
        regex = null;
      }
      if (regex && candidates.some((candidate) => regex.test(candidate))) return true;
    }
    for (const pattern of toArray(auth.sessionExpiredPatterns)) {
      try {
        if (new RegExp(pattern, "i").test(text || "")) return true;
      } catch {
        // 无效正则忽略，避免因为 profile 小错误中断请求。
      }
    }
    if (
      auth.detectHtmlLogin !== false &&
      looksLikeHtml(text) &&
      /type\s*=\s*["']password["']/i.test(text)
    ) {
      return true;
    }
    return false;
  }

  extractIntoVars(extract, result, vars) {
    for (const [name, spec] of Object.entries(extract || {})) {
      const value = this.extractValue(spec, result);
      if (value === undefined || value === null || value === "") {
        if (spec && typeof spec === "object" && spec.required === false) continue;
        throw new ConfigError(
          `无法从 actions 响应中提取变量 ${name}。响应片段：${truncate(result.text, 500)}`
        );
      }
      vars[name] = value;
    }
  }

  extractValue(spec, result) {
    if (typeof spec === "string") return getByPath(result.data, spec);
    if (!spec || typeof spec !== "object") return undefined;
    const from = spec.from || (spec.regex ? "text" : "json");
    if (from === "json") return getByPath(result.data, spec.path ?? spec.name ?? "");
    if (from === "text") {
      const pattern = spec.regex ?? spec.pattern;
      if (!pattern) return undefined;
      const match = String(result.text || "").match(new RegExp(pattern, spec.flags || ""));
      if (!match) return undefined;
      const group = spec.group ?? (match.length > 1 ? 1 : 0);
      return match[group];
    }
    if (from === "header") return result.headers.get(spec.name);
    if (from === "cookie") return this.jar.getCookieValue(spec.name, result.url);
    if (from === "status") return result.status;
    if (from === "url") return result.url;
    return undefined;
  }

  conditionValue(condition, result) {
    if (condition.from === "header") return result.headers.get(condition.name);
    if (condition.from === "cookie") return this.jar.getCookieValue(condition.name, result.url);
    if (condition.from === "status") return result.status;
    if (condition.from === "url") return result.url;
    if (condition.from === "text") return result.text;
    const path = condition.path;
    if (path === undefined || path === null || path === "") {
      return condition.from === "json" ? result.data : result.data;
    }
    return getByPath(result.data, path);
  }

  testCondition(condition, result) {
    const { path: _path, from: _from, name: _name, ...operators } = condition || {};
    const value = this.conditionValue(condition || {}, result);
    if (Object.keys(operators).length === 0) return matchCondition(value, { truthy: true });
    return matchCondition(value, operators);
  }

  extractHtmlTableItems(result, config = {}) {
    const page = parsePage(result.text || "", result.url);
    const tables = page.tables || [];
    const tableIndex = Number.isInteger(config.tableIndex) ? config.tableIndex : 0;
    const table = tables[tableIndex];
    if (!table || table.length === 0) return [];

    const headerRowIndex = Number.isInteger(Number(config.headerRow))
      ? Math.max(0, Number(config.headerRow))
      : 0;
    const headerRow = table[headerRowIndex] || [];
    let headers;
    if (Array.isArray(config.headers)) {
      headers = config.headers.map(String);
    } else if (config.useHeaderKeys === false) {
      headers = headerRow.map((_, index) => `col${index}`);
    } else {
      headers = headerRow.map((value, index) => value || `col${index}`);
    }

    const firstDataRow = Number.isInteger(Number(config.firstDataRow))
      ? Number(config.firstDataRow)
      : headerRowIndex + 1;
    const rows = [];
    for (let rowIndex = firstDataRow; rowIndex < table.length; rowIndex += 1) {
      const cells = table[rowIndex] || [];
      if (cells.length === 0) continue;
      if (config.skipShortRows !== false && cells.length < Math.min(headers.length, 2)) continue;
      const row = {};
      for (let column = 0; column < headers.length; column += 1) {
        row[headers[column]] = cells[column] ?? "";
      }
      for (let column = headers.length; column < cells.length; column += 1) {
        row[`col${column}`] = cells[column];
      }
      if (Object.values(row).every((value) => value === "" || value === undefined)) continue;
      rows.push(row);
    }
    return rows;
  }

  extractHtmlBlockItems(result, config = {}) {
    const text = result.text || "";
    if (!config.pattern) return [];
    let blockRegex;
    try {
      blockRegex = new RegExp(config.pattern, config.flags || "gi");
    } catch {
      return [];
    }
    const fieldPatterns = config.fields || {};
    const items = [];
    for (const match of text.matchAll(blockRegex)) {
      const block = match[0];
      if (!block) continue;
      const row = {};
      for (const [key, pattern] of Object.entries(fieldPatterns)) {
        try {
          const fieldMatch = block.match(new RegExp(pattern, config.fieldFlags || "i"));
          row[key] = fieldMatch
            ? fieldMatch[1] !== undefined
              ? fieldMatch[1]
              : fieldMatch[0]
            : "";
        } catch {
          row[key] = "";
        }
      }
      if (Object.values(row).some((value) => value !== "")) items.push(row);
    }
    return items;
  }

  buildActionResult(name, action, result) {
    const responseConfig = action.response || {};
    let items = [];
    if (responseConfig.htmlText) {
      const page = parsePage(result.text || "", result.url);
      const raw = {
        title: page.title,
        text: page.text,
        links: page.links,
        tables: page.tables
      };
      items = normalizeItems([raw], responseConfig.fields || { title: "title", text: "text" });
    } else if (responseConfig.htmlBlocks) {
      items = this.extractHtmlBlockItems(result, responseConfig.htmlBlocks);
      const fields = responseConfig.fields;
      if (fields && typeof fields === "object" && Object.keys(fields).length > 0) {
        items = normalizeItems(items, fields);
      } else {
        const identity = {};
        for (const item of items) {
          for (const key of Object.keys(item)) identity[key] = key;
        }
        items = normalizeItems(items, identity);
      }
    } else if (responseConfig.htmlTable) {
      items = this.extractHtmlTableItems(result, responseConfig.htmlTable);
      const fields = responseConfig.fields;
      if (fields && typeof fields === "object" && Object.keys(fields).length > 0) {
        items = normalizeItems(items, fields);
      } else {
        const identity = {};
        for (const item of items) {
          for (const key of Object.keys(item)) identity[key] = key;
        }
        items = normalizeItems(items, identity);
      }
    } else if (responseConfig.itemsMap) {
      const mapConfig = responseConfig.itemsMap === true ? {} : responseConfig.itemsMap;
      const rawValue = getByPath(result.data, mapConfig.path ?? "data");
      const keyName = mapConfig.keyName || "value";
      const valueName = mapConfig.valueName || "name";
      if (rawValue && typeof rawValue === "object" && !Array.isArray(rawValue)) {
        items = Object.entries(rawValue).map(([key, value]) => ({
          [keyName]: key,
          [valueName]: value
        }));
      }
      items = normalizeItems(items, responseConfig.fields || {});
    } else if (responseConfig.itemsPath !== undefined) {
      const paths = Array.isArray(responseConfig.itemsPath)
        ? responseConfig.itemsPath
        : [responseConfig.itemsPath];
      let value;
      for (const candidate of paths) {
        value = getByPath(result.data, candidate);
        if (Array.isArray(value) || (value && typeof value === "object")) break;
      }
      if (Array.isArray(value)) items = value;
      else if (value && typeof value === "object") items = [value];
      items = normalizeItems(items, responseConfig.fields || this.profile.fields || {});
    } else {
      items = extractItems(result.data);
      items = normalizeItems(items, responseConfig.fields || this.profile.fields || {});
    }

    let success = result.httpOk;
    let successDetermined = false;
    if (responseConfig.success !== undefined) {
      const conditions = toArray(responseConfig.success);
      success = conditions.every((condition) => this.testCondition(condition, result));
      successDetermined = true;
    }

    const message = this.extractMessage(result, responseConfig);
    const patterns = responseConfig.alreadyPatterns || this.profile.alreadyPatterns || [];
    const haystack = `${message || ""}\n${result.text || ""}`;
    let alreadyEnrolled = false;
    for (const pattern of toArray(patterns)) {
      try {
        if (new RegExp(pattern, "i").test(haystack)) {
          alreadyEnrolled = true;
          break;
        }
      } catch {
        // 忽略无效正则。
      }
    }
    if (alreadyEnrolled) {
      success = true;
      successDetermined = true;
    }

    return {
      action: name,
      success,
      successDetermined,
      alreadyEnrolled,
      httpOk: result.httpOk,
      status: result.status,
      url: result.url,
      message,
      items,
      rawText: result.text
    };
  }

  extractMessage(result, responseConfig = {}) {
    const data = result.data;
    const candidates = [];
    for (const path of toArray(responseConfig.messagePath || responseConfig.message)) {
      if (typeof path !== "string") continue;
      const value = getByPath(data, path);
      if (value !== undefined && value !== null && value !== "") candidates.push(value);
    }
    if (data && typeof data === "object") {
      for (const key of ["msg", "message", "errmsg", "errMsg", "info", "error", "retMsg"]) {
        if (data[key] !== undefined && data[key] !== null && data[key] !== "") {
          candidates.push(data[key]);
        }
      }
    }
    if (typeof data === "string" && data.trim() !== "") candidates.push(data);
    if (candidates.length === 0) {
      if (!result.httpOk) return `HTTP ${result.status}`;
      if (!result.data && result.text) {
        if (looksLikeHtml(result.text)) {
          const title = parsePage(result.text, result.url).title;
          if (title) return title;
        }
        return truncate(result.text, 500);
      }
    }
    return truncate(candidates[0], 1000);
  }
}
