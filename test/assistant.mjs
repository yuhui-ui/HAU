import assert from "node:assert/strict";
import { answerQuestion } from "../src/assistant.js";

const data = {
  updatedAt: new Date().toISOString(),
  account: { name: "测试学生", studentId: "20260001", className: "车辆1251" },
  academics: {
    schedule: [
      {
        slot: "第二大节 10:00-11:40",
        days: [
          "线性代数 1-13(周) YFJ0102（考研教室） 线性代数 嵇绍春",
          "大学物理1（下） 1-14(周) YFJ0201 大学物理1（下） 李忠文",
          "",
          "",
          "",
          "",
          ""
        ]
      }
    ],
    exams: [
      {
        name: "线性代数",
        time: "2027-01-11 14:00~16:00",
        room: "YF0208",
        seat: "21",
        teacher: "嵇绍春"
      }
    ],
    grades: {
      count: 3,
      totalCredits: 5,
      averageGpa: 3.2,
      items: [
        {
          name: "创新思维与创业",
          score: "优秀",
          credits: "1",
          term: "2025-2026-2",
          gpa: "",
          electiveCategory: "创新实践类"
        },
        {
          name: "音乐鉴赏",
          score: "90",
          credits: "2",
          term: "2025-2026-2",
          gpa: "3.5",
          electiveCategory: "公共艺术课程"
        },
        {
          name: "西方哲学",
          score: "88",
          credits: "2",
          term: "2025-2026-1",
          gpa: "3.3",
          electiveCategory: "人文社科类"
        }
      ]
    },
    creditSummary: {
      electives: [
        { label: "公共艺术", credits: 2, courses: 1 },
        { label: "人文社科", credits: 2, courses: 1 },
        { label: "创新实践", credits: 1, courses: 1 }
      ],
      totalElectiveCredits: 5,
      innovationCredits: 3,
      innovationItems: [{ projectName: "计算机二级", credits: "2", creditType: "职业技能证书类" }]
    },
    selected: [{ name: "线性代数", credits: "3" }]
  },
  morning: {
    today: { status: "未签到", text: "今天还没有签到" },
    summary: { count: 48, attendance: 47.1 },
    warning: { count: 48, required: 48 }
  },
  exercise: {
    today: { status: "未签到", text: "今天还没有签到" },
    summary: { count: 60, attendance: 64.5, open: 93 }
  },
  pu: { loggedIn: true, score: { total: 299, activity: 299, apply: 0, habit: 0 }, activities: {} },
  xxt: { loggedIn: true }
};

const options = {
  getData: async () => data,
  getPortalECard: async () => ({
    balance: "3.96",
    monthBalance: "19.52",
    lastIncome: [{ time: "20261227124556", amount: "5" }],
    lastExpenditure: [
      { time: "2026-12-27 12:52", amount: "-0.51", address: "南苑浴室" },
      { time: "2026-12-27 12:50", amount: "-0.28", address: "南苑浴室" }
    ]
  })
};

const exam = await answerQuestion("线代什么时候考试", options);
assert.match(exam.answer, /线性代数/);
assert.match(exam.answer, /YF0208/);

const card = await answerQuestion("校园卡余额多少", options);
assert.match(card.answer, /3\.96/);

const credit = await answerQuestion("创新实践是什么课", options);
assert.match(credit.answer, /创新思维与创业/);

const art = await answerQuestion("公共艺术是什么课", options);
assert.match(art.answer, /音乐鉴赏/);

const morning = await answerQuestion("晨跑还差几次", options);
assert.match(morning.answer, /还差：0 次/);

const schedule = await answerQuestion("明天有什么课", options);
assert.match(schedule.answer, /线性代数/);

const spending = await answerQuestion("我的最近消费", options);
assert.match(spending.answer, /南苑浴室/);

console.log(JSON.stringify({ ok: true, questions: 7 }));
