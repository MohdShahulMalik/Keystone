// Intent: the /dsa/problems library filters by status, kind, and free
// text across title, tags, company, and plan goal, and counts per status
// must match what the chips display.
import { describe, expect, test } from "bun:test";
import {
  type DsaLibraryItem,
  dsaLibraryStatusCounts,
  filterDsaLibraryItems,
} from "@/lib/leetcode/library-filter";

function item(
  slug: string,
  status: string,
  kind: string,
  tags: string[],
  goal = "Get good at DP",
): DsaLibraryItem {
  return {
    id: slug,
    status,
    kind,
    reason: "reason",
    priority: 1,
    estimatedMinutes: null,
    companyTags: [],
    createdAt: new Date(),
    problem: {
      id: slug,
      title: slug.replace(/-/g, " "),
      titleSlug: slug,
      frontendId: "1",
      difficulty: "Medium",
      topicTags: tags.map((t) => ({ name: t, slug: t.toLowerCase() })),
      url: `https://leetcode.com/problems/${slug}/`,
    },
    plan: { id: "plan-1", sessionId: "sess-1", goal, targetCompany: "Amazon" },
  };
}

const items = [
  item("coin-change", "PENDING", "new", ["Dynamic Programming"]),
  item("two-sum", "IN_PRACTICE", "new", ["Array", "Hash Table"]),
  item("lru-cache", "DONE", "review", ["Design"], "Amazon SDE prep"),
  item("old-problem", "SKIPPED", "new", ["Graph"]),
];

describe("filterDsaLibraryItems", () => {
  test("status filter keeps only that bucket", () => {
    const out = filterDsaLibraryItems(items, {
      status: "PENDING",
      kind: "All",
      query: "",
    });
    expect(out.map((i) => i.problem.titleSlug)).toEqual(["coin-change"]);
  });

  test("kind filter isolates reviews", () => {
    const out = filterDsaLibraryItems(items, {
      status: "All",
      kind: "review",
      query: "",
    });
    expect(out.map((i) => i.problem.titleSlug)).toEqual(["lru-cache"]);
  });

  test("search matches title, tag, company, and goal case-insensitively", () => {
    const byTag = filterDsaLibraryItems(items, {
      status: "All",
      kind: "All",
      query: "dynamic programming",
    });
    expect(byTag.map((i) => i.problem.titleSlug)).toEqual(["coin-change"]);

    const byGoal = filterDsaLibraryItems(items, {
      status: "All",
      kind: "All",
      query: "AMAZON SDE",
    });
    expect(byGoal.map((i) => i.problem.titleSlug)).toEqual(["lru-cache"]);
  });

  test("combined filters intersect", () => {
    const out = filterDsaLibraryItems(items, {
      status: "All",
      kind: "new",
      query: "array",
    });
    expect(out.map((i) => i.problem.titleSlug)).toEqual(["two-sum"]);
  });
});

describe("dsaLibraryStatusCounts", () => {
  test("counts every bucket plus total", () => {
    expect(dsaLibraryStatusCounts(items)).toEqual({
      all: 4,
      PENDING: 1,
      IN_PRACTICE: 1,
      DONE: 1,
      SKIPPED: 1,
    });
  });

  test("empty library counts are zero", () => {
    expect(dsaLibraryStatusCounts([]).all).toBe(0);
  });
});
