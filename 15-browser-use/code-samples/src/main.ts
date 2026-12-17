import "dotenv/config";
import type { ChildProcess } from "node:child_process";
import OpenAI from "openai";
import { startChromeWithCDP, connectPlaywright } from "./browser.js";
import { runAgent } from "./agent.js";
import { extractSearchResults } from "./extract.js";
import type { SearchResult } from "./types.js";

// ── 配置 ──

const ENDPOINT = process.env.AZURE_OPENAI_ENDPOINT;
const API_KEY = process.env.AZURE_OPENAI_API_KEY;
const DEPLOYMENT = process.env.AZURE_OPENAI_CHAT_DEPLOYMENT_NAME ?? "gpt-4.1-mini";
const API_VERSION = process.env.AZURE_OPENAI_API_VERSION ?? "2024-02-01";

function assertConfig() {
  if (!ENDPOINT || !API_KEY) {
    console.error(
      "❌ Missing env vars.\n" +
      "   Set AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_API_KEY in .env"
    );
    process.exit(1);
  }
}

// ── 主流程 ──

async function main() {
  assertConfig();

  // 用 openai SDK 直接对接 Azure OpenAI
  const openai = new OpenAI({
    apiKey: API_KEY,
    baseURL: `${ENDPOINT}/openai/deployments/${DEPLOYMENT}`,
    defaultQuery: { "api-version": API_VERSION },
    defaultHeaders: { "api-key": API_KEY },
  });

  console.log("✅ Azure OpenAI configured");
  console.log(`   Endpoint:   ${ENDPOINT}`);
  console.log(`   Deployment: ${DEPLOYMENT}`);
  console.log(`   API Version: ${API_VERSION}\n`);

  let chromeProc: ChildProcess | null = null;
  let playwrightBrowser: Awaited<ReturnType<typeof connectPlaywright>>["browser"] | null =
    null;

  try {
    // ── Step 1: 启动 Chrome with CDP ──
    console.log("🚀 Starting Chrome with CDP...");
    chromeProc = await startChromeWithCDP(9222);
    const cdpUrl = "http://localhost:9222";

    // ── Step 2: Playwright 连接 ──
    console.log("🔌 Connecting Playwright to Chrome via CDP...");
    const { browser, page } = await connectPlaywright(cdpUrl);
    playwrightBrowser = browser;

    // ── Step 3: Agent 导航到 Airbnb 并搜索 Stockholm ──
    console.log("\n🤖 Agent navigating to Airbnb and searching for Stockholm...\n");

    const navTask = [
      "Navigate to https://www.airbnb.com.",
      "Close any pop-ups, cookie banners, or login prompts if they appear.",
      "Search for 'Stockholm, Sweden' in the search box.",
      "Wait for the search results page to fully load with listing cards visible.",
    ].join(" ");

    await runAgent(openai, DEPLOYMENT, page, {
      task: navTask,
      maxSteps: 20,
    });

    // 等待搜索结果页面稳定
    console.log("\n⏳ Waiting for results to stabilize...");
    await page.waitForTimeout(3000);

    // ── Step 4: 视觉 + 结构化提取 ──
    console.log("\n👁️  Extracting listing prices with vision...\n");

    const result = await extractSearchResults(openai, DEPLOYMENT, page);

    // ── Step 5: 展示结果 ──
    displayResult(result);

  } catch (err) {
    console.error("\n❌ Error:", err instanceof Error ? err.message : err);
    if (err instanceof Error && err.stack) {
      console.error(err.stack);
    }
  } finally {
    console.log("\n🧹 Cleaning up...");
    if (playwrightBrowser) {
      await playwrightBrowser.close().catch(() => {});
    }
    if (chromeProc) {
      chromeProc.kill();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        chromeProc!.on("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    console.log("✅ Cleanup complete");
  }
}

// ── 结果展示 ──

function displayResult(result: SearchResult) {
  const {
    cheapest_listing: cheapest,
    average_price,
    price_range,
    total_listings_found,
    location,
  } = result;

  console.log("═".repeat(60));
  console.log("📊 PRICE ANALYSIS");
  console.log("═".repeat(60));
  console.log(`   Location:       ${location}`);
  console.log(`   Total Listings: ${total_listings_found}`);
  console.log(`   Average Price:  ${average_price.toFixed(2)} SEK/night`);
  console.log(`   Price Range:    ${price_range}`);
  console.log("─".repeat(60));

  console.log(`\n🏆 CHEAPEST AIRBNB IN ${location.toUpperCase()}`);
  console.log(`   Title:    ${cheapest.title}`);
  console.log(`   Price:    ${cheapest.price_per_night.toFixed(2)} ${cheapest.currency}/night`);
  if (cheapest.rating) {
    console.log(`   Rating:   ⭐ ${cheapest.rating}`);
  }
  if (cheapest.url) {
    console.log(`   URL:      ${cheapest.url}`);
  }
  console.log(
    `   Savings:  ${(average_price - cheapest.price_per_night).toFixed(2)} SEK vs average`
  );

  const sorted = [...result.listings].sort(
    (a, b) => a.price_per_night - b.price_per_night
  );

  if (sorted.length > 1) {
    console.log("\n" + "═".repeat(60));
    console.log("📋 ALL LISTINGS (sorted by price)");
    console.log("═".repeat(60));

    for (const [i, listing] of sorted.entries()) {
      const tag = listing === cheapest ? " 🏆" : "";
      const rating = listing.rating ? ` ⭐${listing.rating}` : "";
      console.log(
        `   ${String(i + 1).padStart(2)}. ` +
        `[${listing.price_per_night.toFixed(0).padStart(6)} SEK]` +
        `  ${listing.title.slice(0, 48).padEnd(48)}` +
        `${rating}${tag}`
      );
      if (listing.url) {
        console.log(`       → ${listing.url}`);
      }
    }
  }

  console.log("\n" + "═".repeat(60));
  console.log("✅ Price comparison completed successfully!");
  console.log("═".repeat(60));
}

main();
