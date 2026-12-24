import { getByPath, looseEq, sleep, toArray } from "./util.js";

const FIELD_ALIASES = {
  id: ["id", "courseId", "course_id", "kch", "kcbh", "kcbm", "kcdm", "courseCode", "course_code"],
  name: ["name", "courseName", "course_name", "kcmc", "kcm"],
  section: ["section", "sectionId", "section_id", "kxh", "jh", "jxbh", "classId", "class_id"],
  teacher: ["teacher", "teacherName", "teacher_name", "xm", "jsxm", "rkjs"],
  schedule: ["schedule", "time", "sksj", "skdd", "skdd"],
  remaining: ["remaining", "left", "syrs", "yl", "remain", "capacity", "syrs"],
  status: ["status", "xkzt", "state", "selectable"]
};

export function normalizeItems(rawItems, fields = {}) {
  const list = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];
  return list.map((raw, index) => {
    const mapped = {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [key, path] of Object.entries(fields || {})) {
        const paths = Array.isArray(path) ? path : typeof path === "string" ? [path] : [];
        for (const candidate of paths) {
          const value = getByPath(raw, candidate);
          if (value !== undefined) {
            mapped[key] = value;
            break;
          }
        }
      }
      for (const [key, aliases] of Object.entries(FIELD_ALIASES)) {
        if (mapped[key] !== undefined) continue;
        for (const alias of aliases) {
          if (raw[alias] !== undefined) {
            mapped[key] = raw[alias];
            break;
          }
        }
      }
    } else {
      mapped.id = raw;
    }
    return { ...mapped, _raw: raw, _index: index };
  });
}

export function publicItem(item, { includeRaw = false } = {}) {
  const output = {};
  for (const [key, value] of Object.entries(item || {})) {
    if (key === "_raw" || key === "_index" || value === undefined) continue;
    output[key] = value;
  }
  if (includeRaw) output.raw = item?._raw;
  return output;
}

export function findMatchingItem(items, target = {}) {
  const courseId = target.courseId ?? target.id;
  const sectionId = target.sectionId ?? target.section;
  if (courseId === undefined || courseId === null) return undefined;
  return (items || []).find((item) => {
    if (!looseEq(item.id, courseId)) return false;
    if (sectionId !== undefined && sectionId !== null && String(sectionId).trim() !== "") {
      // 已选列表等接口可能只返回课程号、不返回教学班号；此时按课程号兜底匹配。
      if (item.section === undefined || item.section === null || String(item.section).trim() === "") {
        return true;
      }
      return looseEq(item.section, sectionId);
    }
    return true;
  });
}

function parseRemaining(value) {
  if (value === undefined || value === null || value === "") return null;
  const text = String(value).trim();
  const number = Number(text);
  if (!Number.isNaN(number)) return number > 0;
  if (/有|可|余|充足|开放/.test(text)) return true;
  if (/无|满|已选|不可|关闭|0/.test(text)) return false;
  return null;
}

export function getAvailability(item, profile = {}) {
  if (!item) return null;
  const cfg = profile.availability || {};
  const raw = item._raw || item;

  if (cfg.availablePath !== undefined) {
    const value = getByPath(raw, cfg.availablePath);
    if (cfg.availableValue !== undefined) {
      const expected = cfg.availableValue;
      if (Array.isArray(expected)) return expected.some((entry) => looseEq(value, entry));
      return looseEq(value, expected);
    }
    if (typeof value === "boolean") return value;
    if (value !== undefined && value !== null && value !== "") return Boolean(value);
  }

  const remainingValue =
    item.remaining ?? (cfg.remainingField ? getByPath(raw, cfg.remainingField) : undefined);
  const fromRemaining = parseRemaining(remainingValue);
  if (fromRemaining !== null) return fromRemaining;

  const statusValue =
    item.status ?? (cfg.statusField ? getByPath(raw, cfg.statusField) : undefined);
  if (statusValue !== undefined && statusValue !== null && statusValue !== "") {
    const status = String(statusValue).trim();
    const openValues = toArray(cfg.openStatusValues ?? []).map(String);
    const closedValues = toArray(cfg.closedStatusValues ?? []).map(String);
    if (openValues.some((value) => looseEq(status, value))) return true;
    if (closedValues.some((value) => looseEq(status, value))) return false;
    if (/可选|未选|开放|有余|未满/.test(status)) return true;
    if (/已满|不可选|关闭|无余|已选/.test(status)) return false;
  }

  return null;
}

// 选课接口返回成功后，再查一次已选列表确认；profile 没有 list_enrolled 时返回 null（无法确认）。
export async function verifyEnrollment(client, profile, target, options = {}) {
  if (!profile.actions?.list_enrolled) return null;
  const attempts = Math.max(1, options.attempts ?? 3);
  const delayMs = Math.max(0, options.delayMs ?? 700);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const result = await client.runAction("list_enrolled", { ...target });
      if (findMatchingItem(result.items || [], target)) return true;
    } catch (error) {
      if (error.code === "AUTH_EXPIRED") throw error;
    }
    if (attempt < attempts - 1) await sleep(delayMs);
  }
  return false;
}
