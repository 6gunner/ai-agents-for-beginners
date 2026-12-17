import zod from "zod";
// 旅行推荐结果的终端展示工具
// 把三个 agent 的结构化输出整理成可读的文本打印出来
export const AttractionsRecommendationSchema = zod.object({
  destination: zod.string(),
  top_attractions: zod.array(zod.string()),
  activities: zod.array(zod.string()),
  best_time_to_visit: zod.string(),
  transportation_tips: zod.string(),
});



// Food and dining recommendations.
export const DiningRecommendationSchema = zod.object({
  destination: zod.string(),
  local_cuisine: zod.string(), // 当地特色菜
  must_try_dishes: zod.array(zod.string()),// 必吃美食
  recommended_restaurants: zod.array(zod.string()),
  food_experiences: zod.array(zod.string()),
  dining_etiquette: zod.string(), //用餐礼仪
});


// Historical and cultural information.
export const HistoryRecommendationSchema = zod.object({
  destination: zod.string(),
  historical_significance: zod.string(), // 历史意义
  cultural_highlights: zod.array(zod.string()),
  important_periods: zod.array(zod.string()),// 重要时期
  cultural_experiences: zod.array(zod.string()),
  interesting_facts: zod.array(zod.string()),
});


export const AvailabilityCheckResultSchema = zod.object({
  destination: zod.string(),
  has_availability: zod.boolean(),
  message: zod.string(),
});

// Middleware: 房态查询结果 + priority_override 标记
// 单独一个 schema，不动 AvailabilityCheckResultSchema（human-loop 文件在用）
export const BookingCheckResultSchema = zod.object({
  destination: zod.string(),
  has_availability: zod.boolean(),
  message: zod.string(),
  priority_override: zod.boolean(),
});

export const AlternativeResultSchema = zod.object({
  alternative_destination: zod.string(),
  reason: zod.string(),
});

export const BookingConfirmationSchema = zod.object({
  destination: zod.string(),
  action: zod.string(),
  message: zod.string(),
});

// human-in-the-loop：无房时向用户提问的载荷
export const ConfirmationQuestionSchema = zod.object({
  question: zod.string(),    // 要问用户的那句话
  destination: zod.string(), // 没房的城市，给上下文
});

// human-in-the-loop：用户拒绝看替代方案后的收尾消息
export const CancellationMessageSchema = zod.object({
  status: zod.string(),      // 'cancelled'
  message: zod.string(),
});


// Flight booking confirmation from the booking agent.
export const FlightBookingResultSchema = zod.object({
  destination: zod.string(),
  departure_date: zod.string(),
  return_date: zod.string(),
  booking_reference: zod.string(),
  passenger_name: zod.string(),
  flight_details: zod.string(),
  total_cost: zod.string(),
  status: zod.string(),
})


// Dispute resolution result from the disputes agent.
export const DisputeResultSchema = zod.object({
  dispute_type: zod.string(),
  original_booking: zod.string(),
  refund_amount: zod.string(),
  refund_method: zod.string(),
  processing_time: zod.string(),
  reference_number: zod.string(),
  status: zod.string(),
})

// Trip confirmation result from the trip check agent.
export const TripCheckResultSchema = zod.object({
  trip_reference: zod.string(),
  destination: zod.string(),
  travel_dates: zod.string(),
  confirmation_status: zod.string(),
  special_notes: zod.string(),
  contact_info: zod.string(),
})

// Sequential: front desk agent 的单一景点推荐
export const AttractionRecommendationSchema = zod.object({
  city: zod.string(),
  attraction_name: zod.string(),
  description: zod.string(),
  category: zod.string(),             // "museum", "landmark", "park"...
  recommended_duration: zod.string(), // "2-3 hours", "half day"
  why_recommended: zod.string(),
  best_time_to_visit: zod.string(),
});

// Sequential: concierge agent 的专家审核和打分
export const AttractionReviewSchema = zod.object({
  attraction_name: zod.string(),
  city: zod.string(),
  popularity_score: zod.number().int().min(1).max(10),
  popularity_reasoning: zod.string(),
  visitor_rating: zod.number().min(1.0).max(5.0),
  pros: zod.array(zod.string()),
  cons: zod.array(zod.string()),
  concierge_recommendation: zod.string(),
  alternative_suggestions: zod.array(zod.string()),
});

// 用户意图的schema，human-in-the-loop的核心
export const UserIntentSchema = zod.object({
  decision: zod.enum(["approve", "reject", "clarify"]),
  reason: zod.string(),   // 判定依据，打日志方便查模型抽风
});
export type UserIntent = zod.infer<typeof UserIntentSchema>;

export type AttractionRecommendation = zod.infer<typeof AttractionRecommendationSchema>;
export type AttractionReview = zod.infer<typeof AttractionReviewSchema>;
export type AttractionsRecommendation = zod.infer<typeof AttractionsRecommendationSchema>;
export type DiningRecommendation = zod.infer<typeof DiningRecommendationSchema>;
export type HistoryRecommendation = zod.infer<typeof HistoryRecommendationSchema>;

export type AvailabilityCheckResult = zod.infer<typeof AvailabilityCheckResultSchema>;
export type BookingCheckResult = zod.infer<typeof BookingCheckResultSchema>;
export type AlternativeResult = zod.infer<typeof AlternativeResultSchema>;
export type BookingConfirmation = zod.infer<typeof BookingConfirmationSchema>;
export type ConfirmationQuestion = zod.infer<typeof ConfirmationQuestionSchema>;
export type CancellationMessage = zod.infer<typeof CancellationMessageSchema>;

export type FlightBookingResult = zod.infer<typeof FlightBookingResultSchema>;
export type DisputeResult = zod.infer<typeof DisputeResultSchema>;
export type TripCheckResult = zod.infer<typeof TripCheckResultSchema>;
