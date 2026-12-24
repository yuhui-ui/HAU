import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSecretJson, writeSecretJson } from "./secrets.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_FILE = path.join(ROOT, "data", "xxt-course-status.json");
const BASE = "https://mooc1.chaoxing.com";
const CACHE_TTL_MS = 10 * 60 * 1000;
const BATCH_SIZE = 13;
const BATCH_PAUSE_MS = 30000;
let cache = { data: null, at: 0, promise: null, key: null };

export function clearXxtCourseCache() {
  cache = { data: null, at: 0, promise: null, key: null };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestPage(client, url) {
  let response;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await client.request({
      method: "GET",
      path: url,
      headers: { accept: "text/html" }
    });
    if (![202, 429, 503].includes(response.status)) return response;
    await sleep(response.status === 202 ? 30000 : 3000 * (attempt + 1));
  }
  return response;
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractLink(html, type) {
  const pattern =
    type === "work"
      ? /data="(\/work\/getAllWork\?[^"]+)"/i
      : /data="(\/exam-ans\/exam\/test\?[^"]+)"/i;
  return decodeHtml(html.match(pattern)?.[1] || "");
}

function parseTitBlocks(html) {
  const blocks = [...html.matchAll(/<div class="titTxt"[^>]*>([\s\S]*?)<\/div>/gi)].map(
    (match) => match[1]
  );
  return blocks
    .map((block) => ({
      title: decodeHtml(block.match(/<a[^>]*title="([^"]*)"/i)?.[1] || ""),
      status: (block.match(/<strong>\s*([^<]+?)\s*<\/strong>/i)?.[1] || "").trim(),
      start: (block.match(/<span[^>]*class="fl">开始时间：<\/span>\s*([^<]*)/i)?.[1] || "").trim(),
      end: (block.match(/<span[^>]*class="fl">截止时间：<\/span>\s*([^<]*)/i)?.[1] || "").trim(),
      examTime: (block.match(/<span[^>]*class="fl">考试时间：<\/span>\s*([^<]*)/i)?.[1] || "").trim()
    }))
    .filter((item) => item.title);
}

function parseWorkItems(html) {
  return parseTitBlocks(html)
    .map((item) => ({
      title: item.title,
      status: item.status,
      start: item.start,
      end: item.end
    }))
    .filter((item) => item.status);
}

function parseExamItems(html) {
  return parseTitBlocks(html)
    .map((item) => ({
      title: item.title,
      status: item.status,
      time: item.examTime
    }))
    .filter((item) => item.status);
}

function isCaptchaPage(text) {
  return /操作异常|提示页面/.test(text || "");
}

function sortByDate(items, getDate) {
  return [...items].sort((a, b) => {
    const left = Date.parse(getDate(a));
    const right = Date.parse(getDate(b));
    if (Number.isNaN(left) && Number.isNaN(right)) return 0;
    if (Number.isNaN(left)) return 1;
    if (Number.isNaN(right)) return -1;
    return left - right;
  });
}

async function scanCourse(client, course) {
  try {
    const detail = await requestPage(client, `${BASE}${course.url}`);
    if (detail.status !== 200) {
      return { ...course, error: `课程页 HTTP ${detail.status}`, unfinishedWorks: [], upcomingExams: [] };
    }
    const workLink = extractLink(detail.text, "work");
    const examLink = extractLink(detail.text, "exam");
    const [work, exam] = await Promise.all([
      workLink ? requestPage(client, `${BASE}${workLink}`) : Promise.resolve(null),
      examLink ? requestPage(client, `${BASE}${examLink}`) : Promise.resolve(null)
    ]);

    const workCaptcha = Boolean(work && isCaptchaPage(work.text));
    const examCaptcha = Boolean(exam && isCaptchaPage(exam.text));
    const works = work && !workCaptcha ? parseWorkItems(work.text) : [];
    const exams = exam && !examCaptcha ? parseExamItems(exam.text) : [];
    const unfinishedWorks = sortByDate(
      works.filter((item) => /待做|未完成|未交/.test(item.status)),
      (item) => item.end
    );
    const upcomingExams = sortByDate(
      exams.filter((item) => /未开始|进行中|待做|待考试/.test(item.status)),
      (item) => item.time
    );

    return {
      name: course.name,
      teacher: course.teacher,
      courseId: course.courseId,
      classId: course.classId,
      url: course.url,
      cover: course.cover || "",
      unfinishedWorks,
      upcomingExams,
      workCaptcha,
      examCaptcha,
      note: workCaptcha || examCaptcha ? "部分页面需要验证码，暂无法判断" : ""
    };
  } catch (error) {
    return {
      ...course,
      unfinishedWorks: [],
      upcomingExams: [],
      error: error.message
    };
  }
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

async function collectXxtCourseStatus(client) {
  const list = await client.runAction("courses_list", {});
  const courses = (list.items || []).filter((item) => item.name && item.url);
  const scanned = await mapLimit(courses, 1, async (course, index) => {
    if (index > 0 && index % BATCH_SIZE === 0) {
      await sleep(BATCH_PAUSE_MS);
    }
    return scanCourse(client, course);
  });
  const coursesWithWork = scanned
    .filter((course) => course.unfinishedWorks.length > 0)
    .sort((a, b) => {
      const left = Date.parse(a.unfinishedWorks[0]?.end || "");
      const right = Date.parse(b.unfinishedWorks[0]?.end || "");
      if (Number.isNaN(left) && Number.isNaN(right)) return 0;
      if (Number.isNaN(left)) return 1;
      if (Number.isNaN(right)) return -1;
      return left - right;
    });
  const coursesWithExams = scanned
    .filter((course) => course.upcomingExams.length > 0)
    .sort((a, b) => {
      const left = Date.parse((a.upcomingExams[0]?.time || "").split("至")[0]);
      const right = Date.parse((b.upcomingExams[0]?.time || "").split("至")[0]);
      if (Number.isNaN(left) && Number.isNaN(right)) return 0;
      if (Number.isNaN(left)) return 1;
      if (Number.isNaN(right)) return -1;
      return left - right;
    });
  const otherCourses = scanned.filter(
    (course) => course.unfinishedWorks.length === 0 && course.upcomingExams.length === 0
  );

  return {
    updatedAt: new Date().toISOString(),
    totalCourses: scanned.length,
    coursesWithWork,
    coursesWithExams,
    otherCourses
  };
}

async function readCacheFile() {
  try {
    const value = await readSecretJson(CACHE_FILE);
    if (!value || !value.data) return null;
    return value;
  } catch {
    return null;
  }
}

export async function getXxtCourseStatus(
  client,
  { force = false, sessionKey = null, accountKey = null } = {}
) {
  const key = accountKey || sessionKey || client.sessionFingerprint || "default";
  if (cache.key !== key) {
    cache = { data: null, at: 0, promise: null, key };
  }
  if (!force && cache.data && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.data;
  }
  if (!force) {
    const fileCache = await readCacheFile();
    if (fileCache?.accountKey === key) {
      const at = Date.parse(fileCache.savedAt || "");
      if (!Number.isNaN(at) && Date.now() - at < CACHE_TTL_MS) {
        cache.data = fileCache.data;
        cache.at = at;
        return cache.data;
      }
    }
  }
  if (cache.promise) return cache.promise;
  cache.promise = collectXxtCourseStatus(client)
    .then(async (data) => {
      cache.data = data;
      cache.at = Date.now();
      try {
        await writeSecretJson(CACHE_FILE, {
          savedAt: new Date().toISOString(),
          accountKey: key,
          data
        });
      } catch {
        // 写入本地缓存失败不影响本次结果。
      }
      return data;
    })
    .finally(() => {
      cache.promise = null;
    });
  return cache.promise;
}
