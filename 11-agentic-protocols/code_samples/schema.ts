import { z } from "zod";

// 推荐工具：用户提到目的地城市就触发，返回住宿 + 活动推荐
export const RecommendTravelSchema = z.object({
  city: z
    .string()
    .describe("The destination city for travel recommendations"),
});
