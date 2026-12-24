import fs from "node:fs/promises";
import { findMatchingItem, getAvailability, verifyEnrollment } from "./actions.js";
import { mapLimit, randomInt, sleep, toArray } from "./util.js";

const MAX_LOGS = 300;

function normalizeTargets(targets) {
  const seen = new Set();
  const output = [];
  for (const rawTarget of toArray(targets)) {
    let target;
    if (typeof rawTarget === "string") {
      const [courseId, sectionId = ""] = rawTarget.split(":");
      target = { courseId, sectionId };
    } else {
      target = { ...(rawTarget || {}) };
    }
    if (target.courseId === undefined && target.id !== undefined) target.courseId = target.id;
    if (target.courseId === undefined || target.courseId === null || target.courseId === "") continue;
    target.courseId = String(target.courseId);
    target.sectionId = target.sectionId === undefined || target.sectionId === null
      ? ""
      : String(target.sectionId);
    const key = `${target.courseId}::${target.sectionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push({ ...target, key });
  }
  return output;
}

export class MonitorManager {
  constructor({ getClient, getProfile, logFile } = {}) {
    this.getClient = getClient;
    this.getProfile = getProfile;
    this.logFile = logFile;
    this.state = null;
    this._loopPromise = null;
  }

  snapshot() {
    if (!this.state) return { running: false, logs: [] };
    const { _wake, ...rest } = this.state;
    return {
      ...rest,
      logs: rest.logs.slice(-80),
      logCount: rest.logs.length,
      elapsedMs: rest.startedAt ? Date.now() - Date.parse(rest.startedAt) : 0
    };
  }

  start(options = {}) {
    if (this.state?.running) {
      throw new Error("已有监控任务在运行，请先调用 stop_monitor。");
    }
    const profile = this.getProfile();
    const targets = normalizeTargets(options.targets);
    if (targets.length === 0) throw new Error("targets 不能为空");
    if (!profile.actions?.grab) throw new Error("profile 未配置 actions.grab，无法启动监控。");

    const strategy = options.strategy || profile.defaults?.monitorStrategy || "poll";
    if (!["poll", "spam", "hybrid"].includes(strategy)) {
      throw new Error(`不支持的 strategy：${strategy}`);
    }
    if (strategy === "poll" && !profile.actions?.list) {
      throw new Error("poll 策略需要 profile.actions.list；也可以改用 spam。");
    }

    const state = {
      id: `monitor-${Date.now()}`,
      running: true,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      stopReason: null,
      strategy,
      intervalMs: Math.max(200, Number(options.intervalMs) || profile.defaults?.intervalMs || 1500),
      concurrency: Math.max(1, Math.min(Number(options.concurrency) || 3, 20)),
      jitterMs: Math.max(0, Number(options.jitterMs ?? profile.defaults?.jitterMs ?? 0) || 0),
      maxRounds: Math.max(0, Number(options.maxRounds) || 0),
      stopOnSuccess: options.stopOnSuccess !== false,
      verify: options.verify !== false,
      dryRun: Boolean(options.dryRun),
      keyword: options.keyword ?? "",
      rounds: 0,
      attempts: 0,
      failures: 0,
      lastError: null,
      successes: [],
      targets,
      targetStates: {},
      logs: [],
      _wake: null
    };

    this.state = state;
    this._log(state, "info", `监控启动：${targets.length} 个目标，策略 ${strategy}，间隔 ${state.intervalMs}ms`);
    if (state.verify && !profile.actions?.list_enrolled) {
      this._log(state, "warn", "profile 未配置 actions.list_enrolled，选课后无法二次确认。");
    }
    if (state.dryRun) this._log(state, "info", "dryRun 已开启：只检查，不发送选课请求。");

    this._loopPromise = this._run(state).catch((error) => {
      state.lastError = error.message;
      this._log(state, "error", `监控异常退出：${error.message}`);
    });
    return this.snapshot();
  }

  async _run(state) {
    try {
      while (state.running) {
        state.rounds += 1;
        await this._tick(state);
        if (!state.running) break;
        if (state.maxRounds > 0 && state.rounds >= state.maxRounds) {
          state.stopReason = "maxRounds";
          state.running = false;
          this._log(state, "info", `达到 maxRounds=${state.maxRounds}，监控停止。`);
          break;
        }
        await this._sleep(state, state.intervalMs + randomInt(state.jitterMs + 1));
      }
    } finally {
      if (state.running) state.running = false;
      state.finishedAt = new Date().toISOString();
      if (!state.stopReason) state.stopReason = "finished";
      this._log(state, "info", `监控结束：${state.stopReason}`);
    }
  }

  async _tick(state) {
    const client = this.getClient();
    const profile = this.getProfile();
    let items = null;

    if (state.strategy === "poll" || state.strategy === "hybrid") {
      try {
        const result = await client.runAction("list", { keyword: state.keyword });
        items = result.items || [];
      } catch (error) {
        state.lastError = error.message;
        if (error.code === "AUTH_EXPIRED") {
          state.stopReason = "auth";
          state.running = false;
          this._log(state, "error", "登录会话失效，监控停止。");
        } else {
          this._log(state, "warn", `课程列表请求失败：${error.message}`);
          if (state.strategy === "poll") return;
        }
      }
    }

    const pending = state.targets.filter((target) => !state.successes.includes(target.key));
    await mapLimit(pending, state.concurrency, async (target) => {
      if (!state.running || state.successes.includes(target.key)) return;

      let item = null;
      let available = null;
      if (items) {
        item = findMatchingItem(items, target);
        available = item ? getAvailability(item, profile) : null;
      }

      if (items) {
        if (!item) {
          state.targetStates[target.key] = {
            status: "not_found",
            round: state.rounds,
            at: new Date().toISOString()
          };
          if (state.strategy === "poll") return;
        } else if (available === false) {
          state.targetStates[target.key] = {
            status: "full",
            round: state.rounds,
            at: new Date().toISOString()
          };
          return;
        } else if (available === null && profile.availability?.pollGrabWhenUnknown === false) {
          state.targetStates[target.key] = {
            status: "unknown",
            round: state.rounds,
            at: new Date().toISOString()
          };
          return;
        }
      } else if (state.strategy === "poll") {
        return;
      }

      if (state.dryRun) {
        state.targetStates[target.key] = {
          status: available === null ? "unknown" : available ? "available" : "full",
          round: state.rounds,
          at: new Date().toISOString()
        };
        return;
      }

      state.attempts += 1;
      try {
        const result = await client.runAction("grab", {
          ...target,
          ...(target.extra || {})
        });

        if (result.success) {
          let verified = null;
          if (state.verify) {
            verified = await verifyEnrollment(client, profile, target, {
              attempts: 3,
              delayMs: 700
            });
          }
          if (verified === false) {
            state.failures += 1;
            state.targetStates[target.key] = {
              status: "unconfirmed",
              round: state.rounds,
              message: result.message || "选课接口返回成功，但已选列表未查到",
              at: new Date().toISOString()
            };
            this._log(
              state,
              "warn",
              `[${target.courseId}/${target.sectionId || "-"}] 选课接口成功但未确认`,
              { message: result.message }
            );
            return;
          }

          if (!state.successes.includes(target.key)) state.successes.push(target.key);
          state.targetStates[target.key] = {
            status: "success",
            round: state.rounds,
            message: result.message || "",
            verified,
            at: new Date().toISOString()
          };
          this._log(state, "info", `[${target.courseId}/${target.sectionId || "-"}] 选课成功`, {
            message: result.message,
            verified
          });

          if (state.stopOnSuccess && state.successes.length >= state.targets.length) {
            state.running = false;
            state.stopReason = "success";
            this._wake(state);
          }
          return;
        }

        state.failures += 1;
        const message = result.message || `HTTP ${result.status}`;
        const previous = state.targetStates[target.key]?.message;
        state.targetStates[target.key] = {
          status: "failed",
          round: state.rounds,
          message,
          at: new Date().toISOString()
        };
        if (previous !== message) {
          this._log(
            state,
            "debug",
            `[${target.courseId}/${target.sectionId || "-"}] 未成功：${message}`
          );
        }
      } catch (error) {
        if (error.code === "AUTH_EXPIRED") {
          state.lastError = error.message;
          state.stopReason = "auth";
          state.running = false;
          this._log(state, "error", "登录会话失效，监控停止。");
          return;
        }
        state.failures += 1;
        state.lastError = error.message;
        state.targetStates[target.key] = {
          status: "error",
          round: state.rounds,
          message: error.message,
          at: new Date().toISOString()
        };
        this._log(
          state,
          "warn",
          `[${target.courseId}/${target.sectionId || "-"}] 请求异常：${error.message}`
        );
      }
    });
  }

  async _sleep(state, ms) {
    if (ms <= 0) return;
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        state._wake = null;
        resolve();
      }, ms);
      state._wake = () => {
        clearTimeout(timer);
        state._wake = null;
        resolve();
      };
    });
  }

  _wake(state) {
    if (typeof state._wake === "function") state._wake();
  }

  async stop() {
    const state = this.state;
    if (!state) return { running: false, logs: [] };
    if (state.running) {
      state.running = false;
      if (!state.stopReason) state.stopReason = "stopped";
      this._wake(state);
      try {
        await Promise.race([this._loopPromise, sleep(4000)]);
      } catch {
        // 监控循环里的异常已经记录。
      }
    }
    return this.snapshot();
  }

  _log(state, level, message, extra = {}) {
    const entry = { time: new Date().toISOString(), level, message, ...extra };
    state.logs.push(entry);
    if (state.logs.length > MAX_LOGS) {
      state.logs.splice(0, state.logs.length - MAX_LOGS);
    }
    if (this.logFile) {
      fs.appendFile(this.logFile, `${JSON.stringify(entry)}\n`, "utf8").catch(() => {});
    }
  }
}
