// 通用小工具：路径取值、模板渲染、条件判断、并发控制。

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomInt(max) {
  return Math.floor(Math.random() * Math.max(1, max));
}

export function toArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export function looseEq(a, b) {
  if (a === b) return true;
  if (a === undefined || a === null || b === undefined || b === null) return false;
  return String(a).trim() === String(b).trim();
}

function parsePath(path) {
  if (path === undefined || path === null || path === "") return [];
  if (Array.isArray(path)) return path;
  const source = String(path).replace(/^\$\.?/, "");
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    if (source[i] === ".") {
      i += 1;
      continue;
    }
    if (source[i] === "[") {
      const end = source.indexOf("]", i);
      if (end === -1) {
        tokens.push(source.slice(i + 1));
        break;
      }
      let inner = source.slice(i + 1, end).trim();
      if (
        (inner.startsWith('"') && inner.endsWith('"')) ||
        (inner.startsWith("'") && inner.endsWith("'"))
      ) {
        inner = inner.slice(1, -1);
      }
      tokens.push(/^\d+$/.test(inner) ? Number(inner) : inner);
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < source.length && source[j] !== "." && source[j] !== "[") j += 1;
    tokens.push(source.slice(i, j));
    i = j;
  }
  return tokens.filter((token) => token !== "");
}

export function getByPath(obj, path) {
  if (path === undefined || path === null || path === "") return obj;
  if (obj === undefined || obj === null) return undefined;
  const tokens = parsePath(path);
  let current = obj;
  for (const token of tokens) {
    if (current === undefined || current === null) return undefined;
    current = current[token];
  }
  return current;
}

export function renderString(template, vars, { encode = false } = {}) {
  if (typeof template !== "string") return template;
  return template.replace(/\{\{\{([^{}]+)\}\}\}|\{\{([^{}]+)\}\}/g, (match, rawKey, key) => {
    const name = String(rawKey ?? key).trim();
    let value;
    if (name.startsWith("env.")) {
      value = process.env[name.slice(4)];
    } else {
      value = getByPath(vars, name);
    }
    if (value === undefined || value === null) return "";
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    // {{{x}}} 永远原样，{{x}} 在路径/查询上下文中做 URL 编码；baseUrl 本身是地址，不编码。
    return rawKey || !encode || name === "baseUrl" ? text : encodeURIComponent(text);
  });
}

export function renderValue(value, vars, options = {}) {
  if (typeof value === "string") return renderString(value, vars, options);
  if (Array.isArray(value)) return value.map((item) => renderValue(item, vars, options));
  if (value && typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = renderValue(item, vars, options);
    }
    return output;
  }
  return value;
}

export function truncate(value, max = 4000) {
  if (value === undefined || value === null) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n... [已截断，原长 ${text.length} 字符]`;
}

export function parseMaybeJson(text) {
  if (typeof text !== "string" || text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function looksLikeHtml(text) {
  return typeof text === "string" && /^\s*(<!doctype\s+html|<html[\s>])/i.test(text);
}

export function matchCondition(value, condition) {
  if (condition === undefined || condition === null) return true;
  if (Array.isArray(condition)) return condition.some((item) => looseEq(value, item));
  if (typeof condition !== "object") return looseEq(value, condition);

  const hasOperator = [
    "equals",
    "notEquals",
    "in",
    "notIn",
    "includes",
    "notIncludes",
    "regex",
    "gt",
    "gte",
    "lt",
    "lte",
    "truthy",
    "exists",
    "empty",
    "all",
    "any"
  ].some((key) => Object.prototype.hasOwnProperty.call(condition, key));

  if (!hasOperator) return value !== undefined && value !== null;

  let ok = true;
  if ("exists" in condition) {
    const exists = value !== undefined && value !== null;
    ok = ok && (condition.exists ? exists : !exists);
  }
  if ("empty" in condition) {
    const empty =
      value === undefined ||
      value === null ||
      value === "" ||
      (Array.isArray(value) && value.length === 0);
    ok = ok && (condition.empty ? empty : !empty);
  }
  if ("equals" in condition) ok = ok && looseEq(value, condition.equals);
  if ("notEquals" in condition) ok = ok && !looseEq(value, condition.notEquals);
  if ("in" in condition) {
    ok = ok && toArray(condition.in).some((item) => looseEq(value, item));
  }
  if ("notIn" in condition) {
    ok = ok && !toArray(condition.notIn).some((item) => looseEq(value, item));
  }
  if ("includes" in condition) {
    if (Array.isArray(value)) {
      ok = ok && value.some((item) => looseEq(item, condition.includes));
    } else {
      ok = ok && String(value ?? "").includes(String(condition.includes));
    }
  }
  if ("notIncludes" in condition) {
    if (Array.isArray(value)) {
      ok = ok && !value.some((item) => looseEq(item, condition.notIncludes));
    } else {
      ok = ok && !String(value ?? "").includes(String(condition.notIncludes));
    }
  }
  if ("regex" in condition) {
    try {
      ok = ok && new RegExp(condition.regex, condition.flags || "").test(String(value ?? ""));
    } catch {
      ok = false;
    }
  }
  if ("gt" in condition) ok = ok && Number(value) > Number(condition.gt);
  if ("gte" in condition) ok = ok && Number(value) >= Number(condition.gte);
  if ("lt" in condition) ok = ok && Number(value) < Number(condition.lt);
  if ("lte" in condition) ok = ok && Number(value) <= Number(condition.lte);
  if ("truthy" in condition) ok = ok && Boolean(value) === Boolean(condition.truthy);
  if ("all" in condition) {
    ok = ok && toArray(condition.all).every((item) => matchCondition(value, item));
  }
  if ("any" in condition) {
    ok = ok && toArray(condition.any).some((item) => matchCondition(value, item));
  }
  return ok;
}

// 从响应对象里找第一个像“列表”的数组，供未配置 itemsPath 的 profile 兜底。
export function extractItems(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const queue = [{ value: data, depth: 0 }];
  while (queue.length > 0) {
    const { value, depth } = queue.shift();
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== "object" || depth >= 5) continue;
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (Array.isArray(child)) return child;
      if (child && typeof child === "object") queue.push({ value: child, depth: depth + 1 });
    }
  }
  return [];
}

export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  const concurrency = Math.max(1, Math.min(Number(limit) || 1, items.length || 1));
  let nextIndex = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepMerge(base, override) {
  if (!isPlainObject(base)) return structuredClone(override);
  if (!isPlainObject(override)) return structuredClone(override);
  const output = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(output[key])) {
      output[key] = deepMerge(output[key], value);
    } else {
      output[key] = structuredClone(value);
    }
  }
  return output;
}
