import dotenv from "dotenv";
import readline from "readline";

import { Agent, run, OpenAIProvider, setDefaultModelProvider, Runner, tool } from "@openai/agents";

import z from "zod";
import { AlternativeResultSchema, AvailabilityCheckResult, AvailabilityCheckResultSchema, BookingConfirmationSchema } from "./schema.js";
dotenv.config();
// Tourist attractions and activities recommendations.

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

const runner = new Runner({
  modelProvider: openapiProvider,
  model: modelId,
});
console.log("provider create successfully");

const checkAvailabilityTool = tool({
  name: "check_availability",
  description: "Checks if hotel rooms are available at the specified destination. Returns JSON with fields: destination (string), has_availability (bool), and message (string).",
  parameters: z.object({
    destination: z.string(),
  }),
  execute: async ({ destination }) => {
    const citiesWithRooms = ["stockholm", "seattle", "tokyo", "london", "amsterdam"];
    const hasRooms = citiesWithRooms.includes(destination.toLowerCase());
    return JSON.stringify({ destination, has_availability: hasRooms, message: hasRooms ? "Rooms are available." : "No rooms available." });
  },
});

// # Agent 1: availabilityAgent
const availabilityAgent = new Agent({
  name: "availability-agent",
  instructions: `You are a hotel booking assistant that checks room availability. Use the hotel_booking tool to check if rooms are available at the destination. Return JSON with fields: destination (string), has_availability (bool), and message (string). The message should summarize the availability status."
Return structured JSON matching the BookingCheckResult schema.
`,
  tools: [checkAvailabilityTool],
});

const alternativeAgent = new Agent({
  name: "alternative-agent",
  instructions: `
 "You are a helpful travel assistant. When a user cannot find hotels in their requested city, "
            "suggest an alternative nearby city that has availability. "
            "Return JSON with fields: alternative_destination (string) and reason (string). "
            "Make your suggestion sound appealing and helpful."
`,
  outputType: AlternativeResultSchema,
});

// # Agent 3: History and Culture Expert
const bookingConformAgent = new Agent({
  name: "booking-confirmation-agent",
  instructions: `
 "You are a booking assistant. The user has found available hotel rooms. "
            "Encourage them to book by highlighting the destination's appeal. "
            "Return JSON with fields: destination (string), action (string), and message (string). "
            "The action should be 'book_now' and message should be encouraging."
`,
  outputType: BookingConfirmationSchema,
});

// Function to get user input from the command line
// 接受用户的输入，然后并发调用三个agent，汇总结果
async function getUserInputAndFetchRecommendations() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.question("Enter a travel destination: ", async (destination) => {
    console.log(`Fetching recommendations for ${destination}...`);
    const availabilityResult = await runner.run(availabilityAgent, destination);

    const toolOut = availabilityResult.newItems.find(i => i.type === "tool_call_output_item") as any;
    const raw = toolOut?.rawItem?.output?.text;
    const check = AvailabilityCheckResultSchema.parse(JSON.parse(raw));  // 仍然校验，但数据来自工具
    console.log(`Availability Check Result: ${check.message}`);
    if (check.has_availability) {
      const r2 = await runner.run(bookingConformAgent, `User wanted ${destination}. Rooms ARE available. Write a booking confirmation.`);
      console.log(r2.finalOutput);
    } else {
      const r = await runner.run(alternativeAgent, `${destination}没房间了，推荐一个类似的地方`);
      console.log(r.finalOutput);
    }
    rl.close();
  });
}
getUserInputAndFetchRecommendations();

