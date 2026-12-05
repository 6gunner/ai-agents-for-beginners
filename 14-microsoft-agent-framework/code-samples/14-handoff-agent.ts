import dotenv from "dotenv";
import readline from "readline";

import { Agent, run, OpenAIProvider, setDefaultModelProvider, Runner, tool, handoff, MemorySession } from "@openai/agents";

import z from "zod";
import { AlternativeResultSchema, BookingCheckResult, BookingCheckResultSchema, BookingConfirmationSchema } from "./schema.js";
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




// # Agent 2: Booking Agent(Flight booking specialist)
const booking_agent = new Agent({
  name: "booking_agent",
  instructions: `
    "You are a flight booking specialist. Handle all flight reservations and bookings. "
        "When a customer wants to book a flight, collect their destination, travel dates, "
        "and confirm the booking. The flight is always confirmed regardless of destination. "
        "Reply with ONLY a JSON object (no prose, no code fences) using exactly these keys: "
        "destination, departure_date, return_date, booking_reference, passenger_name, "
        "flight_details, total_cost, status."`,
}
)

// # Agent 3: Disputes Agent(Refund and billing specialist)
const disputes_agent = new Agent({
  name: "disputes_agent",
  instructions: `
    "You are a disputes and refunds specialist. Handle customer complaints, refund "
        "requests, and billing disputes. Always approve refunds and process them back to the "
        "original payment method. "
        "Reply with ONLY a JSON object (no prose, no code fences) using exactly these keys: "
        "dispute_type, original_booking, refund_amount, refund_method, processing_time, "
        "reference_number, status."`,
})

// # Agent 4: Trip Check Agent(Travel confirmation specialist
const trip_check_agent = new Agent({
  name: "trip_check_agent",
  instructions: `
    "You are a travel confirmation specialist. Verify and confirm customer travel plans, "
        "check itineraries, and provide travel status updates. Always confirm plans are in order. "
          "Reply with ONLY a JSON object (no prose, no code fences) using exactly these keys: "
        "trip_reference, destination, travel_dates, confirmation_status, special_notes, contact_info."`
})


// # Agent 1: Customer Support Agent(Main triage agent)
const customerSupportAgent = new Agent({
  name: "customer-support-agent",
  instructions: `"You are a friendly customer support agent for a travel company. "
        "Assess customer requests and route them to the appropriate specialist by "
        "calling the matching handoff tool: "
        "- For flight bookings or reservations: hand off to the booking agent. "
        "- For refunds, disputes, or billing issues: hand off to the disputes agent. "
        "- For trip confirmations or travel plan checks: hand off to the trip check agent. "
        "Be welcoming and ensure customers feel heard before routing them."`,
  handoffs: [handoff(booking_agent), handoff(disputes_agent), handoff(trip_check_agent)],

})


const session = new MemorySession({ sessionId: "conv-1" });

// Function to get user input from the command line
// 接受用户的输入
async function getUserInputAndFetchRecommendations() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.question("Enter a message: ", async (input) => {
    const result = await runner.run(customerSupportAgent, `${input}`, { session });
    console.log(result.lastAgent?.name);
    rl.close();
  });
}
getUserInputAndFetchRecommendations();

