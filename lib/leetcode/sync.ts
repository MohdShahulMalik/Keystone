import { db } from "@/lib/db";
import {
  getPremiumSolvedProgress,
  getPublicProfile,
  getRecentSubmissions,
  getUserStatus,
  type LeetCodeCookies,
  LeetCodeError,
  type LeetCodeProblemSummary,
  listProblems,
  problemUrl,
} from "./client";
import { COMPANY_PROFILES } from "./company-data";
import { decryptLeetCodeSecret } from "./crypto";

/**
 * Sync orchestration: catalog upserts, company seed mapping, and per-user
 * solved-list imports. Cookie values are decrypted only here (and in the
 * connect action) and only ever sent to leetcode.com.
 */

export function accountCookies(account: {
  encryptedSession: string | null;
  encryptedCsrf: string | null;
  encryptedCfClearance: string | null;
}): LeetCodeCookies | undefined {
  if (!account.encryptedSession || !account.encryptedCsrf) return undefined;
  try {
    return {
      session: decryptLeetCodeSecret(account.encryptedSession),
      csrf: decryptLeetCodeSecret(account.encryptedCsrf),
      ...(account.encryptedCfClearance
        ? { cfClearance: decryptLeetCodeSecret(account.encryptedCfClearance) }
        : {}),
    };
  } catch {
    return undefined;
  }
}

export async function upsertCatalogProblems(
  problems: LeetCodeProblemSummary[],
): Promise<number> {
  const CHUNK = 50;
  let written = 0;
  for (let i = 0; i < problems.length; i += CHUNK) {
    const chunk = problems.slice(i, i + CHUNK);
    await Promise.all(
      chunk.map((p) =>
        db.dsaProblem.upsert({
          where: { titleSlug: p.titleSlug },
          create: {
            titleSlug: p.titleSlug,
            frontendId: p.frontendId,
            title: p.title,
            difficulty: p.difficulty,
            topicTags: p.topicTags,
            isPaidOnly: p.isPaidOnly,
            acRate: p.acRate,
            url: problemUrl(p.titleSlug),
          },
          update: {
            frontendId: p.frontendId,
            title: p.title,
            difficulty: p.difficulty,
            topicTags: p.topicTags,
            isPaidOnly: p.isPaidOnly,
            acRate: p.acRate,
            url: problemUrl(p.titleSlug),
          },
        }),
      ),
    );
    written += chunk.length;
  }
  return written;
}

/** Seed company -> problem rows from curated slugs that exist in the catalog. */
export async function seedCompanyProblems(): Promise<number> {
  let created = 0;
  for (const [companySlug, profile] of Object.entries(COMPANY_PROFILES)) {
    const rows = await db.dsaProblem.findMany({
      where: { titleSlug: { in: profile.problemSlugs } },
      select: { id: true },
    });
    if (rows.length === 0) continue;
    const res = await db.dsaCompanyProblem.createMany({
      data: rows.map((r) => ({
        companySlug,
        problemId: r.id,
        source: "seed",
      })),
      skipDuplicates: true,
    });
    created += res.count;
  }
  return created;
}

/**
 * Make sure the global catalog exists. A sync with cookies also refreshes
 * it; anonymous profile syncs fetch it once when nearly empty.
 */
export async function ensureCatalog(
  cookies?: LeetCodeCookies,
): Promise<{ catalogCount: number; fetched: boolean }> {
  const existing = await db.dsaProblem.count();
  if (existing >= 500) return { catalogCount: existing, fetched: false };
  const { problems } = await listProblems({ cookies, delayMs: 200 });
  await upsertCatalogProblems(problems);
  await seedCompanyProblems();
  return { catalogCount: await db.dsaProblem.count(), fetched: true };
}

export async function markSolvedProblems(
  userId: string,
  solved: Array<{ titleSlug: string; solvedAt?: Date | null }>,
): Promise<number> {
  if (solved.length === 0) return 0;
  const slugs = solved.map((s) => s.titleSlug);
  const problems = await db.dsaProblem.findMany({
    where: { titleSlug: { in: slugs } },
    select: { id: true, titleSlug: true },
  });
  const dates = new Map(solved.map((s) => [s.titleSlug, s.solvedAt ?? null]));

  const CHUNK = 50;
  let written = 0;
  for (let i = 0; i < problems.length; i += CHUNK) {
    const chunk = problems.slice(i, i + CHUNK);
    await Promise.all(
      chunk.map((p) => {
        const solvedAt = dates.get(p.titleSlug) ?? null;
        return db.dsaUserProblem.upsert({
          where: { userId_problemId: { userId, problemId: p.id } },
          create: {
            userId,
            problemId: p.id,
            status: "SOLVED",
            solvedAt,
            lastAttemptedAt: solvedAt,
          },
          update: {
            status: "SOLVED",
            ...(solvedAt ? { solvedAt, lastAttemptedAt: solvedAt } : {}),
          },
        });
      }),
    );
    written += chunk.length;
  }
  return written;
}

export interface SyncResult {
  ok: boolean;
  error?: string;
  expired?: boolean;
  solvedCount?: number;
  partial?: boolean;
}

export async function syncLeetCodeAccount(userId: string): Promise<SyncResult> {
  const account = await db.leetCodeAccount.findUnique({
    where: { userId },
  });
  if (!account) {
    return { ok: false, error: "No LeetCode account connected" };
  }

  await db.leetCodeAccount.update({
    where: { userId },
    data: { syncStatus: "syncing", lastError: null },
  });

  try {
    const cookies = accountCookies(account);
    let username = account.username;
    let isPremium = account.isPremium;

    if (cookies) {
      const status = await getUserStatus(cookies);
      username = status.username;
      isPremium = status.isPremium;
    }

    const profile = await getPublicProfile(username);
    const cookiesForCatalog = cookies;
    await ensureCatalog(cookiesForCatalog);

    let solvedCount = 0;
    let partial = false;

    if (cookies) {
      const { problems: solved } = await listProblems({
        cookies,
        statusFilter: "AC",
        delayMs: 250,
      });
      const premium = await getPremiumSolvedProgress(cookies).catch(() => null);
      const premiumDates = new Map(
        (premium ?? [])
          .filter((p) => p.lastSubmittedAt)
          .map((p) => [p.titleSlug, new Date(p.lastSubmittedAt as string)]),
      );
      solvedCount = await markSolvedProblems(
        userId,
        solved.map((p) => ({
          titleSlug: p.titleSlug,
          solvedAt: premiumDates.get(p.titleSlug) ?? null,
        })),
      );
      partial = !premium && solved.length > 0 ? false : partial;
    } else {
      // Username-only connection: recent accepted submissions are the only
      // per-problem signal available without a session.
      const recent = await getRecentSubmissions(username, 20).catch(() => []);
      const accepted = recent.filter((r) => r.statusDisplay === "Accepted");
      solvedCount = await markSolvedProblems(
        userId,
        accepted.map((r) => ({
          titleSlug: r.titleSlug,
          solvedAt: new Date(r.timestamp * 1000),
        })),
      );
      partial = true;
    }

    await db.leetCodeAccount.update({
      where: { userId },
      data: {
        username,
        isPremium,
        syncStatus: "synced",
        lastError: null,
        lastSyncedAt: new Date(),
        profileJson: {
          acceptedByDifficulty: profile.acceptedByDifficulty,
          totalByDifficulty: profile.totalByDifficulty,
          failedByDifficulty: profile.failedByDifficulty,
          untouchedByDifficulty: profile.untouchedByDifficulty,
          allByDifficulty: profile.allByDifficulty,
          partial,
          importedSolved: solvedCount,
        },
        tagStatsJson: profile.tagCounts as unknown as object,
      },
    });

    return { ok: true, solvedCount, partial };
  } catch (error) {
    const expired =
      error instanceof LeetCodeError && error.code === "AUTH_EXPIRED";
    const message =
      error instanceof Error ? error.message : "LeetCode sync failed";
    await db.leetCodeAccount
      .update({
        where: { userId },
        data: {
          syncStatus: expired ? "expired" : "error",
          lastError: message,
        },
      })
      .catch(() => null);
    return { ok: false, error: message, expired };
  }
}
