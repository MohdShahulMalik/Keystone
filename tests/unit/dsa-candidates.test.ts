// Intent: candidate selection is deterministic server code, not prompt
// vibes. Solved and paid-only problems stay out, company matches rank
// first, focus-tag overlap next, and the count range must fit the time
// budget for the user's level.
import { describe, expect, test } from "bun:test";
import {
  type CandidateProblem,
  estimateLevel,
  filterCandidates,
  recommendedCount,
  slugifyTopic,
} from "@/lib/leetcode/candidates";

function problem(
  slug: string,
  difficulty: string,
  tags: string[],
  extra: Partial<CandidateProblem> = {},
): CandidateProblem {
  return {
    titleSlug: slug,
    frontendId: slug.length.toString(),
    title: slug,
    difficulty,
    topicTags: tags.map((t) => ({ name: t, slug: t })),
    isPaidOnly: false,
    acRate: 0.5,
    ...extra,
  };
}

describe("slugifyTopic", () => {
  test("normalises display names to slugs", () => {
    expect(slugifyTopic("Dynamic Programming")).toBe("dynamic-programming");
    expect(slugifyTopic("Binary Search")).toBe("binary-search");
    expect(slugifyTopic("  Arrays  ")).toBe("array");
  });

  test("expands common aliases", () => {
    expect(slugifyTopic("DP")).toBe("dynamic-programming");
    expect(slugifyTopic("BFS")).toBe("breadth-first-search");
    expect(slugifyTopic("graphs")).toBe("graph");
  });
});

describe("estimateLevel", () => {
  test("brand new users are beginners", () => {
    expect(estimateLevel({ Easy: 3, Medium: 0, Hard: 0 })).toBe("beginner");
  });

  test("steady medium solvers are intermediate", () => {
    expect(estimateLevel({ Easy: 60, Medium: 120, Hard: 10 })).toBe(
      "intermediate",
    );
  });

  test("heavy hard solvers are advanced", () => {
    expect(estimateLevel({ Easy: 100, Medium: 200, Hard: 80 })).toBe(
      "advanced",
    );
  });
});

describe("recommendedCount", () => {
  test("8h/week for 4 weeks at intermediate level fits roughly 48 problems", () => {
    const r = recommendedCount({
      weeks: 4,
      hoursPerWeek: 8,
      level: "intermediate",
    });
    // budget = 4*8*60*0.8 = 1536 min, avg 32 -> 48
    expect(r.target).toBe(48);
    expect(r.min).toBeGreaterThan(0);
    expect(r.min).toBeLessThanOrEqual(r.target);
    expect(r.max).toBeGreaterThanOrEqual(r.target);
  });

  test("beginners get fewer problems for the same hours", () => {
    const beginner = recommendedCount({
      weeks: 4,
      hoursPerWeek: 8,
      level: "beginner",
    });
    const advanced = recommendedCount({
      weeks: 4,
      hoursPerWeek: 8,
      level: "advanced",
    });
    expect(beginner.target).toBeLessThan(advanced.target);
  });

  test("count is clamped to sane bounds", () => {
    const tiny = recommendedCount({
      weeks: 1,
      hoursPerWeek: 1,
      level: "beginner",
    });
    expect(tiny.target).toBeGreaterThanOrEqual(5);
    const huge = recommendedCount({
      weeks: 52,
      hoursPerWeek: 60,
      level: "advanced",
    });
    expect(huge.target).toBeLessThanOrEqual(60);
    expect(huge.max).toBeLessThanOrEqual(80);
  });
});

describe("filterCandidates", () => {
  const catalog = [
    problem("a-easy-array", "Easy", ["array"]),
    problem("b-medium-dp", "Medium", ["dynamic-programming", "array"]),
    problem("c-hard-graph", "Hard", ["graph"]),
    problem("d-paid-medium", "Medium", ["dynamic-programming"], {
      isPaidOnly: true,
    }),
    problem("e-solved-medium", "Medium", ["dynamic-programming"]),
  ];

  test("excludes solved and paid-only problems", () => {
    const out = filterCandidates(catalog, new Set(["e-solved-medium"]), {});
    const slugs = out.map((p) => p.titleSlug);
    expect(slugs).not.toContain("e-solved-medium");
    expect(slugs).not.toContain("d-paid-medium");
  });

  test("premium users keep paid-only problems", () => {
    const out = filterCandidates(catalog, new Set(), { includePaidOnly: true });
    expect(out.map((p) => p.titleSlug)).toContain("d-paid-medium");
  });

  test("company matches rank first", () => {
    const out = filterCandidates(catalog, new Set(), {
      companySlugs: new Set(["c-hard-graph"]),
      focusTagSlugs: ["dynamic-programming"],
    });
    expect(out[0]?.titleSlug).toBe("c-hard-graph");
  });

  test("focus-tag overlap beats difficulty fit", () => {
    const out = filterCandidates(catalog, new Set(["e-solved-medium"]), {
      focusTagSlugs: ["dynamic-programming"],
      difficulties: ["Easy"],
    });
    const slugs = out.map((p) => p.titleSlug);
    expect(slugs.indexOf("b-medium-dp")).toBeLessThan(
      slugs.indexOf("a-easy-array"),
    );
  });

  test("respects the limit", () => {
    const out = filterCandidates(catalog, new Set(), { limit: 2 });
    expect(out.length).toBe(2);
  });
});
