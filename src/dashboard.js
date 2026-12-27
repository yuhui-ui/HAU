import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadProfile, PROJECT_ROOT, resolveProjectPath, resolveSessionFile } from "./config.js";
import { CourseClient } from "./http.js";
import { readSecretJson, writeSecretJson } from "./secrets.js";
import { answerQuestion } from "./assistant.js";
import { getPortalECard } from "./portal.js";
import {
  clearXxtLogin,
  getXxtStatus as getXxtLoginStatus,
  pollXxtQrLogin,
  startXxtQrLogin
} from "./xxt.js";
import { clearXxtCourseCache, getXxtCourseStatus } from "./xxt-courses.js";
import {
  applyEvoLeave,
  approveEvoLeave,
  cancelEvoLeave,
  clearEvoLogin,
  getEvoLeaveDetail,
  getEvoLeaveList,
  getEvoLeaveTypes,
  getEvoRecords,
  getEvoStatus,
  loginEvo,
  updateEvoLeave,
  uploadEvoLeavePhoto
} from "./evo.js";

const execFileAsync = promisify(execFile);
const HOST = process.env.DASHBOARD_HOST || "127.0.0.1";
const PORT = Number(process.env.DASHBOARD_PORT) || 8788;
const CACHE_MS = Number(process.env.DASHBOARD_CACHE_MS) || 60000;
const DATA_DIR = path.join(PROJECT_ROOT, "data");
const ACCOUNTS_DIR = path.join(DATA_DIR, "accounts");
const DASHBOARD_CACHE_FILE = path.join(DATA_DIR, "dashboard-cache.json");
const PROFILE_FILES = {
  jwc: "profiles/hau.json",
  msign: "profiles/hau-msign.json",
  pu: "profiles/hau-pu.json",
  xxt: "profiles/hau-xxt.json",
  evo: "profiles/hau-evo.json"
};

const clients = new Map();
const refreshPromises = new Map();
let cache = { data: null, at: 0, promise: null };
let lastGoodDashboard = null;
let lastGoodDashboardAccount = "";
let switchPromise = null;
let puLoginPromise = null;

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile(filePath) {
  try {
    return await readSecretJson(filePath);
  } catch {
    return null;
  }
}

async function hasCredentials() {
  return fileExists(path.join(DATA_DIR, "credentials.json"));
}

async function hasPuCredentials() {
  return fileExists(path.join(DATA_DIR, "pu-credentials.json"));
}

async function hasEvoCredentials() {
  return fileExists(path.join(DATA_DIR, "hau-evo-credentials.json"));
}

async function hasSessionFile(name) {
  return fileExists(path.join(DATA_DIR, name));
}

async function hasAnySession() {
  return (
    (await hasSessionFile("hau-jwc-session.json")) ||
    (await hasSessionFile("hau-msign-session.json")) ||
    (await hasSessionFile("hau-pu-session.json")) ||
    (await hasSessionFile("hau-xxt-session.json")) ||
    (await hasSessionFile("hau-evo-session.json"))
  );
}

async function hasHauLogin() {
  return (
    (await hasCredentials()) ||
    (await hasSessionFile("hau-jwc-session.json")) ||
    (await hasSessionFile("hau-msign-session.json"))
  );
}

async function hasPuLogin() {
  return (await hasPuCredentials()) || (await hasSessionFile("hau-pu-session.json"));
}

async function getPuSession() {
  try {
    return await readSecretJson(path.join(DATA_DIR, "hau-pu-session.json"));
  } catch {
    return null;
  }
}

async function getPuStatus() {
  const session = await getPuSession();
  return {
    loggedIn: Boolean(session?.token),
    user: session?.user || {}
  };
}

async function getActiveAccountId() {
  const active = await readJsonFile(path.join(DATA_DIR, "active-account.json"));
  return String(active?.username || active?.studentId || "");
}

async function loadLastGoodDashboard() {
  const saved = await readJsonFile(DASHBOARD_CACHE_FILE);
  if (saved?.data && saved.accountId) {
    lastGoodDashboard = saved.data;
    lastGoodDashboardAccount = String(saved.accountId);
  }
}

async function saveLastGoodDashboard(data, accountId) {
  if (!data || !accountId) return;
  const clean = JSON.parse(JSON.stringify(data));
  clean.errors = [];
  clean.staleSections = [];
  lastGoodDashboard = clean;
  lastGoodDashboardAccount = String(accountId);
  try {
    await writeSecretJson(DASHBOARD_CACHE_FILE, { accountId: String(accountId), data: clean });
  } catch (error) {
    console.error("[dashboard] 保存最近一次数据失败:", error.message);
  }
}

function recentGradeTerms() {
  const now = new Date();
  const startYear = now.getFullYear() - (now.getMonth() >= 7 ? 0 : 1);
  const currentHalf = now.getMonth() >= 7 ? 1 : 2;
  const terms = [`${startYear}-${startYear + 1}-${currentHalf}`];
  terms.push(`${startYear}-${startYear + 1}-${currentHalf === 1 ? 2 : 1}`);
  for (let offset = 1; offset <= 3; offset += 1) {
    const year = startYear - offset;
    terms.push(`${year}-${year + 1}-2`, `${year}-${year + 1}-1`);
  }
  return [...new Set(terms)];
}

function mergeDashboardFallback(data, errors, lastGood) {
  if (!lastGood) return { merged: data, staleSections: [] };
  const merged = JSON.parse(JSON.stringify(data));
  const staleSections = [];
  const failed = (prefix) => errors.some((item) => String(item).startsWith(prefix));
  const jwc = merged.academics || {};
  const old = lastGood.academics || {};
  let jwcStale = false;
  if (failed("jwc.schedule") && old.schedule) {
    jwc.schedule = old.schedule;
    jwcStale = true;
  }
  if (failed("jwc.selected") && old.selected) {
    jwc.selected = old.selected;
    jwcStale = true;
  }
  if (failed("jwc.grades") && old.grades) {
    jwc.grades = old.grades;
    jwcStale = true;
  }
  if (failed("jwc.exams") && old.exams) {
    jwc.exams = old.exams;
    jwcStale = true;
  }
  if (failed("jwc.selection_rounds") && old.selectionRounds) {
    jwc.selectionRounds = old.selectionRounds;
    jwcStale = true;
  }
  if (
    (failed("jwc.grades") || failed("jwc.innovation_credits")) &&
    old.creditSummary
  ) {
    jwc.creditSummary = old.creditSummary;
    jwcStale = true;
  }
  if (jwcStale) {
    merged.academics = jwc;
    staleSections.push("教务");
  }
  if (failed("msign.") && lastGood.morning) {
    merged.morning = lastGood.morning;
    merged.exercise = lastGood.exercise;
    if (!merged.account?.studentId && lastGood.account) merged.account = lastGood.account;
    staleSections.push("晨跑");
  }
  if (failed("pu.") && lastGood.pu) {
    merged.pu = lastGood.pu;
    staleSections.push("PU");
  }
  return { merged, staleSections };
}

function emptyDashboard(message) {
  return {
    updatedAt: new Date().toISOString(),
    account: {},
    morning: {
      today: { checked: false, status: "未签到", text: message },
      summary: null,
      requirement: "",
      warning: null,
      grade: "",
      last: null,
      history: { success: null, remaining: null }
    },
    exercise: {
      today: { checked: false, status: "未签到", text: message },
      summary: null,
      requirement: "",
      last: null,
      history: { success: null, remaining: null },
      note: ""
    },
    academics: {
      examTerm: "",
      schedule: [],
      selected: [],
      grades: { count: 0, totalCredits: 0, averageGpa: null, items: [] },
      exams: [],
      creditSummary: {
        electives: [],
        totalElectiveCredits: 0,
        innovationCredits: 0,
        innovationItems: []
      },
      selectionRounds: []
    },
    pu: {
      loggedIn: false,
      user: {},
      score: {
        total: 0,
        activity: 0,
        apply: 0,
        habit: 0,
        habitScore: 0,
        activityCategories: [],
        applyCategories: []
      },
      activities: {
        pending: [],
        approved: [],
        rejected: [],
        initiated: []
      }
    },
    xxt: {
      loggedIn: false,
      user: {},
      homeTitle: "",
      coursesTitle: "",
      coursesPreview: "",
      courses: []
    },
    errors: [message]
  };
}

async function getAccountsInfo() {
  const activeCredentials = await readJsonFile(path.join(DATA_DIR, "credentials.json"));
  const activeMeta = await readJsonFile(path.join(DATA_DIR, "active-account.json"));
  let entries = [];
  try {
    entries = await fs.readdir(ACCOUNTS_DIR, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const accounts = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const meta = await readJsonFile(path.join(ACCOUNTS_DIR, entry.name, "meta.json"));
    accounts.push({
      username: entry.name,
      name: meta?.name || null,
      className: meta?.className || null,
      active: activeCredentials?.username === entry.name
    });
  }
  return {
    current: {
      username: activeCredentials?.username || null,
      name: activeMeta?.name || null,
      className: activeMeta?.className || null
    },
    accounts
  };
}

async function loadClient(key) {
  const loaded = await loadProfile(PROFILE_FILES[key]);
  const sessionFile = resolveSessionFile(loaded.profile);
  const client = new CourseClient(loaded.profile, { sessionFile });
  await client.init();
  clients.set(key, { loaded, client });
  return clients.get(key);
}

async function refreshClient(key) {
  if (refreshPromises.has(key)) return refreshPromises.get(key);
  const task = (async () => {
    const entry = clients.get(key);
    if (!entry) await loadClient(key);
    const profile = clients.get(key).loaded.profile;
    const script = profile.auth?.refreshScript;
    if (!script) {
      if (key === "xxt") {
        throw new Error("学习通需要重新扫码登录，请在数据面板的「学习通账号」区生成二维码");
      }
      throw new Error(`${key} profile 没有 auth.refreshScript`);
    }
    const hasLogin =
      key === "pu"
        ? await hasPuCredentials()
        : key === "evo"
          ? await hasEvoCredentials()
          : await hasCredentials();
    if (!hasLogin) {
      throw new Error(
        key === "pu"
          ? "尚未登录 PU，请先在 PU 账号区输入账号和密码"
          : key === "evo"
            ? "尚未登录门禁，请先在门禁区输入服务器、账号和密码"
            : "尚未登录，请先在账号面板输入学号和密码"
      );
    }
    const scriptPath = resolveProjectPath(script);
    await execFileAsync(process.execPath, [scriptPath], {
      cwd: PROJECT_ROOT,
      env: { ...process.env },
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    });
    return loadClient(key);
  })();
  refreshPromises.set(key, task);
  try {
    return await task;
  } finally {
    refreshPromises.delete(key);
  }
}

async function callAction(key, action, vars = {}) {
  let entry = clients.get(key);
  if (!entry) entry = await loadClient(key);
  const originalFingerprint = entry.client.sessionFingerprint;
  try {
    return await entry.client.runAction(action, vars);
  } catch (error) {
    if (error.code !== "AUTH_EXPIRED") throw error;
    // 并发请求可能已由另一个动作刷新过会话；先直接重试，避免重复登录把新会话顶掉。
    const current = clients.get(key);
    if (
      current?.client.sessionFingerprint &&
      current.client.sessionFingerprint !== originalFingerprint
    ) {
      try {
        return await current.client.runAction(action, vars);
      } catch (retryError) {
        if (retryError.code !== "AUTH_EXPIRED") throw retryError;
      }
    }
    await refreshClient(key);
    entry = clients.get(key);
    return entry.client.runAction(action, vars);
  }
}

function textOf(result) {
  return result?.items?.[0]?.text || "";
}

function parseSummary(text) {
  const match = text.match(/出勤率\s*([\d.]+)%\s*开放次数\s*(\d+)\s*签到汇总\s*(\d+)/);
  if (!match) return null;
  return {
    attendance: Number(match[1]),
    open: Number(match[2]),
    count: Number(match[3])
  };
}

function parseHistoryHeader(text) {
  const success = text.match(/目前打卡成功：\s*(\d+)\s*次/);
  const remaining = text.match(/距离打卡完成还有：\s*(\d+)\s*次/);
  return {
    success: success ? Number(success[1]) : null,
    remaining: remaining ? Number(remaining[1]) : null
  };
}

function parseLastCheck(text) {
  const match = text.match(
    /(\d{4}-\d{2}-\d{2})\s+[\s\S]*?第一次刷脸：([0-9:]+)\s+第二次刷脸：([^\s]+)\s+[\s\S]*?(成功|无效|失败)/
  );
  if (!match) return null;
  return {
    date: match[1],
    first: match[2],
    second: match[3] === "暂无" ? null : match[3],
    status: match[4]
  };
}

function parseMorningToday(text) {
  if (/今天还没有签到/.test(text)) {
    return { checked: false, status: "未签到", text: "今天还没有签到" };
  }
  const date = text.match(/(\d{4}-\d{2}-\d{2})/)?.[1] || null;
  const times = [...text.matchAll(/(\d{1,2}:\d{2}:\d{2})/g)].map((item) => item[1]);
  const status = /成功/.test(text) ? "成功" : /无效/.test(text) ? "无效" : "已签到";
  return { checked: status === "成功", status, date, times, text: "" };
}

function parseExerciseToday(text) {
  if (/今天还没有签到/.test(text)) {
    return { checked: false, status: "未签到", text: "今天还没有签到" };
  }
  const match = text.match(
    /(\d{4}-\d{2}-\d{2})\s*·\s*(\d+)\s*分钟\s*([0-9:]+)\s*-\s*([0-9:]+)[\s\S]*?(成功|无效|失败)/
  );
  if (!match) return { checked: false, status: "未签到", text: "今天还没有签到" };
  return {
    checked: match[5] === "成功",
    status: match[5],
    date: match[1],
    minutes: Number(match[2]),
    start: match[3],
    end: match[4],
    text: ""
  };
}

function parseAccount(warningText, requirementText) {
  const match = warningText.match(/学号\s*(\d+)\s*姓名\s*(\S+)\s*班级\s*(\S+)/);
  if (match) {
    return { studentId: match[1], name: match[2], className: match[3] };
  }
  const fallback = requirementText.match(/(?:晨跑|课外锻炼)\s+(\S+)\s+本学期/);
  return fallback ? { name: fallback[1], studentId: "", className: "" } : {};
}

function normalizeSelected(items = []) {
  return items.map((item) => ({
    index: item.index || "",
    id: item.id || "",
    name: item.name || "",
    teacher: item.teacher || "",
    hours: item.hours || "",
    credits: item.credits ?? "",
    courseAttribute: item.courseAttribute || "",
    courseNature: item.courseNature || ""
  }));
}

function normalizeGrades(items = []) {
  const list = items.map((item) => ({
    term: item.term || "",
    id: item.id || "",
    name: item.name || "",
    score: item.score ?? "",
    credits: item.credits ?? "",
    gpa: item.gpa ?? "",
    examType: item.examType || "",
    courseNature: item.courseNature || "",
    electiveCategory: item.electiveCategory || ""
  }));
  const totalCredits = list.reduce((sum, item) => sum + (Number(item.credits) || 0), 0);
  const gpaValues = list.map((item) => Number(item.gpa)).filter((value) => Number.isFinite(value));
  const averageGpa = gpaValues.length
    ? gpaValues.reduce((sum, value) => sum + value, 0) / gpaValues.length
    : null;
  return { count: list.length, totalCredits, averageGpa, items: list };
}

function normalizeSchedule(items = []) {
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  const clean = (value) =>
    String(value || "")
      .replace(/&nbsp;?/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  return items.map((item) => ({
    slot: clean(item.slot),
    days: days.map((day) => clean(item[day]))
  }));
}

function examTimestamp(value) {
  const match = String(value || "").match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5])
  );
}

function normalizeExams(items = []) {
  return items
    .map((item) => ({
      index: item.index || "",
      campus: item.campus || "",
      examCampus: item.examCampus || "",
      session: item.session || "",
      id: item.id || "",
      name: item.name || "",
      teacher: item.teacher || "",
      time: item.time || "",
      room: item.room || "",
      seat: item.seat || "",
      admissionTicket: item.admissionTicket || "",
      note: item.note || ""
    }))
    .filter((item) => item.name || item.time)
    .sort((a, b) => examTimestamp(a.time) - examTimestamp(b.time));
}

function normalizeInnovationCredits(items = []) {
  const list = items
    .map((item) => ({
      index: item.index || "",
      term: item.term || "",
      projectId: item.projectId || "",
      projectName: item.projectName || "",
      studentId: item.studentId || "",
      name: item.name || "",
      credits: item.credits ?? "",
      creditType: item.creditType || "",
      note: item.note || ""
    }))
    .filter(
      (item) =>
        item.index !== "学分合计" &&
        (item.projectName || item.credits !== "" || item.creditType)
    );
  const totalCredits = list.reduce((sum, item) => sum + (Number(item.credits) || 0), 0);
  return { totalCredits, items: list };
}

function buildCreditSummary(gradeItems = [], innovation = { totalCredits: 0, items: [] }) {
  const labels = {
    公共艺术课程: "公共艺术",
    人文社科类: "人文社科",
    自然科学类: "自然科学",
    创新实践类: "创新实践"
  };
  const preferred = ["公共艺术课程", "人文社科类", "自然科学类", "创新实践类"];
  const grouped = new Map();
  for (const item of gradeItems) {
    const category = String(item.electiveCategory || "").trim();
    if (!category) continue;
    const current = grouped.get(category) || { key: category, label: labels[category] || category, credits: 0, courses: 0 };
    current.credits += Number(item.credits) || 0;
    current.courses += 1;
    grouped.set(category, current);
  }
  const electives = preferred.map((key) => {
    const entry = grouped.get(key) || { key, label: labels[key] || key, credits: 0, courses: 0 };
    grouped.delete(key);
    return entry;
  });
  for (const entry of grouped.values()) electives.push(entry);
  const totalElectiveCredits = gradeItems
    .filter((item) => item.courseNature === "公共选修课" || item.electiveCategory)
    .reduce((sum, item) => sum + (Number(item.credits) || 0), 0);
  return {
    electives,
    totalElectiveCredits,
    innovationCredits: innovation.totalCredits,
    innovationItems: innovation.items
  };
}

async function collectDashboard() {
  const errors = [];
  const hauReady = await hasHauLogin();
  const puReady = await hasPuLogin();
  const xxtStatus = await getXxtLoginStatus();
  const xxtReady = xxtStatus.loggedIn;
  if (!hauReady && !puReady && !xxtReady) {
    return emptyDashboard("尚未登录，请先输入教务账号、PU 账号、扫码登录学习通，或在门禁区登录");
  }
  const run = async (key, action, vars = {}) => {
    try {
      const result = await callAction(key, action, vars);
      if (result && result.success === false) {
        errors.push(`${key}.${action}: ${result.message || "请求失败"}`);
      }
      return result;
    } catch (error) {
      errors.push(`${key}.${action}: ${error.message}`);
      return null;
    }
  };
  const runHau = (key, action, vars = {}) =>
    hauReady ? run(key, action, vars) : Promise.resolve(null);
  const runPu = (action) => (puReady ? run("pu", action) : Promise.resolve(null));

  const fetchGrades = async () => {
    const first = await runHau("jwc", "grades");
    if (first?.items?.length) return first;
    const results = await Promise.all(
      recentGradeTerms().map((term) => runHau("jwc", "grades", { kksj: term }))
    );
    const seen = new Set();
    const items = [];
    for (const result of results) {
      for (const item of result?.items || []) {
        const key = `${item.term || ""}|${item.id || ""}|${item.name || ""}|${item.score || ""}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push(item);
        }
      }
    }
    if (!items.length) return first;
    return {
      ...(first || {}),
      success: true,
      items,
      message: first?.message || "学生个人考试成绩"
    };
  };

  const [
    scheduleResult,
    selectedResult,
    gradesResult,
    examsResult,
    innovationResult,
    roundsResult,
    morningTodayResult,
    morningSummaryResult,
    morningRequirementResult,
    morningWarningResult,
    morningGradeResult,
    morningHistoryResult,
    kwTodayResult,
    kwSummaryResult,
    kwHistoryResult,
    kwRequirementResult,
    puScoreResult,
    puActivityCatsResult,
    puApplyCatsResult,
    puPendingResult,
    puApprovedResult,
    puRejectedResult,
    puInitiatedResult
  ] = await Promise.all([
    runHau("jwc", "schedule"),
    runHau("jwc", "selected"),
    fetchGrades(),
    runHau("jwc", "exams"),
    runHau("jwc", "innovation_credits"),
    runHau("jwc", "selection_rounds"),
    runHau("msign", "today"),
    runHau("msign", "summary"),
    runHau("msign", "requirement"),
    runHau("msign", "warning"),
    runHau("msign", "grade"),
    runHau("msign", "history"),
    runHau("msign", "kw_today"),
    runHau("msign", "kw_summary"),
    runHau("msign", "kw_history"),
    runHau("msign", "kw_requirement"),
    runPu("score_summary"),
    runPu("score_categories"),
    runPu("apply_categories"),
    runPu("my_activities_pending"),
    runPu("my_activities_approved"),
    runPu("my_activities_rejected"),
    runPu("my_initiated_activities")
  ]);

  const morningTodayText = textOf(morningTodayResult);
  const morningSummaryText = textOf(morningSummaryResult);
  const morningRequirementText = textOf(morningRequirementResult);
  const morningWarningText = textOf(morningWarningResult);
  const morningGradeText = textOf(morningGradeResult);
  const morningHistoryText = textOf(morningHistoryResult);
  const kwTodayText = textOf(kwTodayResult);
  const kwSummaryText = textOf(kwSummaryResult);
  const kwHistoryText = textOf(kwHistoryResult);
  const kwRequirementText = textOf(kwRequirementResult);

  const warningMatch = morningWarningText.match(/活动次数\s*(\d+)\s*合格要求\s*(\d+)/);
  const morningSummary = parseSummary(morningSummaryText);
  const morningHistoryHeader = parseHistoryHeader(morningHistoryText);
  const kwSummary = parseSummary(kwSummaryText);
  const kwHistoryHeader = parseHistoryHeader(kwHistoryText);

  const morning = {
    today: parseMorningToday(morningTodayText),
    summary: morningSummary,
    requirement: morningRequirementText.replace(/\s+/g, " ").trim(),
    warning: warningMatch
      ? { count: Number(warningMatch[1]), required: Number(warningMatch[2]) }
      : null,
    grade: morningGradeText.replace(/\s+/g, " ").trim(),
    last: parseLastCheck(morningHistoryText),
    history: morningHistoryHeader
  };

  const exercise = {
    today: parseExerciseToday(kwTodayText),
    summary: kwSummary,
    requirement: kwRequirementText.replace(/\s+/g, " ").trim(),
    last: parseLastCheck(kwHistoryText),
    history: kwHistoryHeader,
    note:
      kwSummary && kwHistoryHeader.success !== null && kwSummary.count !== kwHistoryHeader.success
        ? `历史页头显示 ${kwHistoryHeader.success} 次、还差 ${kwHistoryHeader.remaining ?? "?"} 次，和汇总页 ${kwSummary.count} 次不一致，可能是页面计数未刷新。`
        : ""
  };

  const account = parseAccount(morningWarningText, morningRequirementText);
  const schedule = normalizeSchedule(scheduleResult?.items || []);
  const selected = normalizeSelected(selectedResult?.items || []);
  const grades = normalizeGrades(gradesResult?.items || []);
  const exams = normalizeExams(examsResult?.items || []);
  const innovation = normalizeInnovationCredits(innovationResult?.items || []);
  const creditSummary = buildCreditSummary(grades.items, innovation);
  const rounds = (roundsResult?.items || []).map((item) => ({
    term: item.term || "",
    name: item.name || "",
    time: item.time || "",
    action: item.action || ""
  }));

  const puSession = await getPuSession();
  const puSummary = puScoreResult?.items?.[0] || {};
  const normalizePuCategories = (items = []) =>
    items.map((item) => ({
      id: item.id || "",
      name: item.name || "",
      credit: Number(item.credit) || 0,
      isOther: Boolean(item.isOther)
    }));
  const normalizePuActivities = (items = []) =>
    items.map((item) => ({
      id: item.id || "",
      name: item.name || "",
      status: item.status ?? "",
      credit: Number(item.credit) || 0,
      puAmount: Number(item.puAmount) || 0,
      activityStar: Number(item.activityStar) || 0,
      startTime: item.startTime || "",
      endTime: item.endTime || "",
      logo: item.logo || ""
    }));
  const pu = {
    loggedIn: Boolean(puSession?.token),
    user: puSession?.user || {},
    score: {
      total: Number(puSummary.total) || 0,
      activity: Number(puSummary.activity) || 0,
      apply: Number(puSummary.apply) || 0,
      habit: Number(puSummary.habit) || 0,
      habitScore: Number(puSummary.habitScore) || 0,
      activityCategories: normalizePuCategories(puActivityCatsResult?.items || []),
      applyCategories: normalizePuCategories(puApplyCatsResult?.items || [])
    },
    activities: {
      pending: normalizePuActivities(puPendingResult?.items || []),
      approved: normalizePuActivities(puApprovedResult?.items || []),
      rejected: normalizePuActivities(puRejectedResult?.items || []),
      initiated: normalizePuActivities(puInitiatedResult?.items || [])
    }
  };
  const xxt = {
    loggedIn: Boolean(xxtStatus.loggedIn),
    user: xxtStatus.user || {}
  };

  const current = {
    updatedAt: new Date().toISOString(),
    account,
    morning,
    exercise,
    academics: {
      examTerm: clients.get("jwc")?.loaded.profile.vars?.xnxqid || "",
      schedule,
      selected,
      grades,
      exams,
      creditSummary,
      selectionRounds: rounds
    },
    pu,
    xxt,
    errors
  };

  const activeAccountId =
    (await getActiveAccountId()) || String(account?.studentId || account?.username || "");
  if (
    lastGoodDashboard &&
    lastGoodDashboardAccount &&
    activeAccountId &&
    lastGoodDashboardAccount !== activeAccountId
  ) {
    lastGoodDashboard = null;
    lastGoodDashboardAccount = "";
  }

  const { merged, staleSections } = mergeDashboardFallback(current, errors, lastGoodDashboard);
  merged.staleSections = staleSections;
  const hasData = Boolean(
    merged.account?.studentId ||
      merged.account?.name ||
      merged.academics?.schedule?.length ||
      merged.academics?.selected?.length ||
      merged.academics?.grades?.items?.length ||
      merged.academics?.exams?.length ||
      merged.morning?.summary ||
      merged.exercise?.summary ||
      merged.pu?.loggedIn
  );
  if (hasData) {
    await saveLastGoodDashboard(merged, activeAccountId || merged.account?.studentId || "");
  }
  return merged;
}

async function getDashboard(force = false) {
  if (!force && cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  if (cache.promise) return cache.promise;
  cache.promise = collectDashboard()
    .then((data) => {
      cache.data = data;
      cache.at = Date.now();
      return data;
    })
    .finally(() => {
      cache.promise = null;
    });
  return cache.promise;
}

async function getXxtCoursesForAssistant() {
  const status = await getXxtLoginStatus();
  if (!status.loggedIn) {
    return {
      loggedIn: false,
      coursesWithWork: [],
      coursesWithExams: [],
      otherCourses: [],
      totalCourses: 0
    };
  }
  let entry = clients.get("xxt");
  if (!entry) entry = await loadClient("xxt");
  const data = await getXxtCourseStatus(entry.client, {
    force: false,
    sessionKey: entry.client.sessionFingerprint,
    accountKey: status.user?.uid || status.user?.name || null
  });
  return { loggedIn: true, ...data };
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("请求 JSON 无效"));
      }
    });
    req.on("error", reject);
  });
}

async function switchAccountViaScript({ username, password, useSaved = false }) {
  if (switchPromise) throw new Error("账号切换正在进行中，请稍候");
  switchPromise = (async () => {
    const env = {
      ...process.env,
      SWITCH_NONINTERACTIVE: "1",
      SWITCH_NO_RELOAD: "1",
      SWITCH_USER: username,
      SWITCH_PASSWORD: password || ""
    };
    if (useSaved) env.SWITCH_USE = username;
    else delete env.SWITCH_USE;
    try {
      await execFileAsync(
        process.execPath,
        [path.join(PROJECT_ROOT, "scripts", "switch-account.mjs")],
        {
          cwd: PROJECT_ROOT,
          env,
          timeout: 180000,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true
        }
      );
    } catch (error) {
      const raw = String(error.stderr || error.stdout || error.message || "")
        .replace(/([?&](?:ticket|ticket1)=)[^&\s]+/gi, "$1***");
      const lines = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const detail = lines.slice(-8).join(" | ").slice(-1200);
      throw new Error(`切换失败：${detail || "登录脚本执行失败"}`);
    }
    await Promise.all(Object.keys(PROFILE_FILES).map((key) => loadClient(key)));
    cache = { data: null, at: 0, promise: null };
    return getAccountsInfo();
  })();
  try {
    return await switchPromise;
  } finally {
    switchPromise = null;
  }
}

async function loginPuViaScript({ username, password }) {
  if (puLoginPromise) throw new Error("PU 登录正在进行中，请稍候");
  puLoginPromise = (async () => {
    try {
      await execFileAsync(
        process.execPath,
        [path.join(PROJECT_ROOT, "scripts", "hau-pu-login.mjs")],
        {
          cwd: PROJECT_ROOT,
          env: {
            ...process.env,
            PU_USER: username,
            PU_PASSWORD: password
          },
          timeout: 120000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true
        }
      );
    } catch (error) {
      const raw = String(error.stderr || error.stdout || error.message || "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-6)
        .join(" | ")
        .slice(-1000)
        .replace(/^PU 登录失败[：:]\s*/, "");
      throw new Error(raw || "登录脚本执行失败");
    }
    await loadClient("pu");
    cache = { data: null, at: 0, promise: null };
    return getPuStatus();
  })();
  try {
    return await puLoginPromise;
  } finally {
    puLoginPromise = null;
  }
}

function sendJson(res, status, payload) {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY"
  });
  res.end(text);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname === "/api/dashboard") {
      const data = await getDashboard(url.searchParams.get("force") === "1");
      sendJson(res, 200, data);
      return;
    }
    if (url.pathname === "/api/assistant/ask" && req.method === "POST") {
      const body = await readJsonBody(req);
      const question = String(body.question || "").trim();
      if (!question) {
        const error = new Error("请输入问题");
        error.statusCode = 400;
        throw error;
      }
      const result = await answerQuestion(question, {
        getData: () => getDashboard(true),
        getPortalECard,
        getXxt: getXxtCoursesForAssistant,
        getEvoRecords: (date) => getEvoRecords({ date })
      });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    if (url.pathname === "/api/accounts" && req.method === "GET") {
      sendJson(res, 200, await getAccountsInfo());
      return;
    }
    if (url.pathname === "/api/accounts/switch" && req.method === "POST") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const password = typeof body.password === "string" ? body.password : "";
      const useSaved = Boolean(body.useSaved);
      if (!/^[A-Za-z0-9_-]+$/.test(username)) {
        const error = new Error("学号格式不正确");
        error.statusCode = 400;
        throw error;
      }
      if (!useSaved && !password) {
        const error = new Error("请输入 CAS 密码");
        error.statusCode = 400;
        throw error;
      }
      if (useSaved) {
        const info = await getAccountsInfo();
        if (!info.accounts.some((account) => account.username === username)) {
          const error = new Error("没有保存过这个账号，请先输入密码登录一次");
          error.statusCode = 400;
          throw error;
        }
      }
      const info = await switchAccountViaScript({ username, password, useSaved });
      sendJson(res, 200, { ok: true, ...info });
      return;
    }
    if (url.pathname === "/api/pu/status" && req.method === "GET") {
      sendJson(res, 200, await getPuStatus());
      return;
    }
    if (url.pathname === "/api/pu/login" && req.method === "POST") {
      const body = await readJsonBody(req);
      const username = String(body.username || "").trim();
      const password = typeof body.password === "string" ? body.password : "";
      if (!username) {
        const error = new Error("请输入 PU 账号");
        error.statusCode = 400;
        throw error;
      }
      if (!password) {
        const error = new Error("请输入 PU 密码");
        error.statusCode = 400;
        throw error;
      }
      const status = await loginPuViaScript({ username, password });
      sendJson(res, 200, { ok: true, ...status });
      return;
    }
    if (url.pathname === "/api/xxt/status" && req.method === "GET") {
      sendJson(res, 200, await getXxtLoginStatus());
      return;
    }
    if (url.pathname === "/api/xxt/courses" && req.method === "GET") {
      const status = await getXxtLoginStatus();
      if (!status.loggedIn) {
        sendJson(res, 200, {
          loggedIn: false,
          coursesWithWork: [],
          coursesWithExams: [],
          otherCourses: [],
          totalCourses: 0
        });
        return;
      }
      let entry = clients.get("xxt");
      if (!entry) entry = await loadClient("xxt");
      const data = await getXxtCourseStatus(entry.client, {
        force: url.searchParams.get("force") === "1",
        sessionKey: entry.client.sessionFingerprint,
        accountKey: status.user?.uid || status.user?.name || null
      });
      sendJson(res, 200, { loggedIn: true, ...data });
      return;
    }
    if (url.pathname === "/api/xxt/login/start" && req.method === "POST") {
      sendJson(res, 200, await startXxtQrLogin());
      return;
    }
    if (url.pathname === "/api/xxt/login/status" && req.method === "GET") {
      const result = await pollXxtQrLogin(url.searchParams.get("id") || "");
      if (result.ok && result.status === "success") {
        await loadClient("xxt");
        clearXxtCourseCache();
        cache = { data: null, at: 0, promise: null };
      }
      sendJson(res, 200, result);
      return;
    }
    if (url.pathname === "/api/xxt/logout" && req.method === "POST") {
      const result = await clearXxtLogin();
      clearXxtCourseCache();
      await loadClient("xxt");
      cache = { data: null, at: 0, promise: null };
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    if (url.pathname === "/api/evo/status" && req.method === "GET") {
      sendJson(res, 200, await getEvoStatus());
      return;
    }
    if (url.pathname === "/api/evo/login" && req.method === "POST") {
      const body = await readJsonBody(req);
      const server = String(body.server || "").trim();
      const port = String(body.port || "").trim();
      const username = String(body.username || "").trim();
      const password = typeof body.password === "string" ? body.password : "";
      const insecureTls = Boolean(body.insecureTls);
      if (!server || !username || !password) {
        sendJson(res, 400, { error: "请填写门禁服务器、账号和密码" });
        return;
      }
      try {
        const status = await loginEvo({ server, port, username, password, insecureTls });
        await loadClient("evo");
        cache = { data: null, at: 0, promise: null };
        sendJson(res, 200, { ok: true, ...status });
      } catch (error) {
        try {
          await fs.appendFile(
            path.join(DATA_DIR, "evo-login-errors.log"),
            `${new Date().toISOString()} ${server}:${port} ${username} insecureTls=${insecureTls} ${error.message}\n`
          );
        } catch {
          // 记录失败不影响返回。
        }
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/records" && req.method === "GET") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 200, { loggedIn: false, records: [], user: {} });
        return;
      }
      try {
        const data = await getEvoRecords({ date: url.searchParams.get("date") || undefined });
        sendJson(res, 200, { loggedIn: true, user: status.user, ...data });
      } catch (error) {
        sendJson(res, 500, {
          loggedIn: true,
          user: status.user,
          records: [],
          error: error.message
        });
      }
      return;
    }
    if (url.pathname === "/api/evo/logout" && req.method === "POST") {
      const result = await clearEvoLogin();
      await loadClient("evo");
      cache = { data: null, at: 0, promise: null };
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    if (url.pathname === "/api/evo/leave/types" && req.method === "GET") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 200, { loggedIn: false, types: [] });
        return;
      }
      try {
        const data = await getEvoLeaveTypes();
        sendJson(res, 200, { loggedIn: true, ...data });
      } catch (error) {
        sendJson(res, 500, { loggedIn: true, types: [], error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/list" && req.method === "GET") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 200, { loggedIn: false, list: [], pages: 1, total: 0 });
        return;
      }
      try {
        const data = await getEvoLeaveList({
          queryFlag: url.searchParams.get("queryFlag") || 1,
          pageNum: url.searchParams.get("pageNum") || 1,
          pageSize: url.searchParams.get("pageSize") || 20
        });
        sendJson(res, 200, { loggedIn: true, ...data });
      } catch (error) {
        sendJson(res, 500, {
          loggedIn: true,
          list: [],
          pages: 1,
          total: 0,
          error: error.message
        });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/apply" && req.method === "POST") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 401, { error: "请先登录门禁账号" });
        return;
      }
      const body = await readJsonBody(req);
      try {
        const result = await applyEvoLeave({
          leaveType: body.leaveType,
          startTime: body.startTime,
          endTime: body.endTime,
          reason: body.reason,
          approvalPhoto: body.approvalPhoto || ""
        });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/cancel" && req.method === "POST") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 401, { error: "请先登录门禁账号" });
        return;
      }
      const body = await readJsonBody(req);
      try {
        const result = await cancelEvoLeave({ approvalId: body.approvalId });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/detail" && req.method === "GET") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 401, { error: "请先登录门禁账号" });
        return;
      }
      try {
        const result = await getEvoLeaveDetail({
          approvalId: url.searchParams.get("approvalId") || ""
        });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/update" && req.method === "POST") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 401, { error: "请先登录门禁账号" });
        return;
      }
      const body = await readJsonBody(req);
      try {
        const result = await updateEvoLeave({
          approvalId: body.approvalId,
          leaveType: body.leaveType,
          startTime: body.startTime,
          endTime: body.endTime,
          reason: body.reason,
          approvalPhoto: body.approvalPhoto || ""
        });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/approve" && req.method === "POST") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 401, { error: "请先登录门禁账号" });
        return;
      }
      const body = await readJsonBody(req);
      try {
        const result = await approveEvoLeave({
          approvalId: body.approvalId,
          decision: body.decision
        });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/evo/leave/photo" && req.method === "POST") {
      const status = await getEvoStatus();
      if (!status.loggedIn) {
        sendJson(res, 401, { error: "请先登录门禁账号" });
        return;
      }
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      try {
        const result = await uploadEvoLeavePhoto({
          name: body.name,
          type: body.type,
          data: body.data
        });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, 400, { error: error.message });
      }
      return;
    }
    if (url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true, clients: [...clients.keys()], time: new Date().toISOString() });
      return;
    }
    if (url.pathname === "/api/reload" && req.method === "POST") {
      const loaded = [];
      for (const key of Object.keys(PROFILE_FILES)) {
        await loadClient(key);
        loaded.push(key);
      }
      cache = { data: null, at: 0, promise: null };
      sendJson(res, 200, { reloaded: true, clients: loaded });
      return;
    }
    const staticFiles = {
      "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json; charset=utf-8", "no-cache"],
      "/sw.js": ["sw.js", "text/javascript; charset=utf-8", "no-cache"],
      "/icon-192.png": ["icon-192.png", "image/png", "public, max-age=86400"],
      "/icon-512.png": ["icon-512.png", "image/png", "public, max-age=86400"]
    };
    if (staticFiles[url.pathname]) {
      const [file, contentType, cacheControl] = staticFiles[url.pathname];
      try {
        const data = await fs.readFile(path.join(PROJECT_ROOT, "public", file));
        res.writeHead(200, {
          "content-type": contentType,
          "cache-control": cacheControl,
          "x-content-type-options": "nosniff"
        });
        res.end(data);
      } catch {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("Not found");
      }
      return;
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const html = await fs.readFile(path.join(PROJECT_ROOT, "public", "dashboard.html"), "utf8");
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: http: https:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
      });
      res.end(html);
      return;
    }
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    console.error("[dashboard] request failed:", error);
    sendJson(res, error.statusCode || 500, { error: error.message });
  }
});

async function main() {
  for (const key of Object.keys(PROFILE_FILES)) {
    try {
      await loadClient(key);
      console.error(`[dashboard] loaded ${key}`);
    } catch (error) {
      console.error(`[dashboard] load ${key} failed: ${error.message}`);
    }
  }
  await loadLastGoodDashboard();
  server.listen(PORT, HOST, () => {
    console.log(`[dashboard] http://${HOST}:${PORT}`);
  });
}

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});

main().catch((error) => {
  console.error("[dashboard] failed:", error);
  process.exit(1);
});
