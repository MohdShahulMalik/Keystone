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
  tagStatsJson: unknown;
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
      tagStatsJson: true,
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
    tagStatsJson: account.tagStatsJson ?? null,
  };
}

export interface DsaDashboardData {
  account: LeetCodeAccountSummary | null;
  catalogTotal: number;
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
    topicTags: TopicTagRef[];
    dueAt: Date;
    overdue: boolean;
  }>;
  upcomingCount: number;
  practiceCount: number;
  streakDays: number;
  bestStreakDays: number;
  recentDays: Array<{
    date: string;
    weekday: string;
    practiced: boolean;
    isToday: boolean;
  }>;
  recentPlans: Array<{
    id: string;
    sessionId: string;
    goal: string;
    targetCompany: string | null;
    totalProblems: number;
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
    sessionId: string;
  }>;
}

export async function getDsaProblemsLibrary(
  userId: string,
): Promise<DsaLibraryItem[]> {
  const rows = await db.dsaRecommendation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 1000,
    include: {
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

export async function getDsaDashboard(
  userId: string,
): Promise<DsaDashboardData> {
  const now = new Date();
  const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [
    account,
    catalog,
    solvedRows,
    dueReviews,
    upcomingCount,
    practiceCount,
    recentAttempts,
    plans,
  ] = await Promise.all([
    getLeetCodeAccountSummary(userId),
    db.dsaProblem.findMany({
      select: { difficulty: true, topicTags: true },
    }),
    db.dsaUserProblem.findMany({
      where: { userId, status: "SOLVED" },
      select: { problem: { select: { difficulty: true, topicTags: true } } },
    }),
    db.dsaReview.findMany({
      where: { userId, dueAt: { lte: now } },
      orderBy: { dueAt: "asc" },
      take: 50,
      include: {
        problem: {
          select: {
            title: true,
            titleSlug: true,
            frontendId: true,
            difficulty: true,
            topicTags: true,
          },
        },
      },
    }),
    db.dsaReview.count({
      where: { userId, dueAt: { gt: now, lte: weekEnd } },
    }),
    db.dsaUserProblem.count({
      where: { userId, status: "IN_PROGRESS" },
    }),
    db.dsaAttempt.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { createdAt: true },
    }),
    db.dsaPlan.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { _count: { select: { recommendations: true } } },
    }),
  ]);

  const catalogByDifficulty = {
    Easy: 0,
    Medium: 0,
    Hard: 0,
    total: catalog.length,
  };
  const tagTotals = new Map<
    string,
    { name: string; solved: number; total: number }
  >();
  for (const p of catalog) {
    const d = p.difficulty as keyof typeof catalogByDifficulty;
    if (d === "Easy" || d === "Medium" || d === "Hard")
      catalogByDifficulty[d] += 1;
    for (const tag of tagRefs(p.topicTags)) {
      const entry = tagTotals.get(tag.slug) ?? {
        name: tag.name,
        solved: 0,
        total: 0,
      };
      entry.total += 1;
      tagTotals.set(tag.slug, entry);
    }
  }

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

  const pending = await db.dsaRecommendation.findMany({
    where: { userId, status: "PENDING" },
    orderBy: { createdAt: "desc" },
    take: 10,
    include: {
      problem: {
        select: {
          title: true,
          titleSlug: true,
          frontendId: true,
          difficulty: true,
        },
      },
    },
  });

  return {
    account,
    catalogTotal: catalog.length,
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
      topicTags: tagRefs(r.problem.topicTags),
      dueAt: r.dueAt,
      overdue: r.dueAt.getTime() < now.getTime() - 24 * 60 * 60 * 1000,
    })),
    upcomingCount,
    practiceCount,
    streakDays,
    bestStreakDays,
    recentDays,
    recentPlans: plans.map((p) => ({
      id: p.id,
      sessionId: p.sessionId,
      goal: p.goal,
      targetCompany: p.targetCompany,
      totalProblems: p.totalProblems,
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
      sessionId: r.sessionId,
    })),
  };
}
