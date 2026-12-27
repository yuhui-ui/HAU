const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const EXAM_ALIASES = {
  线代: "线性代数",
  大物: "大学物理",
  马原: "马克思主义基本原理",
  习概: "习近平新时代中国特色社会主义思想概论",
  习思想: "习近平新时代中国特色社会主义思想概论",
  高数: "高等数学",
  概率: "概率论",
  体育: "大学体育",
  电工: "电工电子技术",
  单片: "车用单片机原理与嵌入式系统"
};

const SUGGESTIONS = [
  "明天有什么课",
  "线代什么时候考试",
  "我的校园卡余额多少",
  "创新实践是什么课",
  "晨跑还差几次",
  "学习通有什么作业"
];

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[，。？！、,.!?；;：:()（）【】\[\]“”"'~～]/g, "");
}

function hasAny(text, words) {
  return words.some((word) => text.includes(normalize(word)));
}

function shanghaiNow() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000);
}

function shanghaiDateParts() {
  const d = shanghaiNow();
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: (d.getUTCDay() + 6) % 7,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes()
  };
}

function shanghaiDateString(offsetDays = 0) {
  const d = new Date(Date.now() + (8 * 60 + offsetDays * 24 * 60) * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate()
  ).padStart(2, "0")}`;
}

async function answerEvo(question, options, data) {
  if (hasAny(normalize(question), ["请假"])) {
    return data?.evo?.loggedIn
      ? "请假申请和审批记录可在面板的门禁请假区查看。"
      : "门禁当前未登录，请先在面板登录大华 EVO。";
  }
  if (options.getEvoRecords) {
    const date = hasAny(normalize(question), ["昨天", "昨日"])
      ? shanghaiDateString(-1)
      : shanghaiDateString(0);
    const result = await options.getEvoRecords(date);
    const records = result.records || [];
    if (!records.length) return `${date} 没有查到门禁通行记录。`;
    return `${date} 门禁通行记录（${records.length} 条）：\n${records
      .slice(0, 8)
      .map(
        (item) =>
          `- ${item.time || ""} ${item.direction || ""}${item.channel ? `，${item.channel}` : ""}${
            item.temperature ? `，体温 ${item.temperature}` : ""
          }`
      )
      .join("\n")}`;
  }
  return data?.evo?.loggedIn
    ? "门禁已登录。通行记录和请假详情可在面板的门禁区查看。"
    : "门禁当前未登录，请先在面板登录大华 EVO。";
}

function todayLabel() {
  const d = shanghaiNow();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate()
  ).padStart(2, "0")} ${WEEKDAYS[(d.getUTCDay() + 6) % 7]}`;
}

function fmtNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value ?? "-");
  return String(Number(number.toFixed(2)));
}

function findCourseName(question, objects) {
  const q = normalize(question);
  const names = [...new Set((objects || []).map((item) => item?.name).filter(Boolean))];
  let best = "";
  for (const name of names) {
    const normalized = normalize(name);
    if (normalized && q.includes(normalized) && normalized.length > best.length) {
      best = name;
    }
  }
  if (best) return best;
  for (const [alias, target] of Object.entries(EXAM_ALIASES)) {
    if (!q.includes(normalize(alias))) continue;
    const found = names.find((name) => normalize(name).includes(normalize(target)));
    if (found) return found;
  }
  return "";
}

function parseDay(question) {
  const q = normalize(question);
  const today = shanghaiDateParts().weekday;
  if (q.includes("大后天")) return { index: (today + 3) % 7, label: "大后天" };
  if (q.includes("后天")) return { index: (today + 2) % 7, label: "后天" };
  if (q.includes("明天") || q.includes("明日")) return { index: (today + 1) % 7, label: "明天" };
  if (q.includes("昨天") || q.includes("昨日")) return { index: (today + 6) % 7, label: "昨天" };
  if (q.includes("今天") || q.includes("今日")) return { index: today, label: "今天" };
  const match = q.match(/(?:周|星期|礼拜)([一二三四五六日天])/);
  if (match) {
    const map = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 };
    return { index: map[match[1]], label: `周${match[1] === "天" ? "日" : match[1]}` };
  }
  return null;
}

function extractScheduleCell(cell) {
  const text = String(cell || "").trim();
  if (!text) return null;
  const match = text.match(/^(.+?)\s+\d+-\d+\((?:周|单周|双周)\)\s*([^\s]+)/);
  if (match) {
    return { name: match[1].trim(), room: match[2].trim() };
  }
  return { name: text.split(/\s+/)[0], room: "" };
}

function scheduleForDay(data, dayIndex) {
  const result = [];
  for (const row of data?.academics?.schedule || []) {
    const cell = row?.days?.[dayIndex];
    const course = extractScheduleCell(cell);
    if (course) result.push({ slot: row.slot || "", ...course });
  }
  return result;
}

function scheduleForCourse(data, courseName) {
  const target = normalize(courseName);
  const result = [];
  for (const row of data?.academics?.schedule || []) {
    for (let day = 0; day < 7; day += 1) {
      const course = extractScheduleCell(row?.days?.[day]);
      if (!course) continue;
      const name = normalize(course.name);
      if (name.includes(target) || target.includes(name)) {
        result.push({ day: WEEKDAYS[day], slot: row.slot || "", ...course });
      }
    }
  }
  return result;
}

function parseExamTime(value) {
  const match = String(value || "").match(
    /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/
  );
  if (!match) return null;
  return new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+08:00`);
}

function relativeDay(date) {
  if (!date) return "";
  const diff = Math.round((date.getTime() - Date.now()) / 86400000);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff > 1) return `${diff} 天后`;
  if (diff === -1) return "昨天";
  return `${Math.abs(diff)} 天前`;
}

function examLine(exam, withRelative = true) {
  const when = parseExamTime(exam.time);
  const relative = withRelative && when ? `（${relativeDay(when)}）` : "";
  return `${exam.name}：${exam.time}${relative}，${exam.room || "地点待定"}，座位 ${
    exam.seat || "待定"
  }，教师 ${exam.teacher || "待定"}`;
}

function answerExam(question, data) {
  const q = normalize(question);
  const exams = data?.academics?.exams || [];
  if (!exams.length) return "当前没有查到考试安排。";
  const course = findCourseName(question, exams);
  if (course) {
    const exam = exams.find((item) => item.name === course);
    if (exam) return `考试安排：${examLine(exam)}。`;
  }
  const dayOffsets = [
    ["大后天", 3],
    ["后天", 2],
    ["明天", 1],
    ["明日", 1],
    ["今天", 0],
    ["今日", 0],
    ["昨天", -1],
    ["昨日", -1]
  ];
  for (const [word, offset] of dayOffsets) {
    if (!q.includes(word)) continue;
    const target = shanghaiDateString(offset);
    const matches = exams.filter((exam) => String(exam.time || "").startsWith(target));
    if (!matches.length) return `${target} 没有考试。`;
    return `${target} 的考试：\n${matches.map((exam) => `- ${examLine(exam, false)}`).join("\n")}`;
  }
  if (hasAny(q, ["下一场", "最近", "下次", "接下来"])) {
    const now = Date.now();
    const sorted = exams
      .map((exam) => ({ exam, time: parseExamTime(exam.time)?.getTime() || 0 }))
      .sort((a, b) => a.time - b.time);
    const next = sorted.find((item) => item.time >= now) || sorted[0];
    return `下一场考试：${examLine(next.exam)}。`;
  }
  if (hasAny(q, ["所有", "全部", "安排", "列表"])) {
    return `考试安排（${exams.length} 场）：\n${exams.map((exam) => `- ${examLine(exam)}`).join("\n")}`;
  }
  return `考试安排：\n${exams.map((exam) => `- ${examLine(exam)}`).join("\n")}`;
}

function answerSchedule(question, data) {
  const q = normalize(question);
  const courseName = findCourseName(question, [
    ...(data?.academics?.exams || []),
    ...(data?.academics?.grades?.items || []),
    ...(data?.academics?.selected || [])
  ]);
  const day = parseDay(question);
  if (courseName && !day) {
    const matches = scheduleForCourse(data, courseName);
    if (matches.length) {
      return `${courseName} 的上课时间：\n${matches
        .map((item) => `- ${item.day} ${item.slot}${item.room ? `，${item.room}` : ""}`)
        .join("\n")}`;
    }
  }
  if (hasAny(q, ["本周", "这周", "全周", "一周"])) {
    const lines = [];
    for (let i = 0; i < 7; i += 1) {
      const courses = scheduleForDay(data, i);
      lines.push(`${WEEKDAYS[i]}：${courses.length ? courses.map((c) => `${c.slot} ${c.name}${c.room ? `（${c.room}）` : ""}`).join("；") : "无课"}`);
    }
    return `本周课表：\n${lines.join("\n")}`;
  }
  const targetDay = day || { index: shanghaiDateParts().weekday, label: "今天" };
  const courses = scheduleForDay(data, targetDay.index);
  if (!courses.length) return `${targetDay.label}（${WEEKDAYS[targetDay.index]}）没有课。`;
  return `${targetDay.label}（${WEEKDAYS[targetDay.index]}）的课：\n${courses
    .map((item) => `- ${item.slot} ${item.name}${item.room ? `，${item.room}` : ""}`)
    .join("\n")}`;
}

function answerGrades(question, data) {
  const q = normalize(question);
  const grades = data?.academics?.grades || {};
  const items = grades.items || [];
  if (!items.length) return "当前没有查到成绩数据。";
  if (hasAny(q, ["挂科", "不及格", "没过"])) {
    const failed = items.filter((item) => {
      const score = Number(item.score);
      return Number.isFinite(score) && score < 60;
    });
    if (!failed.length) return "目前查到的成绩里没有挂科记录。";
    return `挂科课程（${failed.length} 门）：\n${failed
      .map((item) => `- ${item.name}：${item.score}，${item.term || ""}`)
      .join("\n")}`;
  }
  if (hasAny(q, ["平均绩点", "绩点", "gpa"])) {
    const gpa = grades.averageGpa == null ? "暂无" : fmtNumber(grades.averageGpa);
    return `成绩概览：共 ${grades.count || items.length} 门，平均绩点 ${gpa}，已出成绩总学分 ${fmtNumber(
      grades.totalCredits || 0
    )}。`;
  }
  const courseName = findCourseName(question, items);
  if (courseName) {
    const item = items.find((entry) => entry.name === courseName);
    if (item) {
      return `${item.name}：成绩 ${item.score || "-"}，学分 ${item.credits || "-"}，学期 ${
        item.term || "-"
      }，绩点 ${item.gpa || "-"}。`;
    }
  }
  return `成绩概览：共 ${grades.count || items.length} 门，平均绩点 ${
    grades.averageGpa == null ? "暂无" : fmtNumber(grades.averageGpa)
  }，总学分 ${fmtNumber(grades.totalCredits || 0)}。可以问我具体课程的成绩。`;
}

function electiveLabel(summary, keywords) {
  return (summary?.electives || []).find((item) =>
    keywords.some((keyword) => normalize(item.label).includes(normalize(keyword)))
  );
}

function answerCredits(question, data) {
  const q = normalize(question);
  const summary = data?.academics?.creditSummary || {};
  const grades = data?.academics?.grades?.items || [];
  if (hasAny(q, ["创新学分"])) {
    const items = summary.innovationItems || [];
    const detail = items
      .map((item) => `- ${item.projectName}：${fmtNumber(item.credits)} 学分（${item.creditType || "证书"}）`)
      .join("\n");
    return `创新学分：${fmtNumber(summary.innovationCredits || 0)} 学分。${detail ? `\n${detail}` : ""}`;
  }
  if (hasAny(q, ["创新实践"])) {
    const matches = grades.filter((item) => normalize(item.electiveCategory).includes("创新实践"));
    const total = matches.reduce((sum, item) => sum + (Number(item.credits) || 0), 0);
    if (!matches.length) return "目前没有查到“创新实践类”的课程学分。";
    return `创新实践类：${fmtNumber(total)} 学分。\n${matches
      .map(
        (item) =>
          `- ${item.name}：${item.score || "-"}，${fmtNumber(item.credits || 0)} 学分（${item.term || "-"}）`
      )
      .join("\n")}`;
  }
  if (hasAny(q, ["公共选修", "公选"])) {
    const details = (summary.electives || [])
      .map((item) => `- ${item.label}：${fmtNumber(item.credits)} 学分（${item.courses} 门）`)
      .join("\n");
    return `公共选修合计：${fmtNumber(summary.totalElectiveCredits || 0)} 学分。${
      details ? `\n${details}` : ""
    }`;
  }
  for (const keyword of ["公共艺术", "人文社科", "自然科学", "社会科学", "创新实践"]) {
    if (!q.includes(normalize(keyword))) continue;
    const item = electiveLabel(summary, [keyword]);
    if (item) {
      const matches = grades.filter((entry) =>
        normalize(entry.electiveCategory).includes(normalize(keyword))
      );
      const detail = matches
        .map(
          (entry) =>
            `- ${entry.name}：${entry.score || "-"}，${fmtNumber(entry.credits || 0)} 学分（${entry.term || "-"}）`
        )
        .join("\n");
      return `${item.label}：${fmtNumber(item.credits)} 学分，${item.courses} 门。${
        detail ? `\n${detail}` : ""
      }`;
    }
  }
  if (hasAny(q, ["总学分", "总学分", "已修学分", "已获学分"])) {
    return `已出成绩总学分：${fmtNumber(
      data?.academics?.grades?.totalCredits || 0
    )} 学分（共 ${data?.academics?.grades?.count || 0} 门）。`;
  }
  const lines = [`创新学分：${fmtNumber(summary.innovationCredits || 0)}`];
  for (const item of summary.electives || []) {
    lines.push(`${item.label}：${fmtNumber(item.credits)} 学分（${item.courses} 门）`);
  }
  lines.push(`公共选修合计：${fmtNumber(summary.totalElectiveCredits || 0)}`);
  return `学分概览：\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

function answerMorning(question, data) {
  const q = normalize(question);
  const morning = data?.morning || {};
  const summary = morning.summary || {};
  const warning = morning.warning || {};
  const count = warning.count ?? summary.count ?? null;
  const required = warning.required ?? null;
  const lines = [];
  lines.push(`晨跑完成：${count ?? "-"}${required ? ` / ${required}` : ""} 次`);
  if (summary.attendance != null) lines.push(`出勤率：${fmtNumber(summary.attendance)}%`);
  lines.push(`今日状态：${morning.today?.text || morning.today?.status || "未知"}`);
  if (required != null && count != null) {
    lines.push(`还差：${Math.max(0, Number(required) - Number(count))} 次`);
  }
  if (morning.last?.date) {
    lines.push(`最近一次：${morning.last.date} ${morning.last.first || ""}（${morning.last.status || ""}）`);
  }
  return `晨跑：\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

function answerExercise(question, data) {
  const exercise = data?.exercise || {};
  const summary = exercise.summary || {};
  const lines = [
    `课外锻炼完成：${summary.count ?? "-"} 次`,
    `出勤率：${summary.attendance == null ? "-" : fmtNumber(summary.attendance) + "%"}`,
    `开放次数：${summary.open ?? "-"}`,
    `今日状态：${exercise.today?.text || exercise.today?.status || "未知"}`
  ];
  if (exercise.last?.date) {
    lines.push(`最近一次：${exercise.last.date} ${exercise.last.first || ""}（${exercise.last.status || ""}）`);
  }
  return `课外锻炼：\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

function answerPu(question, data) {
  const q = normalize(question);
  const pu = data?.pu || {};
  if (!pu.loggedIn) return "PU 校园目前未登录。";
  const score = pu.score || {};
  const activities = pu.activities || {};
  if (hasAny(q, ["待审核", "待审"])) {
    return `PU 待审核活动：${(activities.pending || []).length} 个。`;
  }
  if (hasAny(q, ["已通过", "通过"])) {
    return `PU 已通过活动：${(activities.approved || []).length} 个。`;
  }
  if (hasAny(q, ["未通过", "驳回"])) {
    return `PU 未通过活动：${(activities.rejected || []).length} 个。`;
  }
  return `PU 成绩：总分 ${fmtNumber(score.total || 0)}，活动类 ${fmtNumber(
    score.activity || 0
  )}，成果类 ${fmtNumber(score.apply || 0)}，行为习惯 ${fmtNumber(score.habit || 0)}。\n活动：待审核 ${
    (activities.pending || []).length
  }，已通过 ${(activities.approved || []).length}，未通过 ${
    (activities.rejected || []).length
  }，我发起的 ${(activities.initiated || []).length}。`;
}

async function answerXxt(options, data) {
  if (!options.getXxt) {
    return data?.xxt?.loggedIn
      ? "学习通已登录。作业和考试课程可在面板的“学习通”区域查看。"
      : "学习通当前未登录，请先在面板扫码登录。";
  }
  const xxt = await options.getXxt();
  if (!xxt.loggedIn) return "学习通当前未登录，请先在面板扫码登录。";
  const works = [];
  for (const course of xxt.coursesWithWork || []) {
    for (const work of course.unfinishedWorks || []) {
      works.push({
        course: course.name,
        title: work.title,
        status: work.status,
        end: work.end
      });
    }
  }
  const exams = [];
  for (const course of xxt.coursesWithExams || []) {
    for (const exam of course.upcomingExams || []) {
      exams.push({
        course: course.name,
        title: exam.title,
        status: exam.status,
        time: exam.time
      });
    }
  }
  if (!works.length && !exams.length) {
    return `学习通没有待做作业或未开始的考试（已扫描 ${xxt.totalCourses || 0} 门课程）。`;
  }
  const lines = [];
  if (works.length) {
    lines.push(`学习通待做作业（${works.length} 项）：`);
    for (const item of works.slice(0, 8)) {
      lines.push(
        `- ${item.course}：${item.title}${item.end ? `，截止 ${item.end}` : ""}${item.status ? `，${item.status}` : ""}`
      );
    }
  }
  if (exams.length) {
    lines.push(`学习通待考试（${exams.length} 项）：`);
    for (const item of exams.slice(0, 8)) {
      lines.push(
        `- ${item.course}：${item.title}${item.time ? `，${item.time}` : ""}${item.status ? `，${item.status}` : ""}`
      );
    }
  }
  return lines.join("\n");
}

function formatPortalTime(value) {
  const text = String(value || "");
  const match = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (match) return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`;
  return text;
}

async function answerCard(question, options) {
  const q = normalize(question);
  const card = await options.getPortalECard();
  const lines = [`一卡通余额：¥${fmtNumber(card.balance)}`];
  if (card.monthBalance != null) lines.push(`本月消费：¥${fmtNumber(card.monthBalance)}`);
  const income = (card.lastIncome || [])[0];
  if (income) {
    lines.push(`最近充值：¥${fmtNumber(income.amount)}（${formatPortalTime(income.time)}）`);
  }
  const expenses = card.lastExpenditure || [];
  if (expenses.length) {
    const last = expenses[0];
    lines.push(
      `最近消费：¥${fmtNumber(Math.abs(Number(last.amount) || 0))}（${
        last.address || last.payWay || "校园卡"
      }，${last.time || ""}）`
    );
  }
  if (hasAny(q, ["明细", "最近消费", "流水", "交易"])) {
    if (expenses.length) {
      lines.push("最近消费记录：");
      for (const item of expenses.slice(0, 5)) {
        lines.push(`- ${item.time || ""} ${item.address || item.payWay || ""} ¥${fmtNumber(
          Math.abs(Number(item.amount) || 0)
        )}`);
      }
    }
  }
  return lines.join("\n");
}

function answerAccount(question, data) {
  const account = data?.account || {};
  return `当前账号：${account.name || "-"}，学号 ${account.studentId || "-"}${
    account.className ? `，班级 ${account.className}` : ""
  }。`;
}

function answerToday(question, data) {
  const day = parseDay(question) || { index: shanghaiDateParts().weekday, label: "今天" };
  const courses = scheduleForDay(data, day.index);
  const exams = (data?.academics?.exams || []).filter((exam) => {
    const time = parseExamTime(exam.time);
    if (!time) return false;
    return (time.getUTCDay() + 6) % 7 === day.index;
  });
  const lines = [`${day.label}（${WEEKDAYS[day.index]}）安排：`];
  if (courses.length) {
    lines.push(`课程：${courses.map((c) => `${c.slot} ${c.name}`).join("；")}`);
  } else {
    lines.push("课程：无");
  }
  if (exams.length) {
    lines.push(`考试：${exams.map((exam) => examLine(exam, false)).join("；")}`);
  }
  lines.push(`晨跑：${data?.morning?.today?.text || "未知"}`);
  lines.push(`课外锻炼：${data?.exercise?.today?.text || "未知"}`);
  return lines.join("\n");
}

function fallbackAnswer() {
  return [
    "我可以实时查询这些：",
    "- 课表、考试、成绩、学分、已选课程",
    "- 晨跑、课外锻炼、PU 校园",
    "- 校园卡余额、最近消费",
    "- 当前账号、今天安排",
    "",
    "你可以问：明天有什么课 / 线代什么时候考试 / 校园卡余额多少 / 晨跑还差几次。"
  ].join("\n");
}

function withFreshness(answer, data) {
  if (!data?.updatedAt) return answer;
  const date = new Date(data.updatedAt);
  if (Number.isNaN(date.getTime())) return answer;
  const formatted = date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false
  });
  let suffix = `\n\n数据更新时间：${formatted}`;
  if (data.staleSections?.length) {
    suffix += `\n部分数据暂时使用最近一次成功结果（${data.staleSections.join("、")}）。`;
  }
  return answer + suffix;
}

export async function answerQuestion(question, options = {}) {
  const raw = String(question || "").trim();
  const q = normalize(raw);
  if (!q) throw new Error("请输入问题");

  if (hasAny(q, ["帮助", "你能做什么", "会什么", "怎么问", "功能"])) {
    return { intent: "help", answer: fallbackAnswer(), suggestions: SUGGESTIONS };
  }

  if (hasAny(q, ["校园卡", "一卡通", "余额", "饭卡", "卡里还有", "最近消费", "消费", "充值", "流水", "交易"])) {
    if (!options.getPortalECard) {
      throw new Error("综合服务门户一卡通接口未配置");
    }
    try {
      const answer = await answerCard(raw, options);
      return {
        intent: "card",
        answer,
        suggestions: ["我的最近消费", "本月消费多少", "校园卡余额多少"]
      };
    } catch (error) {
      return {
        intent: "card",
        answer: `暂时查不到一卡通余额：${error.message}`,
        suggestions: ["校园卡余额多少"]
      };
    }
  }

  if (hasAny(q, ["现在几点", "现在时间", "当前时间"])) {
    const d = shanghaiNow();
    return {
      intent: "time",
      answer: `现在是 ${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
        2,
        "0"
      )}-${String(d.getUTCDate()).padStart(2, "0")} ${WEEKDAYS[(d.getUTCDay() + 6) % 7]} ${String(
        d.getUTCHours()
      ).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}（北京时间）。`,
      suggestions: SUGGESTIONS
    };
  }

  if (!options.getData) throw new Error("数据接口未配置");
  const data = await options.getData();

  let intent = "general";
  let answer = "";
  if (hasAny(q, ["我是谁", "当前账号", "我的账号", "学号", "姓名", "班级"])) {
    intent = "account";
    answer = answerAccount(raw, data);
  } else if (
    hasAny(q, ["考试", "下一场", "最近考试", "线代", "大物", "马原", "习概", "习思想"]) ||
    (EXAM_ALIASES && Object.keys(EXAM_ALIASES).some((alias) => q.includes(normalize(alias))))
  ) {
    intent = "exam";
    answer = answerExam(raw, data);
  } else if (
    !hasAny(q, ["成绩", "分数", "绩点", "挂科", "多少分", "过没过"]) &&
    !hasAny(q, ["学分", "创新学分", "公共选修", "公选", "创新实践", "公共艺术", "人文社科", "自然科学", "社会科学"]) &&
    !hasAny(q, ["门禁", "请假", "进出", "通行", "晨跑", "跑步", "签到", "课外锻炼", "锻炼", "阳光体育", "pu", "学习通", "作业", "超星", "校园卡", "一卡通", "余额", "消费", "充值", "流水", "交易"]) &&
    hasAny(q, [
      "课表",
      "有课",
      "什么课",
      "上课",
      "下一节",
      "下一堂课",
      "今天",
      "明天",
      "后天",
      "本周",
      "这周",
      "课程表",
      "教室"
    ])
  ) {
    intent = "schedule";
    answer = hasAny(q, ["安排", "今天", "明天", "后天"]) && !hasAny(q, ["课", "表", "上课"])
      ? answerToday(raw, data)
      : answerSchedule(raw, data);
  } else if (hasAny(q, ["成绩", "分数", "绩点", "挂科", "多少分", "过没过"])) {
    intent = "grades";
    answer = answerGrades(raw, data);
  } else if (hasAny(q, ["学分", "创新学分", "公共选修", "公选", "创新实践", "公共艺术", "人文社科", "自然科学", "社会科学"])) {
    intent = "credits";
    answer = answerCredits(raw, data);
  } else if (hasAny(q, ["已选", "选课", "选了哪些", "选了哪些课", "我的课程"])) {
    intent = "selected";
    const selected = data?.academics?.selected || [];
    answer = `已选课程（${selected.length} 门）：\n${selected
      .map((item) => `- ${item.name}${item.credits ? `（${item.credits} 学分）` : ""}`)
      .join("\n")}`;
  } else if (hasAny(q, ["晨跑", "跑步", "签到", "阳光晨跑"])) {
    intent = "morning";
    answer = answerMorning(raw, data);
  } else if (hasAny(q, ["课外锻炼", "锻炼", "阳光体育"])) {
    intent = "exercise";
    answer = answerExercise(raw, data);
  } else if (q.includes("pu") || hasAny(q, ["校园跑", "待审核", "活动积分"])) {
    intent = "pu";
    answer = answerPu(raw, data);
  } else if (hasAny(q, ["学习通", "作业", "超星"])) {
    intent = "xxt";
    try {
      answer = await answerXxt(options, data);
    } catch (error) {
      answer = `学习通查询失败：${error.message}`;
    }
  } else if (hasAny(q, ["门禁", "请假", "进出", "通行", "evO"])) {
    intent = "evo";
    try {
      answer = await answerEvo(raw, options, data);
    } catch (error) {
      answer = `门禁查询失败：${error.message}`;
    }
  } else {
    answer = fallbackAnswer();
  }

  return {
    intent,
    answer: withFreshness(answer, data),
    suggestions: SUGGESTIONS
  };
} 
