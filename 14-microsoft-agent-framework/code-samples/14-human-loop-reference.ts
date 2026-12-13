/**
 * human-in-the-loop 参考实现（完整可跑）。
 *
 * 覆盖两种 HITL 形态：
 *   A) 问答型 —— 对应 14-human-loop.ipynb 的主流程，暂停点在编排层，人回答 yes/no
 *   B) 审批型 —— @openai/agents 的原生能力，暂停点在工具调用处，人批准/拒绝后从断点恢复
 *
 * REPL 命令（两种机制跑的是同一个业务，只在"yes 之后"分岔）：
 *   <任意目的地>      问答型：查房 → 无房问人 → 替代或取消（人的回答选分支）
 *   approve <目的地>  审批型：查房 → 无房问人 → 替代方案 → 下单须人批准
 *                     （人的回答授权动作，工具边界上插闸门）
 *   exit / quit / q   退出
 *
 * 运行: npx tsx 14-microsoft-agent-framework/code-samples/14-human-loop-reference.ts
 */
import dotenv from "dotenv";
import readline from "readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Agent, MemorySession, OpenAIProvider, Runner, tool } from "@openai/agents";
import z from "zod";

import {
  AvailabilityCheckResultSchema,
  ConfirmationQuestionSchema,
  AlternativeResultSchema,
  BookingConfirmationSchema,
  CancellationMessageSchema,
  UserIntentSchema,
} from "./schema.js";
import type { ConfirmationQuestion, UserIntent } from "./schema.js";
import {
  displayPendingApproval,
  displayAvailabilityCheck,
  displayConfirmationQuestion,
  displayAlternativeResult,
  displayHotelBookingResult,
  displayCancellationResult,
} from "./travel-display.js";

// 相对模块定位 .env，换 cwd 跑也不会找不到
dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env") });

/* ============================================================
 * provider
 * ============================================================ */

const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey || !baseURL || !modelId) {
  throw new Error("MINIMAX_API_KEY, MINIMAX_BASE_URL and MINIMAX_MODEL_ID environment variables must all be set.");
}

export const runner = new Runner({
  modelProvider: new OpenAIProvider({ apiKey, baseURL, useResponses: false }),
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
  parameters: z.object({ destination: z.string() }),
  needsApproval: async () => true,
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
 * 真正下单。写操作，所以 needsApproval 恒为 true —— 它就是审批型 HITL 的挂起点。
 * 挂上去之后这次调用不会立刻执行，run 会以 result.interruptions 结束，等人裁决。
 */
export const bookHotelTool = tool({
  name: "book_hotel",
  description:
    "Creates a hotel booking for the given destination. " +
    "This is a write action and always requires human approval before it runs.",
  parameters: z.object({ destination: z.string() }),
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
 * ============================================================ */

/**
 * 带工具的 agent 不能加 outputType —— outputType 会压制工具调用。
 * 代价是结构化结果只存在于工具输出里，见 toolOutputJson。
 */
export const availabilityAgent = new Agent({
  name: "availability_agent",
  instructions:
    "You are a hotel booking assistant that checks room availability. " +
    "Call the check_availability tool for the destination the user asks about, then summarize. " +
    'Reply with JSON: { "destination": string, "has_availability": boolean, "message": string }',
  tools: [checkAvailabilityTool],
});

/**
 * 下单专用。同样带工具，所以不设 outputType。
 * 需要点名必填字段（见下方 confirmationAgent 的教训），这里工具返回值就够用。
 */
export const reservationAgent = new Agent({
  name: "reservation_agent",
  instructions:
    "You are a booking clerk. Use the book_hotel tool to book the requested destination. " +
    "After the tool returns, reply with a short confirmation that includes the booking reference.",
  tools: [bookHotelTool],
});

// 下面四个都用 outputType 强制结构化输出 —— 光靠 instructions 里写 "reply with JSON" 不可靠。
// instructions 里必须点名每个必填字段，模型漏填会让 outputType 校验失败、finalOutput 变空。

export const confirmationAgent = new Agent({
  name: "confirmation_agent",
  instructions:
    "The user's requested destination has no available hotel rooms. " +
    "Ask whether they would like to see alternative destinations nearby. " +
    "You must fill BOTH fields of the output: " +
    "question — one concise friendly sentence answerable with yes or no; " +
    "destination — the unavailable destination the user asked for, copied verbatim.",
  outputType: ConfirmationQuestionSchema,
});

export const alternativeAgent = new Agent({
  name: "alternative_agent",
  instructions:
    "You are a helpful travel assistant. The user cannot find hotels in their requested city. " +
    "Suggest one alternative nearby city that has availability. " +
    "You must fill BOTH fields: alternative_destination (the city name) and reason (why it is appealing).",
  outputType: AlternativeResultSchema,
});

export const bookingAgent = new Agent({
  name: "booking_agent",
  instructions:
    "You are a booking assistant. The user has found available hotel rooms. " +
    "Encourage them to book by highlighting the destination's appeal. " +
    "You must fill ALL THREE fields: destination (the city), action (set to 'book_now'), message (encouraging).",
  outputType: BookingConfirmationSchema,
});

export const cancellationAgent = new Agent({
  name: "cancellation_agent",
  instructions:
    "The user has declined to see alternative hotel destinations. " +
    "Write a brief, understanding cancellation message. " +
    "You must fill BOTH fields: status (set to 'cancelled') and message.",
  outputType: CancellationMessageSchema,
});

/**
 * 意图分类器（问答型装置专用）。
 * 三态：approve / reject / clarify —— "有便宜点的吗"根本不是决定，走 clarify 重问。
 * instructions 点名三态各自包含哪些说法，并要求"拿不准就 clarify"。
 */
export const intentAgent = new Agent({
  name: "intent_agent",
  instructions:
    "Classify the user's reply to a yes/no question in a hotel booking assistant. " +
    "'approve' — agrees or wants to proceed (incl. 'I guess so', 'sounds good', '行', '可以'); " +
    "'reject'  — declines or wants to stop (incl. '算了', 'nah', 'not really'); " +
    "'clarify' — not a decision at all: a new question, topic change, gibberish. " +
    "When in doubt between approve and reject, choose 'clarify'. " +
    "You must fill BOTH fields: decision (one of the three) and reason (quote the words that drove it).",
  outputType: UserIntentSchema,
});

/* ============================================================
 * 小工具
 * ============================================================ */

/**
 * 从工具输出里取出文本。
 * SDK 的 output 可能是字符串、{ type:'text', text }，或结构化数组
 * （见 node_modules/@openai/agents-core/dist/runner/toolExecution.mjs 的 getToolCallOutputItem）。
 */
function outputToText(output: unknown): string | undefined {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    return output.map(outputToText).filter((s): s is string => typeof s === "string").join("");
  }
  if (output && typeof output === "object" && "text" in output) {
    return outputToText((output as { text: unknown }).text);
  }
  return undefined;
}

/**
 * 取**最后一次**工具调用的输出并解析成 JSON。
 * 取最后一次而不是第一次：模型一轮里可能查多个城市（"Paris or Tokyo?"），
 * 我们关心的是最后那次，也就是用户真正要的那个。
 */
export function toolOutputJson(result: { newItems: readonly unknown[] }): unknown {
  const outputs = result.newItems.filter(
    (i) => (i as { type?: string }).type === "tool_call_output_item",
  ) as Array<{ rawItem?: { output?: unknown } }>;

  const raw = outputToText(outputs.at(-1)?.rawItem?.output);
  if (raw === undefined) {
    throw new Error("run 结果里没有工具输出 —— 工具没被调用，或 agent 被 outputType 压制了工具调用");
  }
  return JSON.parse(raw);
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

/** 跑一次房态检查。session 透传下去，这一轮才有上下文。 */
export async function checkAvailability(destination: string, session: MemorySession) {
  const result = await runner.run(availabilityAgent, destination, { session });
  return AvailabilityCheckResultSchema.parse(toolOutputJson(result));
}

/* ============================================================
 * 人机交互
 * ============================================================ */

const YES_ANSWERS = /^(y|yes|yeah|yep|sure|ok|okay|行|好|可以|没问题|是的)\b/i;
const NO_ANSWERS = /^(n|no|nope|nah|cancel|stop|算了|不|不用|不要|否)\b/i;

/** 快路径判定：明确肯定/否定返回布尔，认不出返回 null（交给 LLM 兜底）。 */
export function quickDecision(raw: string): boolean | null {
  const t = raw.trim();
  if (YES_ANSWERS.test(t)) return true;
  if (NO_ANSWERS.test(t)) return false;
  return null;
}

/** 把人的一句话判成三态。用独立 session：分类器的分析文本别混进 booking agent 的历史。 */
async function classifyIntent(reply: string, question: string): Promise<UserIntent> {
  const scratch = new MemorySession({ sessionId: `intent-${Date.now()}` });
  const r = await runner.run(
    intentAgent,
    `Question asked to the user: ${question}\nUser replied: ${reply}`,
    { session: scratch },
  );
  return requireOutput(r, "intent_agent");
}

/**
 * 问答型装置：宽松吃自由文本。
 * 明确肯定/否定走快路径（0ms、免费、确定）；认不出的才付一次 LLM 调用；
 * 三态里的 clarify 重问一次，不强行二选一。
 */
export async function askYesNoSmart(
  prompt: string,
  ask: (p: string) => Promise<string>,
): Promise<boolean> {
  for (; ;) {
    const raw = (await ask(prompt)).trim();
    if (!raw) return false; // EOF / 空输入按拒绝处理，走安全分支
    const quick = quickDecision(raw);
    if (quick !== null) return quick;

    const { decision, reason } = await classifyIntent(raw, prompt);
    console.log(`  [intent] ${decision} — ${reason}`);

    if (decision === "approve") return true;
    if (decision === "reject") return false;
    console.log("  这句我没听成一个决定，再说一次？");
  }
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

/** 宽松的 yes/no 判定。认不出来就再问，不默认取消。 */
async function askYesNo(
  prompt: string,
  ask: (p: string) => Promise<string>,
): Promise<boolean> {
  for (; ;) {
    const raw = (await ask(prompt)).trim();
    if (!raw) return false; // EOF / 空输入按拒绝处理，走安全分支
    if (YES_ANSWERS.test(raw)) return true;
    if (NO_ANSWERS.test(raw)) return false;
    console.log(`  没听懂 "${raw}"，请回答 yes 或 no。`);
  }
}

/* ============================================================
 * B) 审批型 HITL —— SDK 原生的中断 / 恢复
 * ============================================================ */

/**
 * 跑一个带 needsApproval 工具的 agent，遇到中断就问人，批完继续。
 *
 * 关键的三点：
 *   1. result.interruptions 是这次 run 挂起的待办列表（RunToolApprovalItem[]）
 *   2. state.approve / state.reject 改的是同一个 state 对象
 *   3. 恢复就是把 RunState 当作 input 传回 run() —— 不是传字符串
 *
 * reject 不抛异常：SDK 把 approval_rejected 文本喂回模型，run 正常结束，
 * finalOutput 可能变成模型的道歉文本，所以展示层要能兜住。
 */
export async function runWithApproval(
  agent: Agent<any, any>,
  input: string,
  session: MemorySession,
  ask: (p: string) => Promise<string>,
) {
  let result = await runner.run(agent, input, { session });

  while (result.interruptions?.length) {
    for (const item of result.interruptions) {
      displayPendingApproval({ name: item.name, arguments: item.arguments });
      const approved = await askYesNo("批准这次工具调用吗？(yes/no) ", ask);
      if (approved) {
        result.state.approve(item, { alwaysApprove: true });
      } else {
        result.state.reject(item, { alwaysReject: true });
      }
    }
    // 同一个 state，从断点继续
    result = await runner.run(agent, result.state);
  }
  return result;
}

/* ============================================================
 * A) 问答型 HITL —— 14-human-loop.ipynb 的主流程
 * ============================================================ */

/** 两种机制共享的前半段：查房 → 无房 → confirmationAgent 生成问句。
 *  人还没被问过 —— 问的方式正是两种机制分岔的地方，所以放到各自 handler 里。
 *  返回 null 表示"有房，不需要问人"。
 */
async function checkAndConfirm(
  input: string,
  session: MemorySession,
): Promise<{ question: ConfirmationQuestion } | null> {
  const check = await checkAvailability(input, session);
  displayAvailabilityCheck(check);

  if (check.has_availability) return null;

  const confirmResult = await runner.run(
    confirmationAgent,
    `The user asked for ${check.destination}, but there are no rooms. Ask whether they want alternatives.`,
    { session },
  );
  const question = requireOutput(confirmResult, "confirmation_agent");
  displayConfirmationQuestion(question);
  return { question };
}

/* ============================================================
 * A) 问答型 —— 人的回答是"意图"，宽松分类后选分支
 * ============================================================ */

/** QA 装置：吃自由文本（"yeah sure" 也算肯定），intentAgent 三态兜底，认不出就重问。 */
export async function handleTurn(
  input: string,
  session: MemorySession,
  ask: (p: string) => Promise<string>,
): Promise<void> {
  try {
    const prepared = await checkAndConfirm(input, session);
    if (prepared === null) {
      const result = await runner.run(
        bookingAgent,
        `User wanted rooms. Rooms ARE available. Write a booking confirmation.`,
        { session },
      );
      displayHotelBookingResult(requireOutput(result, "booking_agent"));
      return;
    }

    // —— 第 1 次人机交互：问句相同，答复被当作"意图"来分类 ——
    const wantsAlternatives = await askYesNoSmart(`AI: ${prepared.question.question} `, ask);

    if (!wantsAlternatives) {
      const result = await runner.run(cancellationAgent, `The user declined alternatives. Acknowledge.`, { session });
      displayCancellationResult(requireOutput(result, "cancellation_agent"));
      return;
    }

    const result = await runner.run(
      alternativeAgent,
      `The user wants an alternative near ${prepared.question.destination}. Suggest one.`,
      { session },
    );
    displayAlternativeResult(requireOutput(result, "alternative_agent"));
  } catch (error) {
    // 任何一轮 LLM 调用 / 解析失败都不能带走整个 REPL
    console.error(`  ✗ 这一轮失败了: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/* ============================================================
 * B) 审批型 —— 同样的问句，但答复被当作"授权"来处理
 * ============================================================
 * 问句一模一样，差别全在交互装置上：
 *   QA    : 宽松 —— "yeah sure" 也算肯定，LLM 三态兜底，认不出就重问
 *   审批型: 严格 —— 只认明确的肯定，认不出一律 fail-closed（当作拒绝）
 * 这不是渐进式安全增强，是语义差异：这里人的回答是授权请求，
 * 不是意图陈述。误授权的代价是真实的（会真的去生成替代方案并推进流程）。
 * ============================================================ */

/** 审批装置：严格 yes/no，fail-closed。EOF/空/含糊都当拒绝。 */
async function approveAlternatives(
  question: ConfirmationQuestion,
  ask: (p: string) => Promise<string>,
): Promise<boolean> {
  const APPROVE = /^(y|yes|sure|ok|okay|批准|同意|确认|想看|要)\s*$/i;
  for (; ;) {
    const text = (await ask(`⏸  授权请求: AI: ${question.question} `)).trim();
    if (!text) return false;               // EOF / 空输入 → 拒绝
    if (APPROVE.test(text)) return true;
    console.log("  未收到明确授权，按拒绝处理。请回答 yes 或 no。");
    return false;                          // fail-closed：含糊即拒绝，不重问
  }
}

/** Approval 型：人的回答是授权，闸门在第一次交互。 */
export async function handleTurnApproval(
  input: string,
  session: MemorySession,
  ask: (p: string) => Promise<string>,
): Promise<void> {
  try {
    const prepared = await checkAndConfirm(input, session);
    if (prepared === null) {
      const result = await runner.run(
        bookingAgent,
        `User wanted rooms. Rooms ARE available. Write a booking confirmation.`,
        { session },
      );
      displayHotelBookingResult(requireOutput(result, "booking_agent"));
      return;
    }

    // —— 第 1 次人机交互：同一个问句，但走审批装置 ——
    const authorized = await approveAlternatives(prepared.question, ask);

    if (!authorized) {
      const result = await runner.run(cancellationAgent, `The user did not authorize alternatives. Acknowledge.`, { session });
      displayCancellationResult(requireOutput(result, "cancellation_agent"));
      return;
    }

    const result = await runner.run(
      alternativeAgent,
      `The user authorized an alternative near ${prepared.question.destination}. Suggest one.`,
      { session },
    );
    displayAlternativeResult(requireOutput(result, "alternative_agent"));
  } catch (error) {
    console.error(`  ✗ 这一轮失败了: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/* ============================================================
 * 入口
 * ============================================================ */

async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  let closed = false;
  rl.on("close", () => {
    closed = true;
    console.log("\nBye.");
  });

  const ask = makeAsker(rl, () => closed);
  const session = new MemorySession({ sessionId: `conv-${Date.now()}` });

  console.log("Human-in-the-Loop 参考实现（同一业务，两种机制）");
  console.log("  <目的地>      问答型：人的回答选分支");
  console.log("  approve <城>  审批型：人的回答授权动作，下单前会再问一次");
  console.log("  exit         退出\n");

  // 整个 REPL 是串行的：一轮彻底跑完（包括问人）才轮到下一轮
  for (; ;) {
    const line = (await ask("You: ")).trim();
    // closed 要先于空行判断：EOF 时 ask 返回 ""，先判 !line 会空转死循环
    if (closed) return;
    if (!line) continue;
    if (/^(exit|quit|q)$/i.test(line)) {
      rl.close();
      return;
    }

    const approve = /^approve\s+(.+)$/i.exec(line);
    if (approve) {
      await handleTurnApproval(approve[1]!.trim(), session, ask);
    } else {
      await handleTurn(line, session, ask);
    }
  }
}

// 被 import 时不启动 REPL —— 否则测试/脚本一 import 就挂住等 stdin
const entry = process.argv[1];
if (entry && pathToFileURL(entry).href === import.meta.url) {
  await main();
}
