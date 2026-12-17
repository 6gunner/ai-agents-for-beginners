import readline from "readline";
import { Agent, OpenAIProvider, Runner, setTracingDisabled } from "@openai/agents";
import dotenv from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  AttractionRecommendationSchema,
  AttractionReviewSchema,
} from "./schema.js";

dotenv.config();

setTracingDisabled(true)

const runner = new Runner({
  modelProvider: new OpenAIProvider({
    apiKey: process.env.MINIMAX_API_KEY,
    baseURL: process.env.MINIMAX_BASE_URL,
    useResponses: false,
  }),
  model: process.env.MINIMAX_MODEL_ID,
});

const frontDeskAgent = new Agent({
  name: "front_desk_agent",
  instructions:
    "You are a knowledgeable hotel front desk agent who specializes in local attractions. " +
    "When a guest asks about attractions in a city, provide a single, well-researched " +
    "recommendation for a popular tourist attraction. Focus on practical information: " +
    "what makes this attraction special, how long to spend there, and the best time to visit. " +
    "Be helpful and enthusiastic about your recommendation. " +
    "Return structured JSON matching the AttractionRecommendation schema.",
  outputType: AttractionRecommendationSchema,
});

const conciergeAgent = new Agent({
  name: "concierge_agent",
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

async function main() {

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.question("Enter a city to get an attraction recommendation: ", async (city) => {
    // Step 1: front desk 推荐
    const recResult = await runner.run(frontDeskAgent, `I want to visit an attraction in ${city}`);

    const recommendation = AttractionRecommendationSchema.parse(recResult.finalOutput);

    console.log(`\nRecommendation for ${city}:`);
    console.log(`Description: ${recommendation.description}`);
    console.log(`Best Time to Visit: ${recommendation.best_time_to_visit}`);

    // Step 2: concierge 审核 front desk 的推荐

    const reviewResult = await runner.run(conciergeAgent, JSON.stringify(recommendation));

    const review = AttractionReviewSchema.parse(reviewResult.finalOutput);

    console.log(`\nReview for ${recommendation.attraction_name}:`);
    console.log(`Popularity Score: ${review.popularity_score}`);
    console.log(`Visitor Rating: ${review.visitor_rating}`);
  });

}

main();