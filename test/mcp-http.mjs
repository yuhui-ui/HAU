import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttpMcp } from "../src/http-mcp.js";

process.env.MCP_HTTP_TOKEN = "test-http-token";
process.env.MCP_HTTP_HOST = "127.0.0.1";
process.env.MCP_HTTP_PORT = "0";

function createServer() {
  const server = new McpServer({ name: "mcp-http-test", version: "1.0.0" });
  server.tool("ping", "test ping", {}, async () => ({
    content: [{ type: "text", text: "pong" }]
  }));
  return server;
}

const { httpServer, port } = await startHttpMcp(createServer, { profileName: "test" });
const url = new URL(`http://127.0.0.1:${port}/mcp`);

async function connect() {
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: "Bearer test-http-token" } }
  });
  const client = new Client({ name: "mcp-http-test-client", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

try {
  const unauthorized = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }
    })
  });
  if (unauthorized.status !== 401) throw new Error("HTTP MCP should reject missing token");

  for (let index = 0; index < 2; index += 1) {
    const client = await connect();
    const tools = await client.listTools();
    if (tools.tools.length !== 1) throw new Error("HTTP MCP tool count mismatch");
    const result = await client.callTool({ name: "ping", arguments: {} });
    if (result.content?.[0]?.text !== "pong") throw new Error("HTTP MCP ping mismatch");
    await client.close();
  }
  console.log({ ok: true, port, sessions: 2 });
} finally {
  httpServer.close();
}
