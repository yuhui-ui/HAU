// 不依赖第三方 HTML 解析器，提取标题、表单、链接和表格，足够用于查看教务页面结构。

function decodeEntities(text) {
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    middot: "·",
    mdash: "—",
    ndash: "–",
    hellip: "…"
  };
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, value) => {
      const code = Number(value);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-z]+);/gi, (match, name) => named[name.toLowerCase()] ?? match);
}

function stripTags(html) {
  return decodeEntities(
    String(html)
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|table|form)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function parseAttributes(attributeText) {
  const attrs = {};
  const regex = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = regex.exec(attributeText || ""))) {
    const name = match[1].toLowerCase();
    if (name === "/") continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function resolveUrl(href, baseUrl) {
  if (!href) return baseUrl;
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function extractForms(html, baseUrl) {
  const forms = [];
  const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let match;
  while ((match = formRegex.exec(html)) && forms.length < 30) {
    const attrs = parseAttributes(match[1]);
    const inner = match[2];
    const fields = [];
    const inputRegex = /<input\b([^>]*)>/gi;
    let input;
    while ((input = inputRegex.exec(inner)) && fields.length < 80) {
      const field = parseAttributes(input[1]);
      fields.push({
        name: field.name || null,
        type: field.type || "text",
        value: field.value || "",
        placeholder: field.placeholder || ""
      });
    }
    const selectRegex = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
    let select;
    while ((select = selectRegex.exec(inner)) && fields.length < 80) {
      const field = parseAttributes(select[1]);
      const options = [];
      const optionRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
      let option;
      while ((option = optionRegex.exec(select[2])) && options.length < 80) {
        const optionAttrs = parseAttributes(option[1]);
        options.push({
          value: optionAttrs.value ?? stripTags(option[2]),
          label: stripTags(option[2])
        });
      }
      fields.push({ name: field.name || null, type: "select", options });
    }
    const textareaRegex = /<textarea\b([^>]*)>/gi;
    let textarea;
    while ((textarea = textareaRegex.exec(inner)) && fields.length < 80) {
      const field = parseAttributes(textarea[1]);
      fields.push({ name: field.name || null, type: "textarea" });
    }
    forms.push({
      action: resolveUrl(attrs.action || "", baseUrl),
      method: (attrs.method || "GET").toUpperCase(),
      id: attrs.id || null,
      fields
    });
  }
  return forms;
}

function extractLinks(html, baseUrl) {
  const links = [];
  const seen = new Set();
  const regex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = regex.exec(html)) && links.length < 100) {
    const attrs = parseAttributes(match[1]);
    const href = attrs.href;
    if (!href || href.startsWith("javascript:") || href.startsWith("#")) continue;
    const absolute = resolveUrl(href, baseUrl);
    const text = stripTags(match[2]).slice(0, 160);
    const key = `${absolute}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ text, href: absolute });
  }
  return links;
}

function extractTables(html) {
  const tables = [];
  const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tableMatch;
  while ((tableMatch = tableRegex.exec(html)) && tables.length < 10) {
    const rows = [];
    const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch;
    while ((rowMatch = rowRegex.exec(tableMatch[1])) && rows.length < 80) {
      const cells = [];
      const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let cellMatch;
      while ((cellMatch = cellRegex.exec(rowMatch[1])) && cells.length < 30) {
        cells.push(stripTags(cellMatch[1]).replace(/\n+/g, " ").slice(0, 300));
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length > 0) tables.push(rows);
  }
  return tables;
}

export function parsePage(html, baseUrl) {
  const text = stripTags(html);
  const titleMatch = String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return {
    title: titleMatch ? stripTags(titleMatch[1]).slice(0, 300) : null,
    text,
    forms: extractForms(html, baseUrl),
    links: extractLinks(html, baseUrl),
    tables: extractTables(html)
  };
}
