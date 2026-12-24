import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { verifyEnrollment } from "../src/actions.js";
import { loadProfile } from "../src/config.js";
import { CourseClient } from "../src/http.js";
import { MonitorManager } from "../src/monitor.js";
import { sleep } from "../src/util.js";
import { createMockServer } from "./mock-server.js";

async function waitFor(predicate, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await sleep(100);
  }
  throw new Error("等待条件超时");
}

const server = createMockServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "class-grabber-smoke-"));

try {
  const loaded = await loadProfile();
  const profile = structuredClone(loaded.profile);
  profile.baseUrl = `http://127.0.0.1:${port}`;
  profile.defaults.intervalMs = 200;
  profile.defaults.jitterMs = 0;

  const sessionFile = path.join(tempDir, "session.json");
  const client = new CourseClient(profile, { sessionFile });
  await client.init();

  const list = await client.runAction("list", { keyword: "" });
  assert.equal(list.success, true);
  assert.ok(list.items.length >= 4);
  const course1002 = list.items.find((item) => String(item.id) === "1002");
  assert.equal(course1002.remaining, 0);

  const target = { courseId: "1003", sectionId: "01" };
  const grab = await client.runAction("grab", target);
  assert.equal(grab.success, true, "选课接口应返回成功");
  assert.equal(await verifyEnrollment(client, profile, target, { attempts: 1 }), true);

  const enrolled = await client.runAction("list_enrolled", {});
  assert.ok(enrolled.items.some((item) => String(item.id) === "1003"));

  const drop = await client.runAction("drop", target);
  assert.equal(drop.success, true);
  const afterDrop = await client.runAction("list_enrolled", {});
  assert.ok(!afterDrop.items.some((item) => String(item.id) === "1003"));

  const manager = new MonitorManager({
    getClient: () => client,
    getProfile: () => profile
  });
  manager.start({
    targets: [{ courseId: "1001", sectionId: "01" }],
    strategy: "poll",
    intervalMs: 150,
    jitterMs: 0,
    verify: true
  });
  const successSnapshot = await waitFor(() => {
    const snapshot = manager.snapshot();
    if (snapshot.successes.length > 0) return snapshot;
    if (!snapshot.running) throw new Error(`监控提前结束：${snapshot.lastError || snapshot.stopReason}`);
    return null;
  });
  assert.ok(successSnapshot.successes.some((key) => key.includes("1001")));
  assert.equal(successSnapshot.successes.length, 1);
  await manager.stop();

  // 满员课程在 poll 策略下应只检查不尝试。
  manager.start({
    targets: [{ courseId: "1004", sectionId: "01" }],
    strategy: "poll",
    intervalMs: 120,
    jitterMs: 0,
    maxRounds: 2,
    verify: true
  });
  await waitFor(() => {
    const snapshot = manager.snapshot();
    return snapshot.running === false ? snapshot : null;
  });
  const fullSnapshot = manager.snapshot();
  assert.equal(fullSnapshot.attempts, 0);
  assert.equal(fullSnapshot.stopReason, "maxRounds");

  // 没有会话时，mock 返回未登录错误，MCP 层会把它作为可读消息返回。
  const noAuthProfile = structuredClone(profile);
  noAuthProfile.auth.cookie = "";
  const noAuthClient = new CourseClient(noAuthProfile, {
    sessionFile: path.join(tempDir, "none.json")
  });
  await noAuthClient.init();
  const denied = await noAuthClient.runAction("list", { keyword: "" });
  assert.equal(denied.success, false);
  assert.match(String(denied.message), /登录/);

  console.log(
    JSON.stringify(
      {
        ok: true,
        port,
        listCount: list.items.length,
        monitor: {
          successes: successSnapshot.successes,
          rounds: successSnapshot.rounds,
          attempts: successSnapshot.attempts
        },
        fullCourse: {
          attempts: fullSnapshot.attempts,
          stopReason: fullSnapshot.stopReason
        }
      },
      null,
      2
    )
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(tempDir, { recursive: true, force: true });
}
