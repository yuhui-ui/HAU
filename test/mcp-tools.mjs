import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadProfile } from "../src/config.js";
import { createMockServer } from "./mock-server.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = createMockServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "class-grabber-mcp-test-"));

function textOf(result) {
  const item = (result.content || []).find((entry) => entry.type === "text");
  if (!item) throw new Error("MCP 工具没有返回 text 内容");
  return item.text;
}

let client;
try {
  const loaded = await loadProfile();
  const profile = structuredClone(loaded.profile);
  profile.baseUrl = `http://127.0.0.1:${port}`;
  const profilePath = path.join(tempDir, "profile.json");
  await fs.writeFile(profilePath, JSON.stringify(profile, null, 2), "utf8");

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(projectRoot, "src", "index.js")],
    cwd: projectRoot,
    env: { ...process.env, CLASS_GRABBER_PROFILE: profilePath },
    stderr: "inherit"
  });
  client = new Client({ name: "class-grabber-smoke", version: "1.0.0" });
  await client.connect(transport);

  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name);
  for (const required of [
    "session_status",
    "list_courses",
    "check_course",
    "grab_course",
    "start_monitor",
    "stop_monitor",
    "monitor_status",
    "run_action",
    "read_page",
    "browser_login"
  ]) {
    assert.ok(names.includes(required), `缺少工具 ${required}`);
  }

  const status = JSON.parse(textOf(await client.callTool({ name: "session_status", arguments: {} })));
  assert.equal(status.baseUrl, profile.baseUrl);
  assert.equal(status.cookieCount, 1);

  const listed = JSON.parse(
    textOf(await client.callTool({ name: "list_courses", arguments: { limit: 10 } }))
  );
  assert.equal(listed.success, true);
  assert.ok(listed.items.length >= 4);

  const grabbed = JSON.parse(
    textOf(
      await client.callTool({
        name: "grab_course",
        arguments: { courseId: "1005", sectionId: "02" }
      })
    )
  );
  assert.equal(grabbed.success, true);
  assert.equal(grabbed.verified, true);

  const page = JSON.parse(
    textOf(await client.callTool({ name: "read_page", arguments: { url: "/api/health" } }))
  );
  assert.equal(page.json.ok, true);

  const started = JSON.parse(
    textOf(
      await client.callTool({
        name: "start_monitor",
        arguments: {
          targets: [{ courseId: "1001", sectionId: "01" }],
          maxRounds: 1,
          intervalMs: 200
        }
      })
    )
  );
  assert.equal(started.started, true);
  const stopped = JSON.parse(textOf(await client.callTool({ name: "stop_monitor", arguments: {} })));
  assert.equal(stopped.stopped, true);

  console.log(
    JSON.stringify(
      {
        ok: true,
        toolCount: names.length,
        tools: names,
        listCount: listed.items.length,
        grabbed: { courseId: "1005", verified: grabbed.verified },
        readPageHealth: page.json.ok
      },
      null,
      2
    )
  );
} finally {
  if (client) await client.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(tempDir, { recursive: true, force: true });
}
