import { Agent, setDefaultModelProvider, OpenAIProvider, tool, run, Runner, MemorySession } from '@openai/agents';
import dotenv from 'dotenv';
import OpenAI from 'openai';
import { z } from 'zod';
dotenv.config();

const apiKey = process.env.MINIMAX_API_KEY;
const baseURL = process.env.MINIMAX_BASE_URL;
const modelId = process.env.MINIMAX_MODEL_ID;
if (!apiKey || !baseURL || !modelId) {
  throw new Error('MINIMAX_API_KEY, MINIMAX_BASE_URL and MINIMAX_MODEL_ID environment variables must all be set.');
}

// Point the default model provider at MiniMax's OpenAI-compatible endpoint.
// useResponses: false forces the /chat/completions API, which MiniMax supports.
setDefaultModelProvider(new OpenAIProvider({
  apiKey,
  baseURL,
  useResponses: false,
}));

const getRandomDestinationTool = tool({
  name: "get_random_destination",
  description: "Get a random travel destination",
  parameters: z.object({}),
  execute: () => {
    const destinations = [
      "杭州, 中国",
      "上海, 中国",
      "广州, 中国",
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

// Define Agent Identity and Comprehensive Instructions
// Agent name for identification and logging purposes
const AGENT_NAME = "TravelAgent";
// Detailed instructions that define the agent's personality, capabilities, and behavior
// This system prompt shapes how the agent responds and interacts with users
const AGENT_INSTRUCTIONS = `
You are a helpful AI Agent that can help plan vacations for customers.

  Important: When users specify a destination, always plan for that location.Only suggest random destinations when the user hasn't specified a preference.

When the conversation begins, introduce yourself with this message:
"Hello! I'm your TravelAgent assistant. I can help plan vacations and suggest interesting destinations for you. Here are some things you can ask me:
1. Plan a day trip to a specific location
2. Suggest a random vacation destination
3. Find destinations with specific features(beaches, mountains, historical sites, etc.)
4. Plan an alternative trip if you don't like my first suggestion

What kind of trip would you like me to help you plan today ? "

Always prioritize user preferences.If they mention a specific destination like "Bali" or "Paris," focus your planning on that location rather than suggesting alternatives.
`;
const agent = new Agent({
  name: AGENT_NAME,
  instructions: AGENT_INSTRUCTIONS,
  tools: [
    getRandomDestinationTool,
  ]
});

const runner = new Runner({
  model: modelId,
  modelSettings: { temperature: 0.7 },
});

// Shared conversation session: keeps the full history across multiple runner.run calls,
// so follow-up messages like "that destination" can reference what was said earlier.
const session = new MemorySession();

// Execute Agent: Initial vacation planning request (streaming)
console.log(`\n🧑 User: "Please help me plan a vacation for me? About 3 days in China. You suggest a random destionation."`);
console.log(`🤖 ${AGENT_NAME}: `);
const result = await runner.run(agent, "Please help me plan a vacation for me? About 3 days in China. You suggest a random destionation.", {
  stream: true,
  session
});
for await (const chunk of result.toTextStream()) {
  process.stdout.write(chunk);
  await new Promise(resolve => setTimeout(resolve, 50)); // Simulate streaming delay
}
console.log("\n");

// Execute Agent: Follow-up request with context awareness
// The agent remembers the previous destination suggestion (via `session`) and
// will propose an alternative — demonstrating contextual conversation in .NET-style agents.
console.log(`🧑 User: "I don't like that destination. Plan me another vacation."`);
console.log(`🤖 ${AGENT_NAME}: `);
const result2 = await runner.run(agent, "I don't like that destination. Plan me another vacation.", {
  stream: true,
  session
});
for await (const chunk of result2.toTextStream()) {
  process.stdout.write(chunk);
  await new Promise(resolve => setTimeout(resolve, 50)); // Simulate streaming delay
}
console.log("\n");
