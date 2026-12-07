// Intent: streamed DSA lines are validated before they reach the UI or DB.
// A problem line must carry a real slug and an http(s) URL, default its
// kind to "new", and a plan line must carry both rationales.
import { describe, expect, test } from "bun:test";
import {
  StreamedDsaPlanSchema,
  StreamedDsaProblemSchema,
} from "@/lib/research/dsa-schema";

describe("StreamedDsaProblemSchema", () => {
  test("accepts a full problem line", () => {
    const parsed = StreamedDsaProblemSchema.safeParse({
      title: "Two Sum",
      titleSlug: "two-sum",
      frontendId: "1",
      difficulty: "Easy",
      topicTags: ["Array", "Hash Table"],
      url: "https://leetcode.com/problems/two-sum/",
      kind: "review",
      reason: "Due for review; last seen 40 days ago.",
      priority: 2,
      estimatedMinutes: 20,
    });
    expect(parsed.success).toBe(true);
  });

  test("defaults kind to new and priority to 1", () => {
    const parsed = StreamedDsaProblemSchema.safeParse({
      title: "Two Sum",
      titleSlug: "two-sum",
      reason: "Foundation hash-map pattern.",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.kind).toBe("new");
      expect(parsed.data.priority).toBe(1);
      expect(parsed.data.topicTags).toEqual([]);
    }
  });

  test("rejects non-slug titleSlug values", () => {
    const parsed = StreamedDsaProblemSchema.safeParse({
      title: "Two Sum",
      titleSlug: "https://leetcode.com/problems/two-sum/",
      reason: "x",
    });
    expect(parsed.success).toBe(false);
  });

  test("rejects javascript: URLs", () => {
    const parsed = StreamedDsaProblemSchema.safeParse({
      title: "Two Sum",
      titleSlug: "two-sum",
      url: "javascript:alert(1)",
      reason: "x",
    });
    expect(parsed.success).toBe(false);
  });

  test("rejects missing reason", () => {
    const parsed = StreamedDsaProblemSchema.safeParse({
      title: "Two Sum",
      titleSlug: "two-sum",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("StreamedDsaPlanSchema", () => {
  test("accepts a full plan line", () => {
    const parsed = StreamedDsaPlanSchema.safeParse({
      goal: "Get good at DP",
      targetCompany: "Amazon",
      totalProblems: 24,
      weeks: 4,
      hoursPerWeek: 8,
      difficultyMix: { Easy: 4, Medium: 16, Hard: 4 },
      focusTags: ["Dynamic Programming"],
      countRationale:
        "32 hours at ~32 min per medium fits about 48 slots; 24 leaves review slack.",
      planRationale:
        "Start with 1-D DP basics, then climb to 2-D and interval DP.",
    });
    expect(parsed.success).toBe(true);
  });

  test("requires both rationales", () => {
    const parsed = StreamedDsaPlanSchema.safeParse({
      goal: "Get good at DP",
      totalProblems: 10,
    });
    expect(parsed.success).toBe(false);
  });

  test("rejects absurd counts", () => {
    const parsed = StreamedDsaPlanSchema.safeParse({
      goal: "Everything",
      totalProblems: 900,
      countRationale: "x",
      planRationale: "y",
    });
    expect(parsed.success).toBe(false);
  });
});
