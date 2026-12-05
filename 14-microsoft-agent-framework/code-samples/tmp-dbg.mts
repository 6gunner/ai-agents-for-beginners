import dotenv from "dotenv";
import { Agent, OpenAIProvider, Runner, tool } from "@openai/agents";
import z from "zod";
dotenv.config({ path: "/Users/keyang/Workspace/private-ai/ai-agents-for-beginners/.env" });

const provider = new OpenAIProvider({
  apiKey: process.env.MINIMAX_API_KEY!,
  baseURL: process.env.MINIMAX_BASE_URL!,
  useResponses: false,
});
const runner = new Runner({ modelProvider: provider, model: process.env.MINIMAX_MODEL_ID!, tracingDisabled: true });

const t = tool({
  name: "check-availability",
  description: "Check hotel availability.",
  parameters: z.object({ destination: z.string() }),
  execute: async ({ destination }) => JSON.stringify({ destination, has_availability: true }),
});
const agent = new Agent({ name: "a", instructions: "Call check-availability then answer.", tools: [t] });
const r = await runner.run(agent, "Tokyo");
console.log("\n===== newItems types =====");
for (const it of r.newItems) console.log(" ", it.type);
console.log("===== rawResponses[0].tools =====");
console.log("  tool names sent:", JSON.stringify(r.rawResponses?.[0]?.tools?.map((x: any) => x.name)));
console.log("===== usage =====");
console.log(" ", JSON.stringify(r.rawResponses?.[0]?.usage));
