import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});

const requests = [];
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {}
  requests.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
  const json = (value, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/evo-apigw/evo-brm/version") {
    return json({ success: true, data: { version: "v1" } });
  }
  if (url.pathname === "/evo-apigw/evo-brm/v1/config/get-version") {
    return json({
      success: true,
      data: {
        versionInfo: [
          { systemName: "evo-oauth", version: "v1" },
          { systemName: "evo-erm", version: "v1" },
          { systemName: "evo-edu-fas", version: "v1" },
          { systemName: "evo-edu-gas", version: "v1" }
        ]
      }
    });
  }
  if (url.pathname === "/evo-apigw/evo-oauth/v1/oauth/public-key") {
    return json({ success: true, data: { publicKey } });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/login" && req.method === "POST") {
    let password = "";
    try {
      password = crypto
        .privateDecrypt(
          { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING },
          Buffer.from(body.password || "", "base64")
        )
        .toString("utf8");
    } catch {
      return json({ success: false, code: "login.failed", message: "RSA 解密失败" });
    }
    if (body.phone !== "test" || password !== "pass123") {
      return json({ success: false, code: "login.failed", message: "账号或密码错误" });
    }
    return json({
      success: true,
      data: { access_token: "test-token", refresh_token: "test-refresh", userId: "123" }
    });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/person/permission") {
    if (String(req.headers.authorization || "").toLowerCase() !== "bearer test-token") {
      return json({ success: false, code: "27001007", message: "登录已失效" }, 401);
    }
    return json({
      success: true,
      data: { personId: "123", name: "测试学生", code: "20260001", personType: "6" }
    });
  }
  if (url.pathname === "/evo-apigw/evo-edu-fas/v1/recognition-record/inout/list") {
    if (String(req.headers.authorization || "").toLowerCase() !== "bearer test-token") {
      return json({ success: false, code: "27001007", message: "登录已失效" }, 401);
    }
    return json({
      success: true,
      data: {
        value: [
          {
            eventTime: "2026-12-24 08:01:00",
            inoutType: 1,
            channelName: "南门",
            temperature: "36.5"
          }
        ]
      }
    });
  }
  if (url.pathname === "/evo-apigw/evo-edu-gas/v1/event-record/event/list") {
    if (String(req.headers.authorization || "").toLowerCase() !== "bearer test-token") {
      return json({ success: false, code: "27001007", message: "登录已失效" }, 401);
    }
    return json({
      success: true,
      data: {
        eventRecord: [
          {
            eventTime: "2026-12-24 18:02:00",
            eventType: 2,
            deviceName: "北门",
            temperature: "36.4"
          }
        ]
      }
    });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/approval/leave/type") {
    return json({ success: true, data: { 1: "事假", 2: "病假" } });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/approval/leave/info" && req.method === "GET") {
    return json({
      success: true,
      data: {
        list: [
          {
            id: "leave-1",
            approvalId: "leave-1",
            personName: "测试学生",
            leaveType: 1,
            applyTime: "2026-12-24 09:00:00",
            leaveStartTime: "2026-12-24 10:00:00",
            leaveEndTime: "2026-12-24 12:00:00",
            approvalStat: 5,
            reason: "家里有事"
          }
        ],
        pages: 1,
        total: 1
      }
    });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/approval/leave" && req.method === "POST") {
    return json({ success: true, data: { value: "leave-2" } });
  }
  if (
    url.pathname.startsWith("/evo-apigw/evo-erm/v1/approval/leave/detail/") &&
    req.method === "GET"
  ) {
    return json({
      success: true,
      data: {
        id: "leave-1",
        approvalId: "leave-1",
        personId: "123",
        proposerId: "123",
        personName: "测试学生",
        personCode: "20260001",
        leaveType: 1,
        applyTime: "2026-12-24 09:00:00",
        leaveStartTime: "2026-12-24 10:00:00",
        leaveEndTime: "2026-12-24 12:00:00",
        approvalStat: 5,
        approvalPowerList: [{ id: "456", name: "审批老师" }],
        reason: "家里有事"
      }
    });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/approval/leave/info" && req.method === "PUT") {
    return json({ success: true, data: { value: "leave-1" } });
  }
  if (
    /^\/evo-apigw\/evo-erm\/v1\/approval\/[^/]+$/.test(url.pathname) &&
    req.method === "PUT"
  ) {
    return json({ success: true, data: {} });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/approval/photo/upload" && req.method === "POST") {
    return json({ success: true, data: [{ ossUrl: "https://example.test/photo.jpg" }] });
  }
  if (url.pathname === "/evo-apigw/evo-erm/v1/approval/change/recall" && req.method === "POST") {
    return json({ success: true, data: {} });
  }
  return json({ success: false, code: "not_found", message: "not found" }, 404);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const tempDir = path.resolve("test", ".evo-temp");
process.env.CLASS_GRABBER_EVO_DIR = tempDir;
await fs.rm(tempDir, { recursive: true, force: true });

const evo = await import("../src/evo.js");
try {
  const status = await evo.loginEvo({
    server: "http://127.0.0.1",
    port,
    username: "test",
    password: "pass123"
  });
  console.log("login", JSON.stringify(status));
  const records = await evo.getEvoRecords({ date: "2026-12-24" });
  console.log("records", JSON.stringify(records));
  const session = await evo.getEvoStatus();
  console.log("status", JSON.stringify(session));
  const { loadProfile } = await import("../src/config.js");
  const { CourseClient } = await import("../src/http.js");
  const loaded = await loadProfile("profiles/hau-evo.json");
  const client = new CourseClient(loaded.profile, {
    sessionFile: path.join(tempDir, "hau-evo-session.json")
  });
  await client.init();
  // 模拟登录脚本写入的会话：baseUrl 和 vars 应覆盖 profile 占位值。
  const action = await client.runAction("inout_list_fas", { date: "2026-12-24" });
  console.log("client baseUrl", client.baseUrl);
  console.log("client items", JSON.stringify(action.items));
  const person = await client.runAction("person");
  console.log("client person", JSON.stringify(person.items));
  const leaveTypes = await evo.getEvoLeaveTypes();
  const leaveList = await evo.getEvoLeaveList({ queryFlag: 1 });
  const leaveApply = await evo.applyEvoLeave({
    leaveType: 1,
    startTime: "2026-12-24 10:00",
    endTime: "2026-12-24 12:00",
    reason: "测试请假"
  });
  const leaveCancel = await evo.cancelEvoLeave({ approvalId: "leave-1" });
  const leaveDetail = await evo.getEvoLeaveDetail({ approvalId: "leave-1" });
  const leaveUpdate = await evo.updateEvoLeave({
    approvalId: "leave-1",
    leaveType: 2,
    startTime: "2026-12-24 11:00",
    endTime: "2026-12-24 13:00",
    reason: "修改请假"
  });
  const leaveApprove = await evo.approveEvoLeave({ approvalId: "leave-1", decision: 1 });
  const leavePhoto = await evo.uploadEvoLeavePhoto({
    name: "test.jpg",
    type: "image/jpeg",
    data: Buffer.from("test-photo").toString("base64")
  });
  console.log("leave types", JSON.stringify(leaveTypes.types));
  console.log("leave list", JSON.stringify(leaveList));
  console.log("leave apply", JSON.stringify(leaveApply));
  console.log("leave cancel", JSON.stringify(leaveCancel));
  console.log("leave detail", JSON.stringify(leaveDetail));
  console.log("leave update", JSON.stringify(leaveUpdate));
  console.log("leave approve", JSON.stringify(leaveApprove));
  console.log("leave photo", JSON.stringify(leavePhoto));
  const clientLeaveTypes = await client.runAction("leave_types");
  const clientLeaveList = await client.runAction("leave_list");
  const clientLeaveApply = await client.runAction("leave_apply", {
    leaveType: 1,
    startTime: "2026-12-24 10:00",
    endTime: "2026-12-24 12:00",
    reason: "MCP 测试请假"
  });
  const clientLeaveCancel = await client.runAction("leave_cancel", { approvalId: "leave-1" });
  const clientLeaveDetail = await client.runAction("leave_detail", { approvalId: "leave-1" });
  const clientLeaveUpdate = await client.runAction("leave_update", {
    approvalId: "leave-1",
    leaveType: 2,
    startTime: "2026-12-24 11:00",
    endTime: "2026-12-24 13:00",
    reason: "MCP 修改请假"
  });
  const clientLeaveApprove = await client.runAction("leave_approve", {
    approvalId: "leave-1",
    decision: 1
  });
  console.log("client leave types", JSON.stringify(clientLeaveTypes.items));
  console.log("client leave list", JSON.stringify(clientLeaveList.items));
  console.log("client leave apply", JSON.stringify(clientLeaveApply.items));
  console.log("client leave cancel", JSON.stringify(clientLeaveCancel.items));
  console.log("client leave detail", JSON.stringify(clientLeaveDetail.items));
  console.log("client leave update", JSON.stringify(clientLeaveUpdate.items));
  console.log("client leave approve", JSON.stringify(clientLeaveApprove.items));
  // 模拟 token 失效后自动用保存的凭据重新登录。
  const { readSecretJson, writeSecretJson } = await import("../src/secrets.js");
  const sessionFile = path.join(tempDir, "hau-evo-session.json");
  const sessionData = await readSecretJson(sessionFile);
  sessionData.token = "expired-token";
  await writeSecretJson(sessionFile, sessionData);
  const refreshed = await evo.getEvoRecords({ date: "2026-12-24" });
  console.log("refreshed records", refreshed.records.length, "requests", requests.length);
  if (refreshed.records.length !== 2) throw new Error("auth refresh record count mismatch");
  console.log("request count", requests.length);
  if (status.user?.personId !== "123") throw new Error("personId mismatch");
  if (records.records.length !== 2) throw new Error("record count mismatch");
  if (client.baseUrl !== `http://127.0.0.1:${port}`) throw new Error("baseUrl not restored");
  if (action.items.length !== 1) throw new Error("MCP action item count mismatch");
  if (person.items[0]?.personId !== "123") throw new Error("person action mismatch");
  if (leaveTypes.types.length !== 2) throw new Error("leave type count mismatch");
  if (leaveList.list.length !== 1) throw new Error("leave list count mismatch");
  if (leaveApply.id !== "leave-2") throw new Error("leave apply id mismatch");
  if (!leaveCancel.ok) throw new Error("leave cancel failed");
  if (leaveDetail.normalized?.approvalId !== "leave-1") throw new Error("leave detail mismatch");
  if (!leaveUpdate.ok) throw new Error("leave update failed");
  if (!leaveApprove.ok) throw new Error("leave approve failed");
  if (leavePhoto.files[0]?.url !== "https://example.test/photo.jpg") {
    throw new Error("leave photo upload mismatch");
  }
  if (clientLeaveTypes.items.length !== 2) throw new Error("MCP leave type mismatch");
  if (clientLeaveList.items.length !== 1) throw new Error("MCP leave list mismatch");
  if (!clientLeaveApply.success) throw new Error("MCP leave apply failed");
  if (!clientLeaveCancel.success) throw new Error("MCP leave cancel failed");
  if (clientLeaveDetail.items[0]?.approvalId !== "leave-1") {
    throw new Error("MCP leave detail mismatch");
  }
  if (!clientLeaveUpdate.success) throw new Error("MCP leave update failed");
  if (!clientLeaveApprove.success) throw new Error("MCP leave approve failed");
} finally {
  server.close();
  await fs.rm(tempDir, { recursive: true, force: true });
}
