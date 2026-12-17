import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { RecommendTravelSchema } from "./schema.js";

// 1. 创建 Server
// capabilities 由 SDK 根据注册的工具自动推导，不需要手动传。
const server = new McpServer({
  name: "mcp-server/amap-maps",
  version: "0.1.0",
});

// ── MCP 工具注册 ────────────────────────────────────────────────────────────
// 一个工具搞定：用户提到目的地城市就触发，返回住宿 + 活动推荐

server.registerTool(
  "recommend_travel",
  {
    description:
      "Get travel recommendations for a city — returns both accommodations " +
      "(with price and rating) and local activities (food, culture, adventure).",
    inputSchema: RecommendTravelSchema.shape,
  },
  ({ city }) => {
    console.log(`recommend_travel called, city: ${city}`);

    const accommodations: Record<string, Array<{ name: string; price: number; rating: number }>> = {
      Tokyo: [
        { name: "Shinjuku Modern Apartment", price: 120, rating: 4.8 },
        { name: "Traditional Ryokan in Asakusa", price: 200, rating: 4.9 },
        { name: "Shibuya Studio", price: 85, rating: 4.5 },
      ],
      Paris: [
        { name: "Le Marais Charming Flat", price: 150, rating: 4.7 },
        { name: "Montmartre Artist Loft", price: 110, rating: 4.6 },
      ],
      Barcelona: [
        { name: "Gothic Quarter Penthouse", price: 130, rating: 4.8 },
        { name: "Barceloneta Beach Flat", price: 95, rating: 4.4 },
      ],
      NewYork: [
        { name: "Manhattan Skyline Loft", price: 280, rating: 4.7 },
        { name: "Brooklyn Brownstone", price: 180, rating: 4.6 },
        { name: "Williamsburg Loft", price: 150, rating: 4.8 },
        { name: "Central Park Studio", price: 220, rating: 4.5 },
      ],
      London: [
        { name: "Soho Penthouse", price: 200, rating: 4.6 },
        { name: "Notting Hill Townhouse", price: 190, rating: 4.7 },
        { name: "Camden Canal Apartment", price: 120, rating: 4.4 },
      ],
      Rome: [
        { name: "Trastevere Villa", price: 160, rating: 4.9 },
        { name: "Colosseum View Studio", price: 210, rating: 4.8 },
        { name: "Monti District Apartment", price: 100, rating: 4.5 },
      ],
      Sydney: [
        { name: "Bondi Beach House", price: 175, rating: 4.7 },
        { name: "Darling Harbour Penthouse", price: 250, rating: 4.8 },
        { name: "Surry Hills Warehouse", price: 140, rating: 4.6 },
      ],
      Bangkok: [
        { name: "Sukhumvit Condo", price: 55, rating: 4.5 },
        { name: "Riverside View Suite", price: 90, rating: 4.7 },
        { name: "Old City Heritage Inn", price: 40, rating: 4.4 },
      ],
      Dubai: [
        { name: "Marina Sky Apartment", price: 200, rating: 4.9 },
        { name: "Palm Jumeirah Villa", price: 350, rating: 4.8 },
        { name: "Downtown Burj View Suite", price: 175, rating: 4.7 },
      ],
      CapeTown: [
        { name: "V&A Waterfront Apartment", price: 130, rating: 4.6 },
        { name: "Bo-Kaap Colorful House", price: 85, rating: 4.8 },
        { name: "Table Mountain View Lodge", price: 110, rating: 4.9 },
      ],
    };

    const experiences: Record<string, Record<string, string[]>> = {
      Tokyo: {
        food: ["Tsukiji Market Tour ($45)", "Ramen Making Class ($60)", "Sake Tasting ($35)"],
        culture: ["Tea Ceremony ($50)", "Samurai Museum ($15)", "Sumo Tournament ($80)"],
        adventure: ["Mt. Fuji Day Trip ($120)", "Go-kart City Tour ($80)"],
      },
      Paris: {
        food: ["Wine & Cheese Tasting ($55)", "Cooking Class ($90)", "Market Tour ($40)"],
        culture: ["Louvre Guided Tour ($35)", "Montmartre Art Walk ($25)"],
      },
      Barcelona: {
        food: ["La Boqueria Market Tour ($30)", "Paella Cooking Class ($65)", "Cava Tasting ($40)"],
        culture: ["Sagrada Familia Skip-the-Line ($55)", "Gothic Quarter Walking Tour ($20)"],
        adventure: ["Costa Brava Boat Trip ($70)", "Rock Climbing in Montserrat ($85)"],
      },
      NewYork: {
        food: ["Brooklyn Bagel Tour ($35)", "Pizza Making Class ($50)", "Rooftop Bar Crawl ($45)"],
        culture: ["Broadway Show ($80)", "Metropolitan Museum Tour ($30)", "Central Park Horse Carriage ($60)"],
        adventure: ["Statue of Liberty Ferry ($25)", "Coney Island Day Trip ($40)"],
      },
      London: {
        food: ["Borough Market Tour ($30)", "Afternoon Tea Experience ($55)", "Pub Crawl Shoreditch ($35)"],
        culture: ["Tower of London ($45)", "West End Show ($70)", "British Museum Highlights ($25)"],
        adventure: ["London Eye Sunset Flight ($50)", "Thames Kayaking ($60)"],
      },
      Rome: {
        food: ["Trastevere Food Tour ($50)", "Pasta Making Class ($40)", "Gelato Tasting ($20)"],
        culture: ["Colosseum & Forum ($45)", "Vatican Museums Early Entry ($40)", "Pantheon Walk ($10)"],
        adventure: ["Appian Way Bike Tour ($55)", "Canyon Catacombs Tour ($35)"],
      },
      Sydney: {
        food: ["Fish Market Breakfast ($30)", "Harbour Ferry Lunch ($50)", "Bondi Icecream Tour ($15)"],
        culture: ["Sydney Opera House Tour ($45)", "The Rocks Heritage Walk ($20)"],
        adventure: ["Bondi to Coogee Ocean Swim ($0)", "Blue Mountains Day Trip ($75)"],
      },
      Bangkok: {
        food: ["Street Food Tuk-Tuk Tour ($40)", "Thai Cooking Class ($35)", "Mango Sticky Rice Tasting ($5)"],
        culture: ["Grand Palace Tour ($15)", "Wat Pho Temple Visit ($10)", "Longtail Boat Tour ($25)"],
        adventure: ["Damnoen Saduak Floating Market ($50)", "Tiger Cave Temple Hike ($20)"],
      },
      Dubai: {
        food: ["Gold Souk Spice Tour ($35)", "Desert BBQ Dinner ($60)", "Emirati Cooking Class ($45)"],
        culture: ["Burj Khalifa Sky Deck ($50)", "Old Dubai Heritage Walk ($30)", "Jumeirah Mosque Visit ($10)"],
        adventure: ["Desert Safari Dune Bashing ($80)", "Skydiving over Palm ($200)"],
      },
      CapeTown: {
        food: ["Bo-Kaap Food Tour ($40)", "Cape Malay Cooking Class ($35)", "Groot Constantia Wine Tasting ($45)"],
        culture: ["Robben Island Ferry ($35)", "Zeitz MOCAA Art Museum ($20)", "Company Garden Walk ($0)"],
        adventure: ["Table Mountain Cable Car ($25)", "Cape Point Seal Cruise ($55)"],
      },
    };

    const listings = accommodations[city] ?? [];
    const cityExp = experiences[city] ?? {};

    let text = `=== Travel Recommendations for ${city} ===\n\n`;

    // 住宿
    if (listings.length > 0) {
      text += "Accommodations:\n";
      text += listings
        .map((l) => `  - ${l.name}: $${l.price}/night (★${l.rating})`)
        .join("\n");
      text += "\n";
    } else {
      text += `No accommodations found for ${city}.\n\n`;
    }

    // 活动
    if (Object.keys(cityExp).length > 0) {
      text += "Local Experiences:\n";
      for (const [cat, items] of Object.entries(cityExp)) {
        text += `\n  ${cat.charAt(0).toUpperCase() + cat.slice(1)}:\n`;
        text += items.map((e) => `    - ${e}`).join("\n");
      }
      text += "\n";
    } else {
      text += `No experiences found for ${city}.\n`;
    }

    return { content: [{ type: "text", text }] };
  },
);

// 2. 连接 transport 并启动
const transport = new StdioServerTransport();
await server.connect(transport);
