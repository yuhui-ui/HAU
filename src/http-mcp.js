import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PROJECT_ROOT } from "./config.js";

const TOKEN_FILE = path.join(PROJECT_ROOT, "data", "mcp-http-token");
const MAX_BODY = 2 * 1024 * 1024;

function getOrCreateToken() {
  const fromEnv = String(process.env.MCP_HTTP_TOKEN || "").trim();
  if (fromEnv) return { token: fromEnv, tokenFile: null };
  try {
    const existing = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (existing) return { token: existing, tokenFile: TOKEN_FILE };
  } catch {
    // 第一次启动时生成。
  }
  const token = crypto.randomBytes(32).toString("hex");
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  fs.writeFileSync(TOKEN_FILE, token, { encoding: "utf8", mode: 0o600 });
  return { token, tokenFile: TOKEN_FILE };
}

function tokenFromRequest(req) {
  const authorization = String(req.headers.authorization || "");
  if (/^bearer\s+/i.test(authorization)) return authorization.replace(/^bearer\s+/i, "").trim();
  const header = req.headers["x-mcp-token"];
  if (header) return String(header).trim();
  try {
    const url = new URL(req.url || "/", "http://localhost");
    return String(url.searchParams.get("token") || "").trim();
  } catch {
    return "";
  }
}

function sameToken(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sendJson(res, status, value) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("请求体过大"), { statusCode: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("请求 JSON 无效"), { statusCode: 400 });
  }
}

function requestInitializes(body) {
  const messages = Array.isArray(body) ? body : [body];
  return messages.some((message) => message && message.method === "initialize");
}

/**
 * 启动手机端 / 远程 MCP 使用的 StreamableHTTP 入口。
 *
 * 每个 MCP 会话单独创建 transport 和 McpServer，因此手机 AI 断开后可以重新连接。
 * 默认只监听 127.0.0.1；远程访问请显式设置 MCP_HTTP_HOST=0.0.0.0 并通过
 * Tailscale / HTTPS 隧道暴露，不要直接开放公网。
 */
export async function startHttpMcp(createServer, { profileName = "" } = {}) {
  const host = String(process.env.MCP_HTTP_HOST || "127.0.0.1");
  const port = Number(process.env.MCP_HTTP_PORT || 8790);
  const { token, tokenFile } = getOrCreateToken();
  const sessions = new Map();

  async function createSession() {
    let record;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sessionId) => {
        if (record) sessions.set(sessionId, record);
      }
    });
    const server = createServer();
    record = { transport, server };
    transport.onclose = () => {
      if (record.transport.sessionId) sessions.delete(record.transport.sessionId);
    };
    await server.connect(transport);
    return record;
  }

  const httpServer = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    } catch {
      sendJson(res, 400, { error: "bad url" });
      return;
    }

    if (url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        name: "class-grabber-mcp",
        transport: "streamable-http",
        profile: profileName,
        auth: "bearer",
        sessions: sessions.size
      });
      return;
    }

    if (url.pathname !== "/mcp" && url.pathname !== "/mcp/") {
      sendJson(res, 404, { error: "not found" });
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "authorization, content-type, mcp-session-id, mcp-protocol-version, x-mcp-token"
    );
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Expose-Headers", "mcp-session-id, mcp-protocol-version");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (!sameToken(tokenFromRequest(req), token)) {
      sendJson(res, 401, { error: "需要有效的 MCP token" });
      return;
    }

    const sessionId = String(req.headers["mcp-session-id"] || "").trim();
    try {
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        let session = sessionId ? sessions.get(sessionId) : undefined;
        const newSession = !session;
        if (!session) {
          if (!requestInitializes(body)) {
            sendJson(res, sessionId ? 404 : 400, {
              error: sessionId ? "MCP session 不存在" : "缺少 MCP session，请先 initialize"
            });
            return;
          }
          session = await createSession();
        }
        await session.transport.handleRequest(req, res, body);
        if (newSession && session.transport.sessionId) {
          sessions.set(session.transport.sessionId, session);
        }
        return;
      }

      if (req.method === "GET" || req.method === "DELETE") {
        const session = sessionId ? sessions.get(sessionId) : undefined;
        if (!session) {
          sendJson(res, sessionId ? 404 : 400, {
            error: sessionId ? "MCP session 不存在" : "缺少 MCP session"
          });
          return;
        }
        await session.transport.handleRequest(req, res);
        if (req.method === "DELETE") sessions.delete(sessionId);
        return;
      }

      sendJson(res, 405, { error: "method not allowed" });
    } catch (error) {
      console.error("[mcp-http] request failed:", error?.stack || error?.message || error);
      if (!res.headersSent) {
        sendJson(res, error.statusCode || 500, { error: error.message || "请求失败" });
      } else {
        res.end();
      }
    }
  });

  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, resolve);
  });

  const actualPort = httpServer.address()?.port || port;
  console.error(
    `[mcp-http] profile=${profileName || "unknown"} 监听 http://${host}:${actualPort}/mcp（Token 鉴权）`
  );
  if (tokenFile) console.error(`[mcp-http] token 文件：${tokenFile}`);
  else console.error("[mcp-http] token 来自 MCP_HTTP_TOKEN 环境变量");

  return { httpServer, tokenFile, port: actualPort, host };
}
