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

import { Agent, MemorySession, OpenAIProvider, Runner, setTracingDisabled, tool } from "@openai/agents";
import z from "zod";
import readline from "readline";
import { displayAlternativeResult, displayAvailabilityCheck, displayCancellationResult, displayConfirmationQuestion, displayPendingApproval } from "./travel-display.js";

import {
  AvailabilityCheckResultSchema,
  ConfirmationQuestionSchema,
  AlternativeResultSchema,
  BookingConfirmationSchema,
  CancellationMessageSchema,
  UserIntentSchema,
  UserIntent,
  AvailabilityCheckResult,
} from "./schema.js";

dotenv.config();

// @openai/agents 在导入时自动注册全局 OpenAITracingExporter（读 OPENAI_API_KEY）。
// MiniMax 没有这个 key，exporter 每导出一次 span 就打一条警告。
// Runner 的 tracingDisabled 只拦 runner 自己的 span，拦不住全部，所以这里用全局开关。
setTracingDisabled(true);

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

/** 房态查询 */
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
  needsApproval: async () => true,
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
export const availabilityAgent = new Agent<AvailabilityCheckResult>({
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

/** 用户意图分类 */
export const intentAgent = new Agent({
  name: "intent_agent",
  instructions:
    "Classify the user's reply to a yes/no question in a booking assistant. " +
    "'approve' — agrees or wants to proceed (incl. 'I guess so', 'sounds good', '行', '可以'); " +
    "'reject'  — declines or wants to stop (incl. '算了', 'nah', 'not really'); " +
    "'clarify' — not a decision at all (a new question, topic change, gibberish). " +
    "When in doubt between approve and reject, choose 'clarify'. " +
    "In reason, quote the words that drove your decision.",
  outputType: UserIntentSchema,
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
  // output 可能是 string、{ type:'text', text }、或结构化数组，取最后一条即可
  const outputs = result.newItems.filter(
    (i) => (i as { type?: string }).type === "tool_call_output_item",
  ) as Array<{ rawItem?: { output?: unknown } }>;
  const raw = outputs.at(-1)?.rawItem?.output;
  const text = Array.isArray(raw) ? raw.map((s) => (s as { text?: string }).text).join("") : typeof raw === "string" ? raw : (raw as { text?: string } | undefined)?.text;
  if (typeof text !== "string") {
    throw new Error("run 结果里没有工具输出 —— 工具没被调用，或 agent 被 outputType 压制了工具调用");
  }
  return JSON.parse(text);
}

/** 用 availability_agent 的标准姿势跑一次房态检查，返回已校验的结果。 */
export async function checkAvailability(destination: string) {
  const result = await runner.run(availabilityAgent, destination);
  return AvailabilityCheckResultSchema.parse(toolOutputJson(result));
}

/**
 * readline 的 question() 是单槽 API —— 同一个 Interface 上同时挂两个 question，
 * 两个回调会吃同一行输入，之后的输入全被丢弃。所以必须串行：每次只挂一个，
 * 等它回调完再挂下一个。包成 Promise 就能用 await 表达这个串行关系。
 *
 * 另外 stdin 走到 EOF 时 readline 自动 close，之后 question() 抛 ERR_USE_AFTER_CLOSE。
 * 所以挂 question 前先查 closed，并监听 close 兜底 resolve，别让 promise 悬着。
 */
function makeAsker(rl: readline.Interface, isClosed: () => boolean) {
  return (prompt: string): Promise<string> =>
    new Promise((resolveAnswer) => {
      if (isClosed()) return resolveAnswer("");
      const onClose = () => resolveAnswer("");
      rl.once("close", onClose);
      rl.question(prompt, (answer) => {
        rl.off("close", onClose);
        resolveAnswer(answer);
      });
    });
}


const QUICK_YES = /^(y|yes|yeah|yep|sure|ok|okay|行|好|可以|没问题|是的)\b/i;
const QUICK_NO = /^(n|no|nope|nah|cancel|算了|不|不用|不要|否)\b/i;

export function quickDecision(raw: string): boolean | null {
  const t = raw.trim();
  if (QUICK_YES.test(t)) return true;
  if (QUICK_NO.test(t)) return false;
  return null;
}

/**
 * 取 finalOutput 并判空，返回收窄后的值。
 * 抽成函数既去掉 `!`，也避开"if 判空后还要不要断言"的纠结。
 */
function requireOutput<T>(result: { finalOutput?: T | undefined }, label: string): T {
  if (result.finalOutput === undefined) {
    throw new Error(`${label} 没有返回 finalOutput`);
  }
  return result.finalOutput;
}

async function classifyIntent(reply: string, question: string): Promise<UserIntent> {
  // 用独立 session：分类器的分析文本别混进 booking agent 的对话历史
  const newSession = new MemorySession({ sessionId: `intent-${Date.now()}` });
  const r = await runner.run(intentAgent, `Question asked to the user: ${question}\nUser's reply: ${reply}`, { session: newSession });

  return requireOutput(r, "intent_agent");
}

export async function askYesNoSmart(
  prompt: string,
  ask: (p: string) => Promise<string>,
  session: MemorySession,
): Promise<boolean> {
  for (; ;) {
    const raw = (await ask(prompt)).trim();
    if (!raw) return false;

    const quick = quickDecision(raw);
    if (quick !== null) return quick;          // 快路径：0ms、免费、确定

    // 只有走到这才付一次 LLM 调用
    const intent = await classifyIntent(raw, prompt);
    console.log(`  [intent] ${intent.decision} — ${intent.reason}`);

    if (intent.decision === "approve") return true;
    if (intent.decision === "reject") return false;
    console.log("  这句我没听成一个决定，再说一次？");   // clarify → 重问
  }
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


async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const session = new MemorySession({ sessionId: `conv-${Date.now()}` });

  let closed = false;
  rl.on("close", () => {
    closed = true;
    console.log("\nBye.");
  });

  const ask = makeAsker(rl, () => closed);

  for (; ;) {
    const line = (await ask("You: ")).trim();
    // closed 要先于空行判断：EOF 时 ask 返回 ""，先判 !line 会空转死循环
    if (closed) return;
    if (!line) continue;
    if (/^(exit|quit|q)$/i.test(line)) {
      rl.close();
      return;
    }
    await handleTurnWithApproval(line, session, ask);
  }
}

// 问答型
const handleTurn = async (input: string, session: MemorySession, ask: (question: string) => Promise<string>) => {
  const result = await checkAvailability(input);
  displayAvailabilityCheck(result);
  if (result.has_availability) {
    // todo check
  } else {
    // 问用户要不要别的目的地
    const confirmResult = await runner.run(confirmationAgent, input, { session });
    if (!confirmResult.finalOutput) {
      console.error("confirmationAgent 没有返回 finalOutput");
      return;
    }
    displayConfirmationQuestion(confirmResult.finalOutput!); // 为什么 ts 类型没推断出来？

    const answer = await askYesNoSmart(`AI: ${confirmResult.finalOutput!.question}`, ask, session);
    if (answer) {
      // alternativeAgent
      const alternativeResult = await runner.run(alternativeAgent, input, { session });
      displayAlternativeResult(alternativeResult.finalOutput!);
    } else {
      const cancelResult = await runner.run(cancellationAgent, input, { session });
      displayCancellationResult(cancelResult.finalOutput!);
    }
  }
}





// 审批型
const handleTurnWithApproval = async (input: string, session: MemorySession, ask: (question: string) => Promise<string>) => {
  let result = await runner.run(availabilityAgent, input, { session });
  while (result.interruptions?.length) {
    for (const item of result.interruptions) {
      // item: RunToolApprovalItem
      displayPendingApproval({
        name: item.name,
        arguments: item.arguments,
      });
      if (await askYesNoSmart("批准?", ask, session)) {
        result.state.approve(item, { alwaysApprove: true });
      } else {
        result.state.reject(item, { alwaysReject: false });
      }
    }
    // ← 关键：传 result.state 从断点恢复，传 input 会重新开始一轮
    result = await runner.run(availabilityAgent, result.state, { session });
  }
  // availabilityAgent 无 outputType，结构化结果只在工具输出里
  const checkResult = AvailabilityCheckResultSchema.parse(toolOutputJson(result));
  displayAvailabilityCheck(checkResult);
}




main();
