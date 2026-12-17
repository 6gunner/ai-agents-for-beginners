import readline from "node:readline";
import { Agent, Runner, OpenAIProvider, setTracingDisabled, MCPServerStdio, type AgentInputItem } from "@openai/agents";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

dotenv.config();
setTracingDisabled(true);

// ── 模型配置 ────────────────────────────────────────────────────────────────
const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey || !baseURL || !modelId) {
  throw new Error(
    "MINIMAX_API_KEY, MINIMAX_BASE_URL and MINIMAX_MODEL_ID environment variables must all be set.",
  );
}

const runner = new Runner({
  modelProvider: new OpenAIProvider({
    apiKey,
    baseURL,
    useResponses: false,
  }),
  model: modelId,
});

// ── MCP 客户端：spawn 11-mcp-server.ts 子进程（整个会话期间保持连接）─────────
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const serverPath = resolve(__dirname, "11-mcp-server.ts");

const mcpServer = new MCPServerStdio({
  command: "npx",
  args: ["tsx", serverPath],
  name: "amap-maps-server",
});

await mcpServer.connect();

// ── 构建 MCP 风格 Agent ─────────────────────────────────────────────────────
const accommodationAgent = new Agent({
  name: "AccommodationAgent",
  instructions:
    "You are a travel specialist powered by MCP-connected services.\n\n" +
    "IMPORTANT: You do NOT have real-time data about accommodations or activities. " +
    "You MUST call the recommend_travel tool with the user's destination city " +
    "to get real listings and activities. NEVER answer from your own knowledge.\n\n" +
    "The recommend_travel tool returns:\n" +
    "- Accommodations: name, price per night, rating\n" +
    "- Local experiences: food, culture, adventure activities\n\n" +
    "Workflow:\n" +
    "1. Extract the destination city from the user's message\n" +
    "2. Call recommend_travel with that city\n" +
    "3. Based on the tool results, make personalized recommendations " +
    "considering the user's budget, interests, and travel style\n" +
    "4. Present a cohesive travel plan",
  mcpServers: [mcpServer],
});

// ── 对话循环 ──────────────────────────────────────────────────────────────
// 用 history 做 memory，但只保留 user + assistant 文本消息。
// MiniMax 的 chat completions endpoint 不支持 tool/tool_result message role，
// 所以要从 result.history 中过滤掉 FunctionCallItem 和 FunctionCallResultItem，
// 只留 UserMessageItem 和 AssistantMessageItem。
let history: AgentInputItem[] = [];

async function chatLoop() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log(
    "\n🤖 AccommodationAgent is ready. Tell me about your trip!\n" +
    "(type 'quit' to exit)\n",
  );

  while (true) {
    const query = await new Promise<string>((resolve) =>
      rl.question("\nWhere do you want to travel? (e.g., 'Tokyo' or 'Tokyo, 5 nights, love food'): ", resolve),
    );

    if (query.trim().toLowerCase() === "quit") break;

    // 把本轮 user 消息追加到 history，传入 runner
    // 注意：content 必须是 string（不是 [{ type: "input_text", text }] 数组），
    // 否则 MiniMax chat completions 会拒绝
    history = [...history, { type: "message", role: "user", content: query } as AgentInputItem];

    console.log("\n🤖 AccommodationAgent is thinking...\n");
    const result = await runner.run(accommodationAgent, history);

    // result.history 包含本轮全部 items，但 MiniMax 不支持 tool message role，
    // 只保留 user + assistant 文本，过滤掉 tool call / tool result / reasoning
    history = result.history.filter(
      (item) =>
        item.type === "message" &&
        (item.role === "user" || item.role === "assistant"),
    );

    // ── 调试：打印工具调用链路 ──────────────────────────────────────────────
    for (const item of result.newItems) {
      if (item.type === "tool_call_item" && item.rawItem.type === "function_call") {
        console.log(`🔧 Tool call: ${item.rawItem.name}(${item.rawItem.arguments})`);
      }
      if (item.type === "tool_call_output_item") {
        console.log(`✅ Tool result: ${JSON.stringify(item.output)}\n =====end=====`);
      }
    }

    console.log(`\n${result.finalOutput}`);
  }

  await mcpServer.close();
  rl.close();
  console.log("\n👋 Goodbye!");
}

chatLoop();
