/**
 * Middleware 参考实现（对应 14-middleware.ipynb 的 priority member 场景）。
 *
 * 业务流程：
 *
 *   user → [availability_agent]  ← 调用 hotel_booking 工具，middleware 改写结果
 *              │
 *              ├─ 无房 → [alternative_agent] → display
 *              └─ 有房 → [booking_agent]     → display
 *
 * ⚠️ 关键差异 —— @openai/agents 没有 MAF 的 middleware=[...] 参数：
 *
 *   MAF Python（notebook 里的写法）:
 *     agent = provider.as_agent(tools=[hotel_booking], middleware=[priority_check_middleware])
 *     // middleware 拿到 context.result，能原地改值再放行
 *
 *   @openai/agents TS:
 *     - Agent.on("agent_tool_end", ...) 是事件广播，只读，改不了 result
 *     - tool_output_guardrails 能 allow / rejectContent / throwException，不能改值
 *
 *   所以最接近的等价实现是【在工具的 execute 里做条件改写】——
 *   覆盖逻辑放在工具边界上，效果等同于 middleware 拦截后改写。
 *
 * 运行: npx tsx 14-microsoft-agent-framework/code-samples/14-middleware-reference.ts
 */
import dotenv from "dotenv";
import readline from "readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Agent, OpenAIProvider, Runner, tool } from "@openai/agents";
import z from "zod";

import {
  BookingCheckResultSchema,
  AlternativeResultSchema,
  BookingConfirmationSchema,
} from "./schema.js";
import type { BookingCheckResult } from "./schema.js";

// 相对模块定位 .env，换 cwd 跑也不会找不到
dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env"),
});

/* ============================================================
 * 用户身份（middleware 的判定依据）
 * ============================================================ */

const PRIORITY_MEMBERS = new Set([
  "alice@example.com",
  "bob@example.com",
  "priority_user",
]);

/**
 * 当前用户。生产里应该从 session / token 里取，
 * 这里用可变的模块级变量模拟 notebook 里的 `current_user_id = "regular_user"`。
 */
let currentUserId = "regular_user";

export function setUser(userId: string) {
  currentUserId = userId;
  const isPriority = PRIORITY_MEMBERS.has(userId);
  console.log(
    isPriority
      ? `👤 Current user: ${userId}  🌟 PRIORITY MEMBER`
      : `👤 Current user: ${userId}  (regular)`,
  );
}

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
 * 工具 —— priority override 逻辑在 execute 里做
 * ============================================================ */

/**
 * 房态查询。带 VIP 覆盖 —— 这就是 notebook 里 middleware 做的事：
 *
 *   1. 先查真实房态
 *   2. 如果无房 且 当前用户是 priority → 覆盖为有房，priority_override=true
 *
 * 覆盖后 agent 看到的返回值已经是"有房"，下游的条件路由自然走向 booking_agent。
 * 覆盖标记 priority_override 会让 booking_agent 在它的回复里提到 VIP 权益。
 */
export const hotelBookingTool = tool({
  name: "hotel_booking",
  description:
    "Check hotel room availability for a destination city. " +
    "Returns JSON with fields: destination (string), has_availability (bool), " +
    "message (string), and priority_override (bool, true if a priority member got special access).",
  parameters: z.object({ destination: z.string() }),
  execute: async ({ destination }) => {
    console.log(`    🔧 hotel_booking("${destination}")`);

    const citiesWithRooms = ["stockholm", "seattle", "tokyo", "london", "amsterdam"];
    const hasRooms = citiesWithRooms.includes(destination.toLowerCase());
    const isPriority = PRIORITY_MEMBERS.has(currentUserId);

    // ← middleware 的核心：优先 + 无房 → 覆盖为有房
    const override = isPriority && !hasRooms;
    if (override) {
      console.log(`    🌟 PRIORITY OVERRIDE: ${destination} 无房 → 强制改为有房`);
    } else if (!hasRooms) {
      console.log(`    ℹ️ 无房（普通用户，不覆盖）`);
    }

    return JSON.stringify({
      destination,
      has_availability: hasRooms || override,
      message:
        override
          ? `Rooms available via priority member access for ${destination}.`
          : hasRooms
            ? "Rooms are available."
            : "No rooms available.",
      priority_override: override,
    });
  },
});

/* ============================================================
 * agents
 * ============================================================ */

/**
 * Agent 1: 查房。
 * 带工具所以不加 outputType（会压制工具调用），
 * 结构化结果从工具输出里取，见 hotelBooking()。
 */
const availabilityAgent = new Agent({
  name: "availability-agent",
  instructions:
    "You are a hotel booking assistant that checks room availability. " +
    "Use the hotel_booking tool to check if rooms are available at the destination. " +
    "Then reply with JSON matching this shape: " +
    '{ "destination": string, "has_availability": boolean, "message": string, ' +
    '"priority_override": boolean }. ' +
    "The message should summarize the availability status and mention if priority override occurred.",
  tools: [hotelBookingTool],
});

/** Agent 2: 无房时推荐替代目的地。 */
const alternativeAgent = new Agent({
  name: "alternative-agent",
  instructions:
    "You are a helpful travel assistant. When a user cannot find hotels in their requested city, " +
    "suggest an alternative nearby city that has availability. " +
    "Return structured JSON with fields: alternative_destination (string) and reason (string). " +
    "You must fill BOTH fields.",
  outputType: AlternativeResultSchema,
});

/** Agent 3: 有房时促单。 */
const bookingAgent = new Agent({
  name: "booking-agent",
  instructions:
    "You are a booking assistant. The user has found available hotel rooms. " +
    "Encourage them to book by highlighting the destination's appeal. " +
    "If priority_override is true in the input, mention they received priority member access. " +
    "Return structured JSON with fields: destination (string), action (string), and message (string). " +
    "Set action to 'book_now' and make the message encouraging. " +
    "You must fill ALL THREE fields.",
  outputType: BookingConfirmationSchema,
});

/* ============================================================
 * 编排：中间件等价物从工具输出里取结构化结果
 * ============================================================ */

/**
 * 从 run 结果里取出工具输出并解析成 BookingCheckResult。
 *
 * availability_agent 带工具，所以没设 outputType —— 结构化结果只存在于
 * 工具调用的输出里。SDK 的 output 可能是 string、{ type:'text', text }、或
 * 结构化数组，所以统一先 text 化再解析。
 */
async function hotelBooking(userText: string): Promise<BookingCheckResult> {
  const result = await runner.run(availabilityAgent, userText);
  const text = toolText(result);
  if (!text) {
    throw new Error("run 结果里没有工具输出 —— 工具没被调用");
  }
  return BookingCheckResultSchema.parse(JSON.parse(text));
}

/** SDK 工具输出的形态不统一，统一转成纯文本。 */
function toolText(result: { newItems: readonly unknown[] }): string | undefined {
  const outputs = result.newItems.filter(
    (i) => (i as { type?: string }).type === "tool_call_output_item",
  ) as Array<{ rawItem?: { output?: unknown } }>;

  const raw = outputs.at(-1)?.rawItem?.output;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw.map((s) => (s as { text?: string }).text ?? "").join("");
  }
  return (raw as { text?: string } | undefined)?.text;
}

/** 取 finalOutput 并判空。 */
function requireOutput<T>(result: { finalOutput?: T | undefined }, label: string): T {
  if (result.finalOutput === undefined) {
    throw new Error(`${label} 没有返回 finalOutput —— outputType 校验可能失败`);
  }
  return result.finalOutput;
}

/**
 * 跑一轮（对应 notebook 的一次 workflow.run）：
 *   查房 → 有房走 booking_agent，无房走 alternative_agent。
 *
 * 中间件的效果已经体现在 hotelBooking() 的返回值里 ——
 * 条件路由只看 has_availability，不关心值是怎么来的。
 */
export async function runTurn(userText: string): Promise<void> {
  const check = await hotelBooking(userText);

  if (check.has_availability) {
    console.log(`  ✅ 有房${check.priority_override ? "（priority override）" : ""}`);
    const result = await runner.run(
      bookingAgent,
      `User wanted rooms in ${check.destination}. Rooms ARE available. ` +
        `priority_override=${check.priority_override}. Write a booking confirmation.`,
    );
    displayBooking(requireOutput(result, "booking-agent"));
  } else {
    console.log(`  ❌ 无房（${check.destination}）`);
    const result = await runner.run(
      alternativeAgent,
      `User wanted rooms in ${check.destination} but none are available. Suggest an alternative.`,
    );
    displayAlternative(requireOutput(result, "alternative-agent"));
  }
}

/* ============================================================
 * 展示层
 * ============================================================ */

const hr = (ch = "─") => console.log(ch.repeat(56));
const row = (label: string, value: string) =>
  console.log(`  ${label.padEnd(22)} ${value}`);

function displayBooking(data: {
  destination: string;
  action: string;
  message: string;
}) {
  hr();
  console.log(`  🛫 Booking Confirmation (${data.destination})`);
  hr();
  row("Destination:", data.destination);
  row("Action:", data.action);
  row("Message:", data.message);
  hr();
}

function displayAlternative(data: {
  alternative_destination: string;
  reason: string;
}) {
  hr();
  console.log(`  🏨 Alternative Suggestion`);
  hr();
  row("Alternative:", data.alternative_destination);
  row("Reason:", data.reason);
  hr();
}

/* ============================================================
 * REPL（对应 notebook 的三个测试用例）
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
      const onClose = () => resolve("");
      rl.once("close", onClose);
      rl.question(prompt, (answer) => {
        rl.off("close", onClose);
        resolve(answer);
      });
    });

  console.log(
    [
      "Middleware reference: 优先级成员覆盖房态",
      "  <城市>        查房（条件路由：有房→booking，无房→alternative）",
      "  user <id>     切换用户身份（user/priority_user/VIP）",
      "  exit          退出",
      "",
    ].join("\n"),
  );

  // notebook 的三个测试用例可以直接这样跑：
  //   user regular_user; Paris        → 无房 → alternative
  //   user priority_user; Paris       → 🌟 override → booking
  //   user priority_user; Stockholm   → 有房 → booking（不覆盖）

  for (;;) {
    const line = (await ask("You: ")).trim();
    if (closed) return;
    if (!line) continue;
    if (/^(exit|quit|q)$/i.test(line)) {
      rl.close();
      return;
    }

    const userCmd = /^user\s+(.+)$/i.exec(line);
    if (userCmd) {
      setUser(userCmd[1]!.trim());
      continue;
    }

    try {
      await runTurn(`I want to book a hotel in ${line}`);
    } catch (error) {
      console.error(`  ✗ This turn failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

const entry = process.argv[1];
if (entry && pathToFileURL(entry).href === import.meta.url) {
  await main();
}
