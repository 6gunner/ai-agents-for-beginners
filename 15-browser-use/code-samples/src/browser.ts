import { chromium, type Browser, type Page } from "playwright";
import { existsSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ── Chrome 路径探测（跨平台）──

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", // macOS
  "/usr/bin/google-chrome", // Linux
  "/usr/bin/chromium-browser", // Linux Chromium
];

function findChrome(): string | undefined {
  for (const p of CHROME_PATHS) {
    if (existsSync(p)) return p;
  }
  // Windows / PATH: 让系统解析
  try {
    spawn("chrome", ["--version"], { stdio: "ignore", shell: true });
    return "chrome";
  } catch {}
  try {
    spawn("chromium", ["--version"], { stdio: "ignore", shell: true });
    return "chromium";
  } catch {}
  return undefined;
}

// ── 启动 Chrome with CDP 并轮询等待就绪 ──
// 对应 Python 的 start_chrome_with_cdp()

export async function startChromeWithCDP(port = 9222): Promise<ChildProcess> {
  const chromeExe = findChrome();
  if (!chromeExe) {
    throw new Error("❌ Chrome not found. Please install Chrome or Chromium.");
  }

  const userDataDir = join(tmpdir(), `chrome_cdp_${Date.now()}`);

  const proc: ChildProcess = spawn(
    chromeExe,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  // 轮询 /json/version 直到就绪（20秒超时）
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/json/version`, {
        signal: AbortSignal.timeout(1000),
      });
      if (res.ok) {
        console.log(`✅ Chrome started with CDP on port ${port}`);
        return proc;
      }
    } catch {
      // Chrome 还在启动，继续等
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  proc.kill();
  throw new Error("❌ Chrome failed to start with CDP");
}

// ── Playwright 通过 CDP 连接浏览器 ──
// 对应 Python 的 playwright.chromium.connect_over_cdp(cdp_url)
// keep_alive=True 等价于：不主动关闭浏览器，由我们在 main() 中手动 cleanup

export async function connectPlaywright(
  cdpUrl: string
): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.connectOverCDP(cdpUrl);

  const context =
    browser.contexts()[0] ?? (await browser.newContext());
  const page = context.pages()[0] ?? (await context.newPage());

  return { browser, page };
}
