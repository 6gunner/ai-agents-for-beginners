import { Agent, setDefaultOpenAIClient, setDefaultModelProvider, tool, run } from '@openai/agents';
import { OpenAI } from 'openai';
import dotenv from 'dotenv';
import { z } from 'zod';
dotenv.config();

const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey) {
  throw new Error('OPENAI_API_KEY environment variable is not set.');
}

const client = new OpenAI({
  baseURL,
  apiKey,
});
setDefaultOpenAIClient(client);
setDefaultModelProvider();

const getRandomDestinationTool = tool({
  name: "get_random_destination",
  description: "Get a random travel destination",
  parameters: z.nullable,
  execute: () => {
    const destinations = [
      "Paris, France",
      "Tokyo, Japan",
      "New York City, USA",
      "Sydney, Australia",
      "Rome, Italy",
      "Barcelona, Spain",
      "Cape Town, South Africa",
      "Rio de Janeiro, Brazil",
      "Bangkok, Thailand",
      "Vancouver, Canada"
    ]
    const randomIndex = Math.floor(Math.random() * destinations.length);
    const randomDestination = destinations[randomIndex];
    return randomDestination || ""
  }
})

const agent = new Agent({
  name: 'MyAgent',
  instructions: "You are a helpful AI Agent that can help plan vacations for customers at random destinations",
  model: modelId,
  tools: [
    getRandomDestinationTool,
  ]
});

const result = await run(agent, "Please help me plan a vacation for my family.", {
  stream: true
});
for await (const event of result) {
  console.log(event);
}
