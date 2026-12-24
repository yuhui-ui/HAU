import fs from "node:fs/promises";
import path from "node:path";
import { renderString, sleep } from "./util.js";

async function readStorageState(filePath) {
  try {
    const text = await fs.readFile(filePath, "utf8");
    return JSON.parse(text);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    console.error(`[class-grabber] 浏览器会话文件读取失败（将新建）：${error.message}`);
    return undefined;
  }
}

async function waitForLogin(page, context, profile, browserConfig, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const urlPattern = browserConfig.loginSuccessUrl
    ? new RegExp(browserConfig.loginSuccessUrl, "i")
    : null;
  const selector = browserConfig.loginSuccessSelector;
  const cookieNames = browserConfig.loginCookieNames || profile.auth?.cookieNames || [];
  const initialUrl = page.url();

  while (Date.now() < deadline) {
    if (page.isClosed()) throw new Error("浏览器页面已关闭，登录未完成。");
    if (urlPattern && urlPattern.test(page.url())) return;
    if (selector) {
      try {
        const visible = await page.locator(selector).first().isVisible({ timeout: 200 });
        if (visible) return;
      } catch {
        // 页面跳转时 locator 可能短暂失效，继续下一轮。
      }
    }
    if (cookieNames.length > 0) {
      try {
        const cookies = await context.cookies();
        const names = new Set(cookies.map((cookie) => cookie.name));
        if (cookieNames.every((name) => names.has(name))) return;
      } catch {
        // 忽略瞬时读取失败。
      }
    }
    if (!urlPattern && !selector && cookieNames.length === 0 && page.url() !== initialUrl) {
      return;
    }
    await sleep(500);
  }

  throw new Error(
    `等待登录超时（${Math.round(timeoutMs / 1000)} 秒）。请求未登录或登录成功条件配置不正确（auth.browser.loginSuccessUrl / loginSuccessSelector / loginCookieNames）。`
  );
}

export async function browserLogin(profile, client, sessionFile, options = {}) {
  let playwright;
  try {
    playwright = await import("playwright");
  } catch (error) {
    throw new Error(
      `未安装 playwright，无法打开登录浏览器。请在项目目录执行 npm install playwright && npx playwright install chromium。原始错误：${error.message}`
    );
  }

  const browserConfig = profile.auth?.browser || {};
  const headless = options.headless ?? browserConfig.headless ?? false;
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || 300000);
  const browserStateFile = path.join(path.dirname(sessionFile), "browser-state.json");
  const storageState = await readStorageState(browserStateFile);
  const vars = { ...(profile.vars || {}), baseUrl: profile.baseUrl };
  const loginUrl = renderString(
    profile.auth?.loginUrl || profile.baseUrl,
    vars,
    { encode: false }
  );

  let browser;
  try {
    browser = await playwright.chromium.launch({
      headless,
      slowMo: Number(browserConfig.slowMo) || 0
    });
  } catch (error) {
    throw new Error(
      `启动 Chromium 失败：${error.message}。请先执行 npx playwright install chromium。`
    );
  }
  try {
    const context = await browser.newContext({
      storageState,
      viewport: { width: 1366, height: 900 },
      locale: "zh-CN"
    });
    const page = await context.newPage();
    await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

    const autoFill = options.autoFill ?? browserConfig.autoFill ?? false;
    const username = process.env.CLASS_GRABBER_USERNAME;
    const password = process.env.CLASS_GRABBER_PASSWORD;
    if (
      autoFill &&
      username &&
      password &&
      browserConfig.usernameSelector &&
      browserConfig.passwordSelector
    ) {
      await page.fill(browserConfig.usernameSelector, username);
      await page.fill(browserConfig.passwordSelector, password);
      if (browserConfig.submitSelector) await page.click(browserConfig.submitSelector);
      else await page.press(browserConfig.passwordSelector, "Enter");
    }

    await waitForLogin(page, context, profile, browserConfig, timeoutMs);

    const state = await context.storageState();
    const cookies = (state.cookies || []).map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: cookie.expires > 0 ? cookie.expires * 1000 : null,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      sameSite: cookie.sameSite
    }));
    client.jar.setCookies(cookies);
    await client.saveSession();
    await fs.mkdir(path.dirname(browserStateFile), { recursive: true });
    await fs.writeFile(browserStateFile, JSON.stringify(state, null, 2), "utf8");

    return {
      loggedIn: true,
      finalUrl: page.url(),
      cookieCount: cookies.length,
      cookieNames: cookies.map((cookie) => cookie.name),
      sessionFile
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
