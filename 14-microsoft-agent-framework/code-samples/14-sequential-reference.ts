/**
 * Sequential 编排参考实现。
 *
 * 对应 14-sequential.ipynb：两个 agent 串行，前一个的输出是后一个的输入。
 *
 *   user → [front_desk_agent]  → 结构化推荐
 *        → [concierge_agent]   → 专家审核 + 打分
 *
 * @openai/agents 没有 MAF 的 WorkflowBuilder，sequential 就是显式的两步 await：
 *   const rec = await runner.run(frontDeskAgent, input);
 *   const review = await runner.run(conciergeAgent, rec.finalOutput);
 *
 * 运行: npx tsx 14-microsoft-agent-framework/code-samples/14-sequential-reference.ts
 */
import dotenv from "dotenv";
import readline from "readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Agent, OpenAIProvider, Runner } from "@openai/agents";

import {
  AttractionRecommendationSchema,
  AttractionReviewSchema,
} from "./schema.js";
import type {
  AttractionRecommendation,
  AttractionReview,
} from "./schema.js";

// 相对模块定位 .env，换 cwd 跑也不会找不到
dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env"),
});

/* ============================================================
 * provider
 * ============================================================ */

const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey || !baseURL || !modelId) {
  throw new Error(
    "MINIMAX_API_KEY, MINIMAX_BASE_URL and MINIMAX_MODEL_ID must all be set.",
  );
}

export const runner = new Runner({
  modelProvider: new OpenAIProvider({ apiKey, baseURL, useResponses: false }),
  model: modelId,
  tracingDisabled: true,
});

/* ============================================================
 * agents
 * ============================================================ */

/**
 * Agent 1: front desk —— 给游客推荐一个景点。
 * 没有工具，所以可以放心加 outputType 强制结构化输出。
 */
export const frontDeskAgent = new Agent({
  name: "front-desk-agent",
  instructions:
    "You are a knowledgeable hotel front desk agent who specializes in local attractions. " +
    "When a guest asks about attractions in a city, provide a single, well-researched " +
    "recommendation for a popular tourist attraction. Focus on practical information: " +
    "what makes this attraction special, how long to spend there, and the best time to visit. " +
    "Be helpful and enthusiastic about your recommendation. " +
    "Return structured JSON matching the AttractionRecommendation schema.",
  outputType: AttractionRecommendationSchema,
});

/**
 * Agent 2: concierge —— 对 front desk 的推荐做专家审核和打分。
 * 输入就是 front desk 的结构化输出，不接触用户原始文本。
 */
export const conciergeAgent = new Agent({
  name: "concierge-agent",
  instructions:
    "You are an expert concierge with extensive knowledge of tourist attractions worldwide. " +
    "You will receive an attraction recommendation and must provide an expert review and rating. " +
    "Evaluate the recommendation based on the attraction's popularity, visitor satisfaction, " +
    "and overall quality. Provide a popularity score (1-10), visitor rating (1.0-5.0), " +
    "list pros and cons, and give your professional assessment. " +
    "Also suggest alternative attractions if appropriate. " +
    "Return structured JSON matching the AttractionReview schema.",
  outputType: AttractionReviewSchema,
});

/* ============================================================
 * sequential 编排
 * ============================================================ */

/**
 * 跑一次 sequential workflow：
 *   front desk 推荐 → concierge 审核。
 *
 * 这就是 @openai/agents 里的 sequential —— 没有 WorkflowBuilder，
 * 就是两步 await：前一步的 finalOutput 直接作为后一步的 input。
 *
 * 返回两步的结构化结果，展示层负责格式化。
 */
export async function runSequential(
  city: string,
): Promise<{ recommendation: AttractionRecommendation; review: AttractionReview }> {
  // Step 1: front desk agent 推荐
  const recResult = await runner.run(frontDeskAgent, `I want to visit an attraction in ${city}`);
  const recommendation = AttractionRecommendationSchema.parse(recResult.finalOutput);

  // Step 2: concierge agent 审核前一步的推荐
  // input 就是 front desk 的结构化输出，concierge 看不到原始用户文本
  const reviewResult = await runner.run(
    conciergeAgent,
    recommendation.attraction_name,
  );
  const review = AttractionReviewSchema.parse(reviewResult.finalOutput);

  return { recommendation, review };
}

/* ============================================================
 * 展示层
 * ============================================================ */

const hr = (ch = "─") => console.log(ch.repeat(56));
const row = (label: string, value: string) =>
  console.log(`  ${label.padEnd(22)} ${value}`);
const list = (title: string, items: string[]) => {
  console.log(`  ${title}:`);
  for (const item of items) console.log(`    - ${item}`);
};

function displayFrontDesk(data: AttractionRecommendation) {
  hr();
  console.log("  🏨 Front Desk Recommendation");
  hr();
  row("Attraction:", data.attraction_name);
  row("Category:", data.category);
  console.log(`  ${data.description}`);
  row("Why Recommended:", data.why_recommended);
  row("Duration:", data.recommended_duration);
  row("Best Time:", data.best_time_to_visit);
  hr();
}

function displayConcierge(data: AttractionReview) {
  hr();
  console.log("  🎩 Concierge Expert Review");
  hr();
  row("Attraction:", data.attraction_name);

  const stars = "★".repeat(Math.floor(data.visitor_rating)) +
    "☆".repeat(5 - Math.floor(data.visitor_rating));
  row("Popularity:", `${data.popularity_score}/10`);
  row("Visitor Rating:", `${data.visitor_rating}/5.0  ${stars}`);
  console.log(`  ${data.popularity_reasoning}`);

  list("Pros", data.pros);
  list("Cons", data.cons);
  row("Recommendation:", data.concierge_recommendation);
  list("Alternatives", data.alternative_suggestions);
  hr();
}

/* ============================================================
 * REPL
 * ============================================================ */

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  rl.on("close", () => {
    closed = true;
    console.log("\nBye.");
  });

  const ask = (prompt: string): Promise<string> =>
    new Promise((resolve) => {
      if (closed) return resolve("");
      rl.once("close", () => resolve(""));
      rl.question(prompt, (answer) => {
        rl.off("close", () => {});
        resolve(answer);
      });
    });

  console.log("Sequential Workflow (input city name, enter 'exit' to quit)\n");

  for (;;) {
    const line = (await ask("City: ")).trim();
    if (closed) return;
    if (!line) continue;
    if (/^(exit|quit|q)$/i.test(line)) {
      rl.close();
      return;
    }

    try {
      const { recommendation, review } = await runSequential(line);
      displayFrontDesk(recommendation);
      displayConcierge(review);
    } catch (error) {
      console.error(`  ✗ This turn failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

const entry = process.argv[1];
if (entry && pathToFileURL(entry).href === import.meta.url) {
  await main();
}
