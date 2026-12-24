import http from "node:http";
import { pathToFileURL } from "node:url";

export const DEMO_SESSION = "session=demo";

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) {
        resolve({});
        return;
      }
      const contentType = String(req.headers["content-type"] || "");
      if (contentType.includes("application/json")) {
        try {
          resolve(JSON.parse(text));
        } catch {
          resolve({});
        }
        return;
      }
      const params = new URLSearchParams(text);
      const body = {};
      for (const [key, value] of params) body[key] = value;
      resolve(body);
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function hasSession(req) {
  return String(req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .includes(DEMO_SESSION);
}

export function createMockServer() {
  const courses = [
    { kch: "1001", kcmc: "人工智能导论", kxh: "01", xm: "张老师", sksj: "周一 1-2节", syrs: 2, xkzt: "可选" },
    { kch: "1002", kcmc: "大学英语（高级）", kxh: "01", xm: "李老师", sksj: "周二 3-4节", syrs: 0, xkzt: "已满" },
    { kch: "1003", kcmc: "数据结构与算法", kxh: "01", xm: "王老师", sksj: "周三 5-6节", syrs: 1, xkzt: "可选" },
    { kch: "1004", kcmc: "电影鉴赏", kxh: "01", xm: "赵老师", sksj: "周四 7-8节", syrs: 0, xkzt: "已满" },
    { kch: "1005", kcmc: "体育（羽毛球）", kxh: "02", xm: "陈老师", sksj: "周五 3-4节", syrs: 3, xkzt: "可选" }
  ];
  const enrolled = new Map();

  const keyOf = (courseId, sectionId) => `${courseId}::${sectionId}`;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/api/health") {
        sendJson(res, 200, { ok: true, service: "class-grabber-mock" });
        return;
      }

      if (url.pathname.startsWith("/api/") && !hasSession(req)) {
        sendJson(res, 401, { code: 401, msg: "请先登录（Cookie: session=demo）" });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/courses") {
        const body = await readBody(req);
        const keyword = String(body.keyword || "").trim().toLowerCase();
        const data = courses.filter((course) => {
          if (!keyword) return true;
          return [course.kch, course.kcmc, course.xm].some((value) =>
            String(value).toLowerCase().includes(keyword)
          );
        });
        sendJson(res, 200, { code: 0, msg: "ok", data });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/enroll") {
        const body = await readBody(req);
        const courseId = String(body.courseId || "");
        const sectionId = String(body.sectionId || "");
        const course = courses.find(
          (item) => item.kch === courseId && String(item.kxh) === sectionId
        );
        if (!course) {
          sendJson(res, 200, { code: 404, msg: "课程或教学班不存在" });
          return;
        }
        const key = keyOf(courseId, sectionId);
        if (enrolled.has(key)) {
          sendJson(res, 200, { code: 2, msg: "已选过该课程" });
          return;
        }
        if (Number(course.syrs) <= 0) {
          sendJson(res, 200, { code: 1, msg: "课程已满" });
          return;
        }
        course.syrs = Number(course.syrs) - 1;
        course.xkzt = course.syrs > 0 ? "可选" : "已满";
        enrolled.set(key, { ...course });
        sendJson(res, 200, { code: 0, msg: "选课成功", data: { courseId, sectionId } });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/enrolled") {
        sendJson(res, 200, { code: 0, msg: "ok", data: [...enrolled.values()] });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/drop") {
        const body = await readBody(req);
        const courseId = String(body.courseId || "");
        const sectionId = String(body.sectionId || "");
        const key = keyOf(courseId, sectionId);
        if (!enrolled.has(key)) {
          sendJson(res, 200, { code: 404, msg: "未选该课程" });
          return;
        }
        enrolled.delete(key);
        const course = courses.find(
          (item) => item.kch === courseId && String(item.kxh) === sectionId
        );
        if (course) {
          course.syrs = Number(course.syrs) + 1;
          course.xkzt = "可选";
        }
        sendJson(res, 200, { code: 0, msg: "退课成功" });
        return;
      }

      sendJson(res, 404, { code: 404, msg: "接口不存在" });
    } catch (error) {
      sendJson(res, 500, { code: 500, msg: error.message });
    }
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.MOCK_PORT) || 8787;
  const server = createMockServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`class-grabber mock server: http://127.0.0.1:${port}`);
    console.log(`demo cookie: ${DEMO_SESSION}`);
  });
}
