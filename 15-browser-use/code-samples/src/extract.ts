import type { Page } from "playwright";
import type OpenAI from "openai";
import { zodToJsonSchema } from "zod-to-json-schema";
import { SearchResultSchema, type SearchResult } from "./types.js";

const EXTRACTION_PROMPT = `Extract ALL Airbnb Home listings visible on this page. DO NOT include "Experiences" or other non-home listings.

For each listing, extract:
- Title/name of the property
- Price per night (numeric value only, without currency symbols)
- Currency (SEK for Swedish Krona)
- Rating if visible
- URL: The full link to the listing detail page (should start with https://www.airbnb.com/rooms/)

After extracting all listings:
- Identify which listing has the LOWEST price
- Calculate the average price across all listings
- Determine the price range (min to max)

Focus on the listing cards on the search results page.
Only include listings where you can clearly see the price.
IMPORTANT: Extract the actual URL/link for each listing so users can click on it.`;

export async function extractSearchResults(
  openai: OpenAI,
  model: string,
  page: Page
): Promise<SearchResult> {
  console.log("  👁️  AI is analyzing the page and reading prices...");

  const screenshotB64 = (await page.screenshot()).toString("base64");

  const response = await openai.chat.completions.create({
    model,
    max_tokens: 2000,
    temperature: 0.0,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: EXTRACTION_PROMPT },
          {
            type: "image_url",
            image_url: {
              url: `data:image/png;base64,${screenshotB64}`,
              detail: "auto",
            },
          },
        ],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "SearchResult",
        schema: zodToJsonSchema(SearchResultSchema),
      },
    },
  });

  const rawContent = response.choices[0]?.message?.content ?? "{}";
  console.log(`  📄 Raw response received (${rawContent.length} chars)`);

  let json: unknown;
  try {
    json = JSON.parse(rawContent);
  } catch {
    const match = rawContent.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
    if (match) {
      json = JSON.parse(match[1]);
    } else {
      throw new Error(`Failed to parse JSON:\n${rawContent.slice(0, 200)}`);
    }
  }

  const result = SearchResultSchema.parse(json);

  console.log(
    `  📊 Extracted ${result.total_listings_found} listings, ` +
    `cheapest: ${result.cheapest_listing.price_per_night} ${result.cheapest_listing.currency}`
  );

  return result;
}
