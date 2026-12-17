import { z } from "zod";

// ── 房源单个条目（替换 Python 的 AirbnbListing）──

export const AirbnbListingSchema = z.object({
  title: z.string().describe("Name/title of the listing"),
  price_per_night: z
    .number()
    .describe(
      "Price per night as a number (extract just the numeric value, ignore currency symbols)"
    ),
  currency: z.string().default("SEK").describe("Currency code (SEK for Swedish Krona)"),
  rating: z.number().optional().describe("Rating score if visible"),
  url: z.string().optional().describe("Full URL link to the listing page"),
});

// ── 搜索结果的完整结构化数据（替换 Python 的 SearchResult）──

export const SearchResultSchema = z.object({
  location: z.string().describe("Search location (Stockholm, Sweden)"),
  total_listings_found: z.number().describe("Number of listings found on the page"),
  listings: z
    .array(AirbnbListingSchema)
    .describe("List of all listings with prices extracted from the page"),
  cheapest_listing: AirbnbListingSchema.describe(
    "The listing with the lowest price per night"
  ),
  average_price: z.number().describe("Average price per night across all listings"),
  price_range: z.string().describe("Price range as 'min - max SEK'"),
});

export type AirbnbListing = z.infer<typeof AirbnbListingSchema>;
export type SearchResult = z.infer<typeof SearchResultSchema>;

// ── Agent 循环每步推理输出的结构化数据 ──
// 替换 Python 中 Agent.run() 返回的 AgentHistory 中的 model_actions

export const AgentStepSchema = z.object({
  step: z.number(),
  eval: z.string().describe("What the agent observed on the current browser state"),
  next_goal: z.string().describe("Concise description of the next goal"),
  action_type: z.enum([
    "go_to_url",
    "click_element_by_prompt",
    "type_text",
    "done",
  ]),
  action_params: z.record(z.unknown()).default({}),
});

export type AgentStep = z.infer<typeof AgentStepSchema>;

// ── Agent 循环使用的 JSON Schema（Azure response_format 需要）──

export const agentActionJsonSchema = {
  type: "object",
  properties: {
    eval: { type: "string" },
    next_goal: { type: "string" },
    action: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["go_to_url", "click_element_by_prompt", "type_text", "done"],
        },
        url: { type: "string" },
        prompt: { type: "string" },
        text: { type: "string" },
      },
      required: ["type"],
    },
  },
  required: ["eval", "next_goal", "action"],
};
