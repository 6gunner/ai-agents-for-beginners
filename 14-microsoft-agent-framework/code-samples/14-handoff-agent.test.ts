/**
 * handoff 编排的验证测试。
 *
 * 运行: npx tsx --test 14-microsoft-agent-framework/code-samples/14-handoff-agent.test.ts
 * 只跑快测: TEST_FAST=1 npx tsx --test ... (跳过所有 LLM 调用)
 *
 * 设计思路：
 *  1. 断言层 —— 纯确定性，秒出结果，不烧 token。查 handoff 接线对不对。
 *  2. 行为层 —— 真跑 LLM。因为路由是模型现场判断的，单次结果不可信，
 *     所以每个用例跑 N 轮，按通过率判定（默认 3 轮需 ≥2 次成功）。
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { MemorySession, handoff } from "@openai/agents";

import {
  runner,
  customerSupportAgent,
  booking_agent,
  disputes_agent,
  trip_check_agent,
} from "./14-handoff-agent.js";
import {
  FlightBookingResultSchema,
  DisputeResultSchema,
  TripCheckResultSchema,
} from "./schema.js";

const FAST = process.env.TEST_FAST === "1";
const TRIALS = Number(process.env.TEST_TRIALS ?? 3);
// 通过率阈值：3 轮里至少 2 次对。允许模型偶发抖动，但不能稳定错。
const PASS_THRESHOLD = Number(process.env.TEST_PASS_THRESHOLD ?? 0.67);

const SPECIALISTS = ["booking_agent", "disputes_agent", "trip_check_agent"];

/** 把 LLM 输出里可能裹着的 markdown 围栏剥掉，再解析 JSON。 */
function parseJsonOutput(text: string): unknown {
  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  return JSON.parse(stripped);
}

/**
 * 跑一轮 handoff，返回路由判定需要的事实。
 * 每轮用独立 session，避免上一轮污染下一轮。
 */
async function runOnce(input: string) {
  const session = new MemorySession({ sessionId: `test-${Math.random().toString(36).slice(2)}` });
  const result = await runner.run(customerSupportAgent, input, { session });

  const itemTypes = result.newItems.map((i) => i.type);
  return {
    result,
    finalAgent: result.lastAgent?.name,
    itemTypes,
    // handoff 是否真的发生了（而不是分诊台自己答了）
    handedOff: itemTypes.includes("handoff_call_item"),
    rawText: typeof result.finalOutput === "string" ? result.finalOutput : JSON.stringify(result.finalOutput),
  };
}

/**
 * 概率性用例的统一执行器：跑 TRIALS 轮，统计通过率。
 * 单次失败不算失败——要看趋势。
 */
async function assertAcrossTrials(
  label: string,
  check: (r: Awaited<ReturnType<typeof runOnce>>) => string | null,
) {
  const failures: string[] = [];
  for (let i = 0; i < TRIALS; i++) {
    const query = QUERIES[label];
    if (!query) throw new Error(`QUERIES 里没有 ${label} 的样例输入`);
    const r = await runOnce(query);
    const reason = check(r);
    if (reason) failures.push(`round ${i + 1}: ${reason} | finalAgent=${r.finalAgent} | items=${r.itemTypes.join(",")}`);
  }
  const passed = TRIALS - failures.length;
  const rate = passed / TRIALS;
  if (rate < PASS_THRESHOLD) {
    assert.fail(
      `${label}: 通过率 ${passed}/${TRIALS} (${(rate * 100).toFixed(0)}%) 低于阈值 ${(PASS_THRESHOLD * 100).toFixed(0)}%\n` +
        failures.map((f) => `  ✗ ${f}`).join("\n"),
    );
  }
  console.log(`    ✓ ${label}: ${passed}/${TRIALS} 通过`);
}

// 每个路由意图的典型用户输入
const QUERIES: Record<string, string> = {
  booking: "I want to book a flight to Paris for next month",
  refund: "I need a refund for my cancelled flight",
  tripcheck: "Can you confirm my travel plans are all set?",
};

/* ============================================================
 * 第 1 层：断言层（无 LLM，秒出）
 * ============================================================ */
describe("handoff 接线检查（无 LLM）", () => {
  test("分诊台注册了 3 个 handoff", () => {
    assert.equal(customerSupportAgent.handoffs.length, 3);
  });

  test("handoff 的目标就是三个专家", () => {
    const targets = customerSupportAgent.handoffs.map((h) =>
      "agentName" in h ? h.agentName : (h as any).name,
    );
    assert.deepEqual([...targets].sort(), [...SPECIALISTS].sort());
  });

  test("每个 handoff 都生成了工具，且工具名指向正确专家", () => {
    for (const h of customerSupportAgent.handoffs) {
      const toolName = (h as any).toolName as string;
      const agentName = (h as any).agentName as string;
      assert.ok(toolName, "handoff 应有 toolName");
      // 工具名里必须能对上专家名 —— 这是路由能生效的前提
      assert.ok(
        toolName.includes(agentName),
        `工具名 ${toolName} 应包含专家名 ${agentName}`,
      );
    }
  });

  test("专家之间没有互相 handoff（单层路由）", () => {
    for (const agent of [booking_agent, disputes_agent, trip_check_agent]) {
      assert.equal(agent.handoffs.length, 0, `${agent.name} 不应有 handoff`);
    }
  });

  test("三个专家的输出 schema 能校验合法样本", () => {
    const booking = {
      destination: "Paris", departure_date: "2026-01-10", return_date: "2026-01-17",
      booking_reference: "AB123", passenger_name: "John", flight_details: "AF123 direct",
      total_cost: "800 USD", status: "confirmed",
    };
    const dispute = {
      dispute_type: "refund", original_booking: "AB123", refund_amount: "800 USD",
      refund_method: "credit card", processing_time: "3 days", reference_number: "RF456", status: "approved",
    };
    const trip = {
      trip_reference: "TR789", destination: "London", travel_dates: "next week",
      confirmation_status: "confirmed", special_notes: "none", contact_info: "test@example.com",
    };
    assert.doesNotThrow(() => FlightBookingResultSchema.parse(booking));
    assert.doesNotThrow(() => DisputeResultSchema.parse(dispute));
    assert.doesNotThrow(() => TripCheckResultSchema.parse(trip));
  });

  test("schema 会拒绝缺字段的样本（校验确实在起作用）", () => {
    assert.throws(() => FlightBookingResultSchema.parse({ destination: "Paris" }));
    assert.throws(() => DisputeResultSchema.parse({ dispute_type: "refund" }));
    assert.throws(() => TripCheckResultSchema.parse({}));
  });
});

/* ============================================================
 * 第 2 层：行为层（真跑 LLM，按通过率判定）
 * ============================================================ */
describe("handoff 路由行为（LLM）", { skip: FAST }, () => {
  test("订票请求应移交给 booking_agent", async () => {
    await assertAcrossTrials("booking", (r) => {
      if (r.finalAgent !== "booking_agent") return `期望 booking_agent`;
      if (!r.handedOff) return "没发生 handoff，分诊台自己答了";
      return null;
    });
  });

  test("退款请求应移交给 disputes_agent", async () => {
    await assertAcrossTrials("refund", (r) => {
      if (r.finalAgent !== "disputes_agent") return `期望 disputes_agent`;
      if (!r.handedOff) return "没发生 handoff";
      return null;
    });
  });

  test("行程确认请求应移交给 trip_check_agent", async () => {
    await assertAcrossTrials("tripcheck", (r) => {
      if (r.finalAgent !== "trip_check_agent") return `期望 trip_check_agent`;
      if (!r.handedOff) return "没发生 handoff";
      return null;
    });
  });
});

describe("专家输出结构（LLM）", { skip: FAST }, () => {
  test("booking_agent 的输出能被 FlightBookingResultSchema 解析", async () => {
    await assertAcrossTrials("booking", (r) => {
      if (r.finalAgent !== "booking_agent") return "路由错了，跳过输出校验";
      try {
        FlightBookingResultSchema.parse(parseJsonOutput(r.rawText));
        return null;
      } catch (e) {
        return `JSON/schema 解析失败: ${String(e).slice(0, 120)} | raw=${r.rawText.slice(0, 150)}`;
      }
    });
  });

  test("disputes_agent 的输出能被 DisputeResultSchema 解析", async () => {
    await assertAcrossTrials("refund", (r) => {
      if (r.finalAgent !== "disputes_agent") return "路由错了，跳过输出校验";
      try {
        DisputeResultSchema.parse(parseJsonOutput(r.rawText));
        return null;
      } catch (e) {
        return `解析失败: ${String(e).slice(0, 120)} | raw=${r.rawText.slice(0, 150)}`;
      }
    });
  });

  test("trip_check_agent 的输出能被 TripCheckResultSchema 解析", async () => {
    await assertAcrossTrials("tripcheck", (r) => {
      if (r.finalAgent !== "trip_check_agent") return "路由错了，跳过输出校验";
      try {
        TripCheckResultSchema.parse(parseJsonOutput(r.rawText));
        return null;
      } catch (e) {
        return `解析失败: ${String(e).slice(0, 120)} | raw=${r.rawText.slice(0, 150)}`;
      }
    });
  });
});

/* ============================================================
 * 第 3 层：会话记忆（跨轮）
 * ============================================================ */
describe("会话记忆（LLM）", { skip: FAST }, () => {
  test("第二轮能看到第一轮的上下文", async () => {
    const session = new MemorySession({ sessionId: `test-memory-${Date.now()}` });

    const r1 = await runner.run(customerSupportAgent, "I want to book a flight to Paris", { session });
    const itemsAfterTurn1 = (await session.getItems()).length;

    // 第二轮只提 "the destination"，不重复说 Paris —— 模型必须靠记忆才知道指什么
    const r2 = await runner.run(customerSupportAgent, "Actually change the destination to Tokyo", { session });
    const itemsAfterTurn2 = (await session.getItems()).length;

    assert.ok(itemsAfterTurn1 > 0, "第一轮后 session 应有内容");
    assert.ok(itemsAfterTurn2 > itemsAfterTurn1, `session 应累积: ${itemsAfterTurn1} -> ${itemsAfterTurn2}`);

    const text = typeof r2.finalOutput === "string" ? r2.finalOutput : JSON.stringify(r2.finalOutput);
    assert.ok(
      /tokyo/i.test(text),
      `第二轮输出应体现 Tokyo（说明它记得上下文）。实际输出: ${text.slice(0, 200)}`,
    );
    console.log(`    ✓ session 条目 ${itemsAfterTurn1} -> ${itemsAfterTurn2}`);
  });
});

/* ============================================================
 * 第 4 层：边界情况
 * ============================================================ */
describe("边界情况（LLM）", { skip: FAST }, () => {
  test("模糊输入不应崩溃，且必须有明确的最终 agent", async () => {
    const r = await runOnce("hello there");
    assert.ok(r.finalAgent, "必须有 finalAgent");
    // 问候语本就不该硬塞给专家 —— 分诊台自己接待是正确行为。
    // 这里断言的是"不崩 + 有明确归属"，而不是"必须移交"。
    const valid = [...SPECIALISTS, "customer-support-agent"];
    assert.ok(
      valid.includes(r.finalAgent),
      `finalAgent 应在 ${valid.join("/")} 之中，实际: ${r.finalAgent}`,
    );
    console.log(`    ✓ 问候语由 ${r.finalAgent} 处理 (handedOff=${r.handedOff})`);
  });

  test("一次 run 内 handoff 后历史连续（专家能看到分诊阶段对话）", async () => {
    const r = await runOnce("I want to book a flight to Paris on December 15th returning December 22nd for John Smith");
    if (!r.handedOff) {
      console.log("    - 本轮未发生 handoff，跳过");
      return;
    }
    // 专家若能看到历史，输出里就应带上用户在分诊阶段说的具体信息
    const text = r.rawText;
    const carried = /paris|john|december/i.test(text);
    assert.ok(carried, `专家输出应携带分诊阶段的细节(Paris/John/December)，实际: ${text.slice(0, 250)}`);
  });
});
