import { db } from "@/lib/db";
import {
  type CandidateProblem,
  type DsaLevel,
  estimateLevel,
  filterCandidates,
  type RecommendedCount,
  recommendedCount,
  slugifyTopic,
  type TopicTagRef,
} from "./candidates";
import { companyProfileFor, companySlugFor } from "./company-data";

/**
 * Builds the sanitized context the DSA research agent sees: profile summary,
 * due reviews, and a candidate pool drawn only from problems we already
 * know about. Cookies never enter this path.
 */

export interface DsaResearchContext {
  level: DsaLevel;
  solvedCounts: { Easy: number; Medium: number; Hard: number; total: number };
  countRange: RecommendedCount;
  profileSummary: string;
  candidatePool: string;
  candidateCount: number;
  dueReviews: string;
  dueReviewCount: number;
  focusTagSlugs: string[];
}

export function formatCandidateLine(p: CandidateProblem): string {
  const tags = p.topicTags.map((t) => t.name).join(", ");
  return `${p.titleSlug} | #${p.frontendId} ${p.title} | ${p.difficulty} | ${tags}${p.isPaidOnly ? " | premium" : ""}`;
}

export interface DueReviewLine {
  titleSlug: string;
  frontendId: string;
  title: string;
  difficulty: string;
  dueAt: Date;
  topicTags: TopicTagRef[];
}

export function formatDueReviewLine(r: DueReviewLine): string {
  const tags = r.topicTags.map((t) => t.name).join(", ");
  return `${r.titleSlug} | #${r.frontendId} ${r.title} | ${r.difficulty} | due ${r.dueAt.toISOString().slice(0, 10)} | ${tags}`;
}

export interface RequestContextOptions {
  goal: string;
  targetCompany?: string | null;
  weeks: number;
  hoursPerWeek: number;
  focusTags: string[];
  difficultyPreference?: string[];
}

export async function buildDsaResearchContext(
  userId: string,
  opts: RequestContextOptions,
): Promise<DsaResearchContext> {
  const focusTagSlugs = opts.focusTags.map(slugifyTopic);

  const [account, solvedRows, catalog, dueReviews, companyRows] =
    await Promise.all([
      db.leetCodeAccount.findUnique({
        where: { userId },
        select: {
          username: true,
          isPremium: true,
          tagStatsJson: true,
          profileJson: true,
        },
      }),
      db.dsaUserProblem.findMany({
        where: { userId, status: "SOLVED" },
        select: { problem: { select: { titleSlug: true, difficulty: true } } },
      }),
      db.dsaProblem.findMany({
        select: {
          titleSlug: true,
          frontendId: true,
          title: true,
          difficulty: true,
          topicTags: true,
          isPaidOnly: true,
          acRate: true,
        },
      }),
      db.dsaReview.findMany({
        where: { userId, dueAt: { lte: new Date() } },
        orderBy: { dueAt: "asc" },
        take: 30,
        include: {
          problem: {
            select: {
              titleSlug: true,
              frontendId: true,
              title: true,
              difficulty: true,
              topicTags: true,
            },
          },
        },
      }),
      opts.targetCompany
        ? db.dsaCompanyProblem.findMany({
            where: { companySlug: companySlugFor(opts.targetCompany) },
            select: { problem: { select: { titleSlug: true } } },
          })
        : Promise.resolve([]),
    ]);

  const solvedSlugs = new Set(solvedRows.map((r) => r.problem.titleSlug));
  const solvedCounts = {
    Easy: 0,
    Medium: 0,
    Hard: 0,
    total: solvedRows.length,
  };
  for (const r of solvedRows) {
    const d = r.problem.difficulty as "Easy" | "Medium" | "Hard";
    if (d === "Easy" || d === "Medium" || d === "Hard") solvedCounts[d] += 1;
  }

  const level = estimateLevel(solvedCounts);
  const countRange = recommendedCount({
    weeks: opts.weeks,
    hoursPerWeek: opts.hoursPerWeek,
    level,
  });

  const companyProfile = companyProfileFor(opts.targetCompany ?? undefined);
  const effectiveFocus = [
    ...new Set([...focusTagSlugs, ...(companyProfile?.focusTags ?? [])]),
  ];

  const companySlugs = new Set<string>([
    ...companyRows.map((r) => r.problem.titleSlug),
    ...(companyProfile?.problemSlugs ?? []),
  ]);

  const catalogCandidates: CandidateProblem[] = catalog.map((p) => ({
    titleSlug: p.titleSlug,
    frontendId: p.frontendId,
    title: p.title,
    difficulty: p.difficulty,
    topicTags: Array.isArray(p.topicTags)
      ? (p.topicTags as unknown as TopicTagRef[]).filter(
          (t) => t && typeof t.name === "string" && typeof t.slug === "string",
        )
      : [],
    isPaidOnly: p.isPaidOnly,
    acRate: p.acRate,
  }));

  const difficulties =
    opts.difficultyPreference && opts.difficultyPreference.length > 0
      ? opts.difficultyPreference
      : level === "beginner"
        ? ["Easy", "Medium"]
        : level === "advanced"
          ? ["Hard", "Medium"]
          : ["Medium", "Easy", "Hard"];

  const candidates = filterCandidates(catalogCandidates, solvedSlugs, {
    focusTagSlugs: effectiveFocus,
    difficulties,
    includePaidOnly: Boolean(account?.isPremium),
    companySlugs,
    limit: 200,
  });

  const tagStats = account?.tagStatsJson as {
    advanced?: Array<{ tagName: string; problemsSolved: number }>;
    intermediate?: Array<{ tagName: string; problemsSolved: number }>;
    fundamental?: Array<{ tagName: string; problemsSolved: number }>;
  } | null;

  const weakTags = [
    ...(tagStats?.intermediate ?? []),
    ...(tagStats?.advanced ?? []),
  ]
    .slice()
    .sort((a, b) => a.problemsSolved - b.problemsSolved)
    .slice(0, 6)
    .map((t) => `${t.tagName} (${t.problemsSolved} solved)`)
    .join(", ");

  const profileLines = [
    `LeetCode username: ${account?.username ?? "(not connected)"}`,
    `Account type: ${account?.isPremium ? "Premium" : "Free"}${account ? "" : " (no LeetCode connection; treat solved history as unknown)"}`,
    `Solved so far: ${solvedCounts.total} total (Easy ${solvedCounts.Easy}, Medium ${solvedCounts.Medium}, Hard ${solvedCounts.Hard})`,
    `Estimated level: ${level}`,
    weakTags ? `Weakest areas by solved count: ${weakTags}` : "",
    opts.targetCompany
      ? `Target company: ${opts.targetCompany}${companyProfile ? ` (focus areas: ${companyProfile.focusTags.join(", ")})` : ""}`
      : "",
  ].filter(Boolean);

  return {
    level,
    solvedCounts,
    countRange,
    profileSummary: profileLines.join("\n"),
    candidatePool: candidates.map(formatCandidateLine).join("\n"),
    candidateCount: candidates.length,
    dueReviews: dueReviews
      .map((r) =>
        formatDueReviewLine({
          titleSlug: r.problem.titleSlug,
          frontendId: r.problem.frontendId,
          title: r.problem.title,
          difficulty: r.problem.difficulty,
          dueAt: r.dueAt,
          topicTags: Array.isArray(r.problem.topicTags)
            ? (r.problem.topicTags as unknown as TopicTagRef[])
            : [],
        }),
      )
      .join("\n"),
    dueReviewCount: dueReviews.length,
    focusTagSlugs: effectiveFocus,
  };
}
