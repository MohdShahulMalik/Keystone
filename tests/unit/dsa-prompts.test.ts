// Intent: the DSA prompt must carry the goal, the count range the agent
// has to justify its pick against, the candidate pool, and the contract
// that problems come only from the supplied lists.
import { describe, expect, test } from "bun:test";
import {
  formatCandidateLine,
  formatDueReviewLine,
} from "@/lib/leetcode/context";
import {
  buildDsaResearchPrompt,
  buildDsaSessionTitle,
  DSA_SYSTEM_PROMPT,
} from "@/lib/opencode/prompts";

describe("DSA prompt building", () => {
  const prompt = buildDsaResearchPrompt({
    goal: "Get good at DP",
    targetCompany: "Amazon",
    weeks: 4,
    hoursPerWeek: 8,
    difficultyPreference: ["Medium", "Easy"],
    focusTags: ["Dynamic Programming"],
    notes: "Interview in 5 weeks",
    profileSummary:
      "Solved so far: 120 total (Easy 60, Medium 55, Hard 5)\nEstimated level: intermediate",
    candidatePool:
      "climbing-stairs | #70 Climbing Stairs | Easy | Dynamic Programming",
    candidateCount: 1,
    dueReviews:
      "coin-change | #322 Coin Change | Medium | due 2026-12-01 | Dynamic Programming",
    dueReviewCount: 1,
    countRange: { min: 34, max: 62, target: 48 },
  });

  test("includes goal, company, timeframe, and count range", () => {
    expect(prompt).toContain("Goal: Get good at DP");
    expect(prompt).toContain("Target company: Amazon");
    expect(prompt).toContain("pick between 34 and 62 problems (target 48)");
  });

  test("includes profile, due reviews, and candidate pool", () => {
    expect(prompt).toContain("Estimated level: intermediate");
    expect(prompt).toContain("coin-change");
    expect(prompt).toContain("CANDIDATE POOL (1 unsolved problems");
    expect(prompt).toContain("climbing-stairs");
  });

  test("system prompt demands both rationales and pool-only picks", () => {
    expect(DSA_SYSTEM_PROMPT).toContain("countRationale");
    expect(DSA_SYSTEM_PROMPT).toContain("planRationale");
    expect(DSA_SYSTEM_PROMPT).toContain("ONLY from the CANDIDATE POOL");
    expect(DSA_SYSTEM_PROMPT).toContain("Never invent a problem");
    expect(DSA_SYSTEM_PROMPT).toContain("30% of the plan");
  });
});

describe("candidate line formatting", () => {
  test("formats slug, number, title, difficulty, tags", () => {
    const line = formatCandidateLine({
      titleSlug: "two-sum",
      frontendId: "1",
      title: "Two Sum",
      difficulty: "Easy",
      topicTags: [{ name: "Array", slug: "array" }],
      isPaidOnly: false,
      acRate: 0.5,
    });
    expect(line).toBe("two-sum | #1 Two Sum | Easy | Array");
  });

  test("formats due reviews with their due date", () => {
    const line = formatDueReviewLine({
      titleSlug: "coin-change",
      frontendId: "322",
      title: "Coin Change",
      difficulty: "Medium",
      dueAt: new Date("2026-12-01T00:00:00Z"),
      topicTags: [{ name: "Dynamic Programming", slug: "dynamic-programming" }],
    });
    expect(line).toContain("due 2026-12-01");
  });
});

describe("buildDsaSessionTitle", () => {
  test("goal plus company", () => {
    expect(
      buildDsaSessionTitle({ goal: "Get good at DP", targetCompany: "Amazon" }),
    ).toBe("Get good at DP · Amazon");
  });

  test("falls back to focus tags, then generic", () => {
    expect(buildDsaSessionTitle({ goal: "", focusTags: ["Graphs"] })).toBe(
      "Graphs",
    );
    expect(buildDsaSessionTitle({})).toBe("DSA research session");
  });
});
