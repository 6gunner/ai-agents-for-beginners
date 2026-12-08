import dotenv from "dotenv";
import readline from "readline";

import { Agent, run, OpenAIProvider, setDefaultModelProvider, Runner } from "@openai/agents";
import { displayTravelRecommendations } from "./travel-display.js";
import { AttractionsRecommendationSchema, DiningRecommendationSchema, HistoryRecommendationSchema } from "./schema.js";
import z from "zod";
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
  // 关闭 OpenAI tracing：这里用的是 MiniMax，没有 OPENAI_API_KEY，
  // 不关的话每次 run 结束都会打 "No API key provided for OpenAI tracing exporter"
  tracingDisabled: true,
});
console.log("provider create successfully");

// # Agent 1: Tourist Attractions Expert
const attractionsAgent = new Agent({
  name: "attractions-agent",
  instructions: `
You are a tourism expert specializing in attractions and activities. When given a travel destination, provide comprehensive recommendations for tourist attractions, activities, best times to visit, and transportation tips. 
Focus on popular landmarks, unique experiences, and practical travel advice. 
Return structured JSON matching the AttractionsRecommendation schema.
`,
  outputType: AttractionsRecommendationSchema,
});

// # Agent 2: Food and Dining Expert
const diningAgent = new Agent({
  name: "dining-agent",
  instructions: `
You are a culinary expert specializing in local food and dining experiences. 
When given a travel destination, provide recommendations for local cuisine, must-try dishes, recommended restaurants, and unique food experiences.
Include dining etiquette and cultural food customs. 
Return structured JSON matching the DiningRecommendation schema.
`,
  outputType: DiningRecommendationSchema,
});

// # Agent 3: History and Culture Expert
const historyAgent = new Agent({
  name: "history-agent",
  instructions: `
You are a historian and cultural expert. 
When given a travel destination, provide historical context, cultural significance, important historical periods, cultural experiences, and interesting facts.
Focus on helping travelers understand the cultural heritage and historical importance. 
Return structured JSON matching the HistoryRecommendation schema.
`,
  outputType: HistoryRecommendationSchema,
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
    // Concurrently call all three agents
    const [attractionsResult, diningResult, historyResult] = await Promise.all([
      runner.run(attractionsAgent, destination),
      runner.run(diningAgent, destination),
      runner.run(historyAgent, destination),
    ]);

    displayTravelRecommendations(
      destination,
      attractionsResult.finalOutput,
      diningResult.finalOutput,
      historyResult.finalOutput,
    );
    rl.close();
  });
}
getUserInputAndFetchRecommendations();

