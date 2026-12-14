import { unstable_cache } from "next/cache";
import { db } from "@/lib/db";
import type { TopicTagRef } from "./candidates";
import type { DsaLibraryItem } from "./library-filter";

/**
 * Read-side queries for the /dsa dashboard. All scoped to the owning user;
 * secrets on LeetCodeAccount are never selected here.
 */

export interface LeetCodeAccountSummary {
  username: string;
  isPremium: boolean;
  hasCookies: boolean;
  syncStatus: string;
  lastError: string | null;
  lastSyncedAt: Date | null;
  profileJson: unknown;
}

function tagRefs(value: unknown): TopicTagRef[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (t): t is TopicTagRef =>
      typeof t === "object" &&
      t !== null &&
      typeof (t as TopicTagRef).name === "string" &&
      typeof (t as TopicTagRef).slug === "string",
  );
}

export async function getLeetCodeAccountSummary(
  userId: string,
): Promise<LeetCodeAccountSummary | null> {
  const account = await db.leetCodeAccount.findUnique({
    where: { userId },
    select: {
      username: true,
      isPremium: true,
      encryptedSession: true,
      syncStatus: true,
      lastError: true,
      lastSyncedAt: true,
      profileJson: true,
    },
  });
  if (!account) return null;
  return {
    username: account.username,
    isPremium: account.isPremium,
    hasCookies: Boolean(account.encryptedSession),
    syncStatus: account.syncStatus,
    lastError: account.lastError,
    lastSyncedAt: account.lastSyncedAt,
    profileJson: account.profileJson ?? null,
  };
}

export interface DsaDashboardData {
  account: LeetCodeAccountSummary | null;
  solved: { Easy: number; Medium: number; Hard: number; total: number };
  catalogByDifficulty: {
    Easy: number;
    Medium: number;
    Hard: number;
    total: number;
  };
  topicMastery: Array<{
    name: string;
    slug: string;
    solved: number;
    total: number;
  }>;
  dueReviews: Array<{
    reviewId: string;
    problemId: string;
    title: string;
    titleSlug: string;
    frontendId: string;
    difficulty: string;
    dueAt: Date;
    overdue: boolean;
  }>;
  streakDays: number;
  bestStreakDays: number;
  recentDays: Array<{
    date: string;
    weekday: string;
    practiced: boolean;
    isToday: boolean;
  }>;
}

export interface DsaPlanData {
  recentPlans: Array<{
    id: string;
    sessionId: string;
    goal: string;
    targetCompany: string | null;
    createdAt: Date;
    recommendationCount: number;
  }>;
  pendingRecommendations: Array<{
    id: string;
    title: string;
    titleSlug: string;
    frontendId: string;
    difficulty: string;
    reason: string;
    kind: string;
  }>;
}

export async function getDsaProblemsLibrary(
  userId: string,
): Promise<DsaLibraryItem[]> {
  const rows = await db.dsaRecommendation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true,
      status: true,
      kind: true,
      reason: true,
      priority: true,
      estimatedMinutes: true,
      companyTags: true,
      createdAt: true,
      problem: {
        select: {
          id: true,
          title: true,
          titleSlug: true,
          frontendId: true,
          difficulty: true,
          topicTags: true,
          url: true,
        },
      },
      plan: {
        select: { id: true, sessionId: true, goal: true, targetCompany: true },
      },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    kind: r.kind,
    reason: r.reason,
    priority: r.priority,
    estimatedMinutes: r.estimatedMinutes,
    companyTags: Array.isArray(r.companyTags)
      ? (r.companyTags as unknown[]).filter(
          (t): t is string => typeof t === "string",
        )
      : [],
    createdAt: r.createdAt,
    problem: {
      id: r.problem.id,
      title: r.problem.title,
      titleSlug: r.problem.titleSlug,
      frontendId: r.problem.frontendId,
      difficulty: r.problem.difficulty,
      topicTags: tagRefs(r.problem.topicTags),
      url: r.problem.url,
    },
    plan: r.plan,
  }));
}

// Only global counts are shared. Each user's solved totals are merged below.
const catalogSummary = unstable_cache(
  async () => {
    const catalog = await db.dsaProblem.findMany({
      select: { difficulty: true, topicTags: true },
    });
    const byDifficulty = { Easy: 0, Medium: 0, Hard: 0, total: catalog.length };
    const tags = new Map<string, { name: string; total: number }>();
    for (const { difficulty, topicTags } of catalog) {
      if (
        difficulty === "Easy" ||
        difficulty === "Medium" ||
        difficulty === "Hard"
      )
        byDifficulty[difficulty]++;
      for (const tag of tagRefs(topicTags)) {
        const entry = tags.get(tag.slug) ?? { name: tag.name, total: 0 };
        entry.total++;
        tags.set(tag.slug, entry);
      }
    }
    return { byDifficulty, tags: [...tags.entries()] };
  },
  ["dsa-catalog-summary"],
  { revalidate: 300 },
);

export async function getDsaDashboard(
  userId: string,
): Promise<DsaDashboardData> {
  const now = new Date();

  const [account, catalog, solvedRows, dueReviews, recentAttempts] =
    await Promise.all([
      getLeetCodeAccountSummary(userId),
      catalogSummary(),
      db.dsaUserProblem.findMany({
        where: { userId, status: "SOLVED" },
        select: { problem: { select: { difficulty: true, topicTags: true } } },
      }),
      db.dsaReview.findMany({
        where: { userId, dueAt: { lte: now } },
        orderBy: { dueAt: "asc" },
        take: 50,
        select: {
          id: true,
          problemId: true,
          dueAt: true,
          problem: {
            select: {
              title: true,
              titleSlug: true,
              frontendId: true,
              difficulty: true,
            },
          },
        },
      }),
      db.dsaAttempt.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 500,
        select: { createdAt: true },
      }),
    ]);

  const catalogByDifficulty = catalog.byDifficulty;
  const tagTotals = new Map(
    catalog.tags.map(([slug, tag]) => [slug, { ...tag, solved: 0 }]),
  );

  const solved = { Easy: 0, Medium: 0, Hard: 0, total: solvedRows.length };
  for (const row of solvedRows) {
    const d = row.problem.difficulty as "Easy" | "Medium" | "Hard";
    if (d === "Easy" || d === "Medium" || d === "Hard") solved[d] += 1;
    for (const tag of tagRefs(row.problem.topicTags)) {
      const entry = tagTotals.get(tag.slug);
      if (entry) entry.solved += 1;
    }
  }

  const topicMastery = [...tagTotals.entries()]
    .map(([slug, v]) => ({
      slug,
      name: v.name,
      solved: v.solved,
      total: v.total,
    }))
    .filter((t) => t.total >= 20)
    .sort((a, b) => b.solved / b.total - a.solved / a.total)
    .slice(0, 12);

  // Streak: consecutive calendar days (UTC) ending today or yesterday with
  // at least one logged attempt.
  const days = new Set(
    recentAttempts.map((a) => a.createdAt.toISOString().slice(0, 10)),
  );
  let streakDays = 0;
  const cursor = new Date(now);
  if (!days.has(cursor.toISOString().slice(0, 10))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streakDays += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  const weekdayLetters = ["S", "M", "T", "W", "T", "F", "S"];
  const recentDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - (6 - i));
    const iso = d.toISOString().slice(0, 10);
    return {
      date: iso,
      weekday: weekdayLetters[d.getUTCDay()] ?? "?",
      practiced: days.has(iso),
      isToday: i === 6,
    };
  });
  let bestStreakDays = 0;
  {
    const dayNums = [...days]
      .map((s) => Math.floor(Date.parse(s) / 86_400_000))
      .sort((a, b) => a - b);
    let run = 0;
    let prev: number | null = null;
    for (const n of dayNums) {
      run = prev !== null && n === prev + 1 ? run + 1 : 1;
      if (run > bestStreakDays) bestStreakDays = run;
      prev = n;
    }
  }

  return {
    account,
    solved,
    catalogByDifficulty,
    topicMastery,
    dueReviews: dueReviews.map((r) => ({
      reviewId: r.id,
      problemId: r.problemId,
      title: r.problem.title,
      titleSlug: r.problem.titleSlug,
      frontendId: r.problem.frontendId,
      difficulty: r.problem.difficulty,
      dueAt: r.dueAt,
      overdue: r.dueAt.getTime() < now.getTime() - 24 * 60 * 60 * 1000,
    })),
    streakDays,
    bestStreakDays,
    recentDays,
  };
}

export async function getDsaPlans(userId: string): Promise<DsaPlanData> {
  const [plans, pending] = await Promise.all([
    db.dsaPlan.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        sessionId: true,
        goal: true,
        targetCompany: true,
        createdAt: true,
        _count: { select: { recommendations: true } },
      },
    }),
    db.dsaRecommendation.findMany({
      where: { userId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        reason: true,
        kind: true,
        problem: {
          select: {
            title: true,
            titleSlug: true,
            frontendId: true,
            difficulty: true,
          },
        },
      },
    }),
  ]);
  return {
    recentPlans: plans.map((p) => ({
      id: p.id,
      sessionId: p.sessionId,
      goal: p.goal,
      targetCompany: p.targetCompany,
      createdAt: p.createdAt,
      recommendationCount: p._count.recommendations,
    })),
    pendingRecommendations: pending.map((r) => ({
      id: r.id,
      title: r.problem.title,
      titleSlug: r.problem.titleSlug,
      frontendId: r.problem.frontendId,
      difficulty: r.problem.difficulty,
      reason: r.reason,
      kind: r.kind,
    })),
  };
}
