/**
 * Pure candidate selection for DSA research.
 *
 * The research agent may only pick problems from the candidate pool the
 * server hands it, so filtering happens here in deterministic code rather
 * than inside the prompt. Everything in this module is DB-free so it can be
 * unit tested directly.
 */

export type DsaLevel = "beginner" | "intermediate" | "advanced";

export interface TopicTagRef {
  name: string;
  slug: string;
}

export interface CandidateProblem {
  titleSlug: string;
  frontendId: string;
  title: string;
  difficulty: string;
  topicTags: TopicTagRef[];
  isPaidOnly: boolean;
  acRate: number | null;
}

const TAG_ALIASES: Record<string, string> = {
  dp: "dynamic-programming",
  bfs: "breadth-first-search",
  dfs: "depth-first-search",
  graphs: "graph",
  trees: "tree",
  arrays: "array",
  strings: "string",
  "linked lists": "linked-list",
  "sliding window": "sliding-window",
  "two pointers": "two-pointers",
  heaps: "heap",
  "priority queue": "heap",
  "binary search": "binary-search",
  recursion: "recursion",
  backtracking: "backtracking",
  "union find": "union-find",
  insertions: "insertion-sort",
};

export function slugifyTopic(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (TAG_ALIASES[trimmed]) return TAG_ALIASES[trimmed];
  return trimmed
    .replace(/[()]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface DifficultyCounts {
  Easy: number;
  Medium: number;
  Hard: number;
}

export function estimateLevel(counts: DifficultyCounts): DsaLevel {
  const total = counts.Easy + counts.Medium + counts.Hard;
  const weighted = counts.Easy + counts.Medium * 2 + counts.Hard * 3;
  if (total < 40 || counts.Medium + counts.Hard < 8) return "beginner";
  if (total < 250 && weighted < 700) return "intermediate";
  if (counts.Hard >= 25 || total >= 400) return "advanced";
  return "intermediate";
}

export interface RecommendedCount {
  target: number;
  min: number;
  max: number;
  avgMinutesPerProblem: number;
  budgetMinutes: number;
}

const AVG_MINUTES: Record<DsaLevel, number> = {
  beginner: 45,
  intermediate: 32,
  advanced: 25,
};

/**
 * How many problems fit in the user's time budget. 80% of the nominal
 * budget is spent on new problems; the rest is assumed to go to reviews
 * and rereading editorials. The agent picks inside [min, max] and has to
 * explain its pick.
 */
export function recommendedCount(opts: {
  weeks: number;
  hoursPerWeek: number;
  level: DsaLevel;
}): RecommendedCount {
  const weeks = Math.max(1, Math.min(52, Math.round(opts.weeks) || 4));
  const hoursPerWeek = Math.max(
    1,
    Math.min(60, Math.round(opts.hoursPerWeek) || 8),
  );
  const avgMinutesPerProblem = AVG_MINUTES[opts.level];
  const budgetMinutes = Math.round(weeks * hoursPerWeek * 60 * 0.8);
  const raw = budgetMinutes / avgMinutesPerProblem;
  const target = Math.max(5, Math.min(60, Math.round(raw)));
  return {
    target,
    min: Math.max(3, Math.ceil(target * 0.7)),
    max: Math.min(80, Math.ceil(target * 1.3)),
    avgMinutesPerProblem,
    budgetMinutes,
  };
}

export interface CandidateOptions {
  focusTagSlugs?: string[];
  /** Preferred difficulties, most preferred first. */
  difficulties?: string[];
  includePaidOnly?: boolean;
  /** Slugs from the company problem mapping, if a company was targeted. */
  companySlugs?: Set<string>;
  limit?: number;
}

function tagSlugs(problem: CandidateProblem): string[] {
  return problem.topicTags.map((t) => t.slug);
}

/**
 * Rank unsolved catalog problems for this user. Company matches rank first,
 * then focus-tag overlap, then difficulty fit, then acceptance rate.
 */
export function filterCandidates(
  problems: CandidateProblem[],
  solvedSlugs: Set<string>,
  opts: CandidateOptions = {},
): CandidateProblem[] {
  const focus = new Set((opts.focusTagSlugs ?? []).filter(Boolean));
  const preferred = opts.difficulties ?? [];
  const companySlugs = opts.companySlugs ?? new Set<string>();
  const limit = opts.limit ?? 200;

  const scored = problems
    .filter((p) => !solvedSlugs.has(p.titleSlug))
    .filter((p) => opts.includePaidOnly || !p.isPaidOnly)
    .map((p) => {
      const overlap = tagSlugs(p).filter((s) => focus.has(s)).length;
      const difficultyIdx = preferred.indexOf(p.difficulty);
      const score =
        (companySlugs.has(p.titleSlug) ? 1000 : 0) +
        overlap * 100 +
        (difficultyIdx >= 0 ? (preferred.length - difficultyIdx) * 10 : 0) +
        Math.round((p.acRate ?? 0) * 10);
      return { problem: p, score, overlap };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const fa = Number.parseInt(a.problem.frontendId, 10) || 0;
      const fb = Number.parseInt(b.problem.frontendId, 10) || 0;
      return fa - fb;
    });

  return scored.slice(0, limit).map((s) => s.problem);
}
