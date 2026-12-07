import type { TopicTagRef } from "./candidates";

/**
 * One row of the DSA problems library (`/dsa/problems`): a recommendation
 * from any plan, with its problem and plan context. Mirrors how `/listings`
 * exposes every researched job in one place.
 */
export interface DsaLibraryItem {
  id: string;
  status: string; // PENDING | IN_PRACTICE | DONE | SKIPPED
  kind: string; // new | review
  reason: string;
  priority: number;
  estimatedMinutes: number | null;
  companyTags: string[];
  createdAt: Date;
  problem: {
    id: string;
    title: string;
    titleSlug: string;
    frontendId: string;
    difficulty: string;
    topicTags: TopicTagRef[];
    url: string;
  };
  plan: {
    id: string;
    sessionId: string;
    goal: string;
    targetCompany: string | null;
  } | null;
}

export type DsaLibraryStatusFilter =
  | "All"
  | "PENDING"
  | "IN_PRACTICE"
  | "DONE"
  | "SKIPPED";

export interface DsaLibraryFilters {
  status: DsaLibraryStatusFilter;
  kind: "All" | "new" | "review";
  query: string;
}

export function filterDsaLibraryItems(
  items: DsaLibraryItem[],
  filters: DsaLibraryFilters,
): DsaLibraryItem[] {
  const q = filters.query.trim().toLowerCase();
  return items.filter((item) => {
    if (filters.status !== "All" && item.status !== filters.status)
      return false;
    if (filters.kind !== "All" && item.kind !== filters.kind) return false;
    if (!q) return true;
    const haystack = [
      item.problem.title,
      item.problem.titleSlug,
      item.problem.frontendId,
      ...item.problem.topicTags.map((t) => t.name),
      item.plan?.goal ?? "",
      item.plan?.targetCompany ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function dsaLibraryStatusCounts(items: DsaLibraryItem[]): {
  all: number;
  PENDING: number;
  IN_PRACTICE: number;
  DONE: number;
  SKIPPED: number;
} {
  const counts = {
    all: items.length,
    PENDING: 0,
    IN_PRACTICE: 0,
    DONE: 0,
    SKIPPED: 0,
  };
  for (const item of items) {
    if (item.status === "PENDING") counts.PENDING += 1;
    else if (item.status === "IN_PRACTICE") counts.IN_PRACTICE += 1;
    else if (item.status === "DONE") counts.DONE += 1;
    else if (item.status === "SKIPPED") counts.SKIPPED += 1;
  }
  return counts;
}
