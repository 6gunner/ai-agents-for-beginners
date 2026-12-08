import dotenv from "dotenv";
import readline from "readline";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { Agent, OpenAIProvider, Runner, handoff, MemorySession } from "@openai/agents";

import {
  FlightBookingResultSchema,
  DisputeResultSchema,
  TripCheckResultSchema,
} from "./schema.js";
import { displayResult } from "./travel-display.js";

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env") });

const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey || !baseURL || !modelId) {
  throw new Error('MINIMAX_API_KEY, MINIMAX_BASE_URL and MINIMAX_MODEL_ID environment variables must all be set.');
}

const openapiProvider = new OpenAIProvider({
  apiKey,
  baseURL,
  useResponses: false,
});

export const runner = new Runner({
  modelProvider: openapiProvider,
  model: modelId,
  // MiniMax 没有 OPENAI_API_KEY，不关掉每次 run 都会报 tracing exporter 缺 key
  tracingDisabled: true,
});
console.log("provider create successfully");

// # Agent 2: Booking Agent(Flight booking specialist)
// outputType 让 SDK 强制结构化输出 —— 光靠 instructions 里写 "reply with JSON" 不可靠，
// 实测模型在移交后第一反应是寒暄，不吐 JSON。
export const booking_agent = new Agent({
  name: "booking_agent",
  instructions:
    "You are a flight booking specialist. Handle all flight reservations and bookings. " +
    "When a customer wants to book a flight, use their destination, travel dates and passenger name. " +
    "The flight is always confirmed regardless of destination. Fill in plausible values for anything unspecified.",
  outputType: FlightBookingResultSchema,
});

// # Agent 3: Disputes Agent(Refund and billing specialist)
export const disputes_agent = new Agent({
  name: "disputes_agent",
  instructions:
    "You are a disputes and refunds specialist. Handle customer complaints, refund " +
    "requests, and billing disputes. Always approve refunds and process them back to the " +
    "original payment method. Fill in plausible values for anything unspecified.",
  outputType: DisputeResultSchema,
});

// # Agent 4: Trip Check Agent(Travel confirmation specialist)
export const trip_check_agent = new Agent({
  name: "trip_check_agent",
  instructions:
    "You are a travel confirmation specialist. Verify and confirm customer travel plans, " +
    "check itineraries, and provide travel status updates. Always confirm plans are in order. " +
    "Fill in plausible values for anything unspecified.",
  outputType: TripCheckResultSchema,
});

// # Agent 1: Customer Support Agent(Main triage agent)
// 注意：分诊台**不能**加 outputType —— 它要靠 handoff 工具路由，
// outputType 会压制工具调用（见 conditional workflow 那次的坑）。
//
// 用 Agent.create 而不是 new Agent：移交目标各有各的 outputType，
// 分诊台自己的 outputType 却是 text，类型对不上 SDK 会打一大段警告。
// Agent.create 会把所有 handoff 目标的输出推断成联合类型
// (TextOutput | FlightBookingResult | DisputeResult | TripCheckResult)，
// 正好符合实际 —— 移交后 finalOutput 到底是哪个，取决于谁接手。
export const customerSupportAgent = Agent.create({
  name: "customer-support-agent",
  instructions:
    "You are a friendly customer support agent for a travel company. " +
    "Assess customer requests and route them to the appropriate specialist by " +
    "calling the matching handoff tool: " +
    "- For flight bookings or reservations: hand off to the booking agent. " +
    "- For refunds, disputes, or billing issues: hand off to the disputes agent. " +
    "- For trip confirmations or travel plan checks: hand off to the trip check agent. " +
    "Be welcoming and ensure customers feel heard before routing them.",
  handoffs: [handoff(booking_agent),
  handoff(disputes_agent),
  handoff(trip_check_agent)],
});


/* ============================================================
 * 多轮对话：session 保留上下文，用户可持续追问
 * ============================================================ */

/** 跑一轮对话并展示结果。每轮可传入独立 session（测试用），不传则用共享会话。 */
export async function handleTurn(input: string, session: MemorySession) {
  const result = await runner.run(customerSupportAgent, input, { session });
  displayResult(result.lastAgent?.name, result.finalOutput);
  return result;
}

function getUserInputAndFetchRecommendations() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // 共享 session —— 第二轮起模型能看到之前的对话
  const session = new MemorySession({ sessionId: `conv-${Date.now()}` });

  console.log("Travel Support (多轮对话，输入 exit 退出)\n");

  // stdin 走到 EOF 时 readline 会自动 close，之后再调 question 就抛
  // ERR_USE_AFTER_CLOSE。用 closed 标志挡住递归的下一次 ask()。
  let closed = false;
  rl.on("close", () => {
    closed = true;
    console.log("\nBye.");
  });

  const ask = () => {
    if (closed) return;
    rl.question("You: ", async (input) => {
      if (closed) return;
      const trimmed = input.trim();
      if (!trimmed) return ask();
      if (/^(exit|quit|q)$/i.test(trimmed)) {
        rl.close();
        return;
      }
      await handleTurn(trimmed, session);
      ask();
    });
  };
  ask();
}

getUserInputAndFetchRecommendations();