/**
 * human-in-the-loop 的基础定义：provider / 工具 / agent。
 *
 * 这里只放"长什么样"，不放"怎么跑" —— 运行、中断、审批、路由这些核心流程
 * 留给练习者自己写，见文件末尾的 TODO 区。
 *
 * 运行: npx tsx 14-microsoft-agent-framework/code-samples/14-human-loop-agent.ts
 * 类型检查: npm run typecheck
 */
import dotenv from "dotenv";

import { Agent, MemorySession, OpenAIProvider, Runner, tool } from "@openai/agents";
import z from "zod";

import {
  BookingCheckResultSchema,
  ConfirmationQuestionSchema,
  AlternativeResultSchema,
  BookingConfirmationSchema,
  CancellationMessageSchema,
} from "./schema.js";

dotenv.config();

/* ============================================================
 * provider
 * ============================================================ */

const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey || !baseURL || !modelId) {
  throw new Error("MINIMAX_API_KEY, MINIMAX_BASE_URL and MINIMAX_MODEL_ID environment variables must all be set.");
}

const modelProvider = new OpenAIProvider({
  apiKey,
  baseURL,
  useResponses: false,
});

export const runner = new Runner({
  modelProvider,
  model: modelId,
  // MiniMax 没有 OPENAI_API_KEY，不关掉每次 run 都会报 tracing exporter 缺 key
  tracingDisabled: true,
});

/* ============================================================
 * 工具
 * ============================================================ */

/** 房态查询。纯只读，不需要人批准。 */
export const checkAvailabilityTool = tool({
  name: "check_availability",
  description:
    "Checks if hotel rooms are available at the specified destination. " +
    "Returns JSON with fields: destination (string), has_availability (bool), and message (string).",
  parameters: z.object({
    destination: z.string(),
  }),
  execute: async ({ destination }) => {
    const citiesWithRooms = ["stockholm", "seattle", "tokyo", "london", "amsterdam"];
    const hasRooms = citiesWithRooms.includes(destination.toLowerCase());
    return JSON.stringify({
      destination,
      has_availability: hasRooms,
      message: hasRooms ? "Rooms are available." : "No rooms available.",
    });
  },
});

/**
 * 真正下单。这是写操作，所以挂了 needsApproval —— 它就是 SDK 侧的人机协作挂起点。
 *
 * needsApproval 返回 true 时，这次工具调用不会执行，run 会以
 * result.interruptions (RunToolApprovalItem[]) 结束，等人 approve / reject。
 *
 * 挂到哪个 agent、什么时候打断，属于核心流程，你自己接。
 * 注意：带 tools 的 agent 不能加 outputType，否则工具调用会被压制（见下方 TODO 区）。
 */
export const bookHotelTool = tool({
  name: "book_hotel",
  description:
    "Actually creates a hotel booking for the given destination. " +
    "This is a write action and always requires human approval before it runs.",
  parameters: z.object({
    destination: z.string(),
  }),
  needsApproval: async () => true,
  execute: async ({ destination }) =>
    JSON.stringify({
      status: "booked",
      destination,
      reference: `BK-${destination.toUpperCase().slice(0, 3)}-${Date.now()}`,
    }),
});

/* ============================================================
 * agent
 *
 * 除了 availability_agent，其余都用 outputType 强制结构化输出 ——
 * 光靠 instructions 里写 "reply with JSON" 不可靠。
 * ============================================================ */

/**
 * 房态检查。带工具，所以**不能**加 outputType（会压制工具调用），
 * 结构化结果得从工具输出里取，见下方 toolOutputJson。
 */
export const availabilityAgent = new Agent({
  name: "availability_agent",
  instructions:
    "You are a hotel booking assistant that checks room availability. " +
    "Call the check_availability tool for the destination the user asks about, " +
    "then summarize the result. " +
    "Reply with JSON matching this shape: " +
    '{ "destination": string, "has_availability": boolean, "message": string }',
  tools: [checkAvailabilityTool],
});

/** 无房时生成要抛给用户的问题。 */
export const confirmationAgent = new Agent({
  name: "confirmation_agent",
  instructions:
    "The user's requested destination has no available hotel rooms. " +
    "Create a polite message asking if they would like to see alternative destinations nearby. " +
    "Keep the question concise and friendly, and make it answerable with a plain yes or no.",
  outputType: ConfirmationQuestionSchema,
});

/** 用户同意后，推荐替代城市。 */
export const alternativeAgent = new Agent({
  name: "alternative_agent",
  instructions:
    "You are a helpful travel assistant. The user cannot find hotels in their requested city. " +
    "Suggest one alternative nearby city that has availability. " +
    "Make your suggestion sound appealing and helpful.",
  outputType: AlternativeResultSchema,
});

/** 有房时促单。 */
export const bookingAgent = new Agent({
  name: "booking_agent",
  instructions:
    "You are a booking assistant. The user has found available hotel rooms. " +
    "Encourage them to book by highlighting the destination's appeal. " +
    "Set action to 'book_now' and make the message encouraging.",
  outputType: BookingConfirmationSchema,
});

/** 用户拒绝替代方案后的收尾。 */
export const cancellationAgent = new Agent({
  name: "cancellation_agent",
  instructions:
    "The user has declined to see alternative hotel destinations. " +
    "Create a brief, understanding cancellation message. " +
    "Set status to 'cancelled'.",
  outputType: CancellationMessageSchema,
});

/* ============================================================
 * 小工具
 * ============================================================ */

/**
 * 从一次 run 的结果里取出工具输出并解析成 JSON。
 *
 * availability_agent 没有 outputType，它的结构化结果只存在于工具调用的输出里，
 * 取值那几行带 `as any`，是踩过坑的地方，所以抽出来。
 */
export function toolOutputJson(result: { newItems: readonly unknown[] }): unknown {
  const item = result.newItems.find(
    (i) => (i as { type?: string }).type === "tool_call_output_item",
  ) as { rawItem?: { output?: { text?: string } } } | undefined;

  const raw = item?.rawItem?.output?.text;
  if (typeof raw !== "string") {
    throw new Error("run 结果里没有工具输出 —— 工具没被调用，或 agent 被 outputType 压制了工具调用");
  }
  return JSON.parse(raw);
}

/** 用 availability_agent 的标准姿势跑一次房态检查，返回已校验的结果。 */
export async function checkAvailability(destination: string) {
  const result = await runner.run(availabilityAgent, destination);
  return BookingCheckResultSchema.parse(toolOutputJson(result));
}

/* ============================================================
 * TODO(你来写)：核心流程
 * ============================================================
 *
 * 目标流程（对应 14-human-loop.ipynb）：
 *
 *   availability_agent (START)
 *       ├─ 有房 → booking_agent → displayHotelBookingResult
 *       └─ 无房 → confirmation_agent → displayConfirmationQuestion
 *                 → 【HITL 暂停】问用户 yes / no
 *                 → yes: alternative_agent  → displayAlternativeResult
 *                 → no : cancellation_agent → displayCancellationResult
 *
 * ---------------------------------------------------------------------------
 * A) 问答型 HITL（还原 notebook 的 yes/no 路由）
 * ---------------------------------------------------------------------------
 * 这个 SDK 没有 MAF 那种 request_info / response_handler，问答只能放在编排层：
 *
 *   const check = await checkAvailability(destination);
 *   if (check.has_availability) { ... }
 *   else {
 *     const q = await runner.run(confirmationAgent, ...);
 *     const answer = await askUser(q.finalOutput.question);   // readline，你要自己写
 *     // answer === "yes" → alternativeAgent，否则 → cancellationAgent
 *   }
 *
 * ---------------------------------------------------------------------------
 * B) 审批型 HITL（SDK 原生能力，用 bookHotelTool）
 * ---------------------------------------------------------------------------
 * 中断恢复循环长这样，API 都是核对过类型签名的：
 *
 *   let result = await runner.run(someAgent, input);
 *
 *   while (result.interruptions?.length) {
 *     for (const item of result.interruptions) {
 *       // item: RunToolApprovalItem
 *       //   item.name      工具名
 *       //   item.arguments 工具入参（JSON 字符串）
 *       displayPendingApproval(item);
 *
 *       if (await askUser("批准?") === "yes") {
 *         result.state.approve(item, { alwaysApprove: true });
 *       } else {
 *         result.state.reject(item,  { alwaysReject: true });
 *       }
 *     }
 *     // 恢复：input 位置直接传 RunState，run 从断点继续
 *     result = await runner.run(someAgent, result.state);
 *   }
 *
 * 需要跨进程/跨重启续跑时，用 result.state.toJSON() 存下来，之后反序列化再 run。
 *
 * ---------------------------------------------------------------------------
 * 踩过的坑
 * ---------------------------------------------------------------------------
 *  1. 带 tools / handoffs 的 agent 不能加 outputType，否则工具调用被压制。
 *     所以 bookHotelTool 要么挂在一个不设 outputType 的 agent 上，
 *     要么在编排层直接当函数调（绕过 SDK 的审批）。
 *  2. reject 不抛异常。SDK 把 approval_rejected 文本喂回模型，run 正常结束，
 *     finalOutput 可能变成模型的道歉文本而不是结构化结果 —— 展示层要兜住。
 *  3. tsconfig 是 NodeNext，导入必须带 .js 后缀。
 *  4. MiniMax 没有 OPENAI_API_KEY，Runner 必须 tracingDisabled: true。
 */

// 我的实现
// main，readline
import readline from "readline";
import { displayAvailabilityCheck, displayConfirmationQuestion } from "./travel-display.js";
function getUserInputAndFetchRecommendations() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  const session = new MemorySession({ sessionId: `conv-${Date.now()}` });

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
      const result = await handleTurn(trimmed, session, rl);
      ask();
    });
  };
  ask();

}

// 问答型
const handleTurn = async (input: string, session: MemorySession, rl: readline.Interface) => {
  const result = await checkAvailability(input);
  displayAvailabilityCheck(result);
  if (result.has_availability) {
    // todo check
  } else {
    // todo 问用户要不要别的
    const result = await runner.run(confirmationAgent, "");
    displayConfirmationQuestion(result);

  }

}




// 审批型


getUserInputAndFetchRecommendations()
