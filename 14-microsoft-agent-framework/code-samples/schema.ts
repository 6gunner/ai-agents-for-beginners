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


// workflow的例子
export const BookingCheckResultSchema = zod.object({
  destination: zod.string(),
  has_availability: zod.boolean(),
  message: zod.string(),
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

export type AttractionsRecommendation = zod.infer<typeof AttractionsRecommendationSchema>;
export type DiningRecommendation = zod.infer<typeof DiningRecommendationSchema>;
export type HistoryRecommendation = zod.infer<typeof HistoryRecommendationSchema>;

export type BookingCheckResult = zod.infer<typeof BookingCheckResultSchema>;
export type AlternativeResult = zod.infer<typeof AlternativeResultSchema>;
export type BookingConfirmation = zod.infer<typeof BookingConfirmationSchema>;

export type FlightBookingResult = zod.infer<typeof FlightBookingResultSchema>;
export type DisputeResult = zod.infer<typeof DisputeResultSchema>;
export type TripCheckResult = zod.infer<typeof TripCheckResultSchema>;
