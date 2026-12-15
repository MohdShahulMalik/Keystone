"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  cleanCookieValue,
  getPublicProfile,
  getUserStatus,
  type LeetCodeCookies,
  parseLeetCodeCookies,
} from "@/lib/leetcode/client";
import { encryptLeetCodeSecret } from "@/lib/leetcode/crypto";
import {
  INITIAL_REVIEW_STATE,
  normalizeRating,
  scheduleReview,
} from "@/lib/leetcode/srs";
import { syncLeetCodeAccount } from "@/lib/leetcode/sync";
import { requireUserId } from "@/lib/session-guard";

/**
 * LeetCode connection + DSA practice actions.
 *
 * Cookie handling rules: cookies are parsed and validated here, encrypted,
 * stored, and never returned. Errors are rethrown with the client's safe
 * messages only (no cookie material in any message or log).
 */

const connectCookiesSchema = z.object({
  cookies: z.string().min(20, "Paste your leetcode.com cookies first"),
});

const connectTokenFieldsSchema = z.object({
  session: z
    .string()
    .min(20, "LEETCODE_SESSION looks too short — paste its full value"),
  csrf: z.string().min(8, "csrftoken looks too short — paste its full value"),
  cfClearance: z.string().optional(),
});

const connectUsernameSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1, "Enter your LeetCode username")
    .regex(/^[A-Za-z0-9_-]+$/, "Usernames are letters, numbers, _ and - only"),
});

export interface LeetCodeConnectResult {
  username: string;
  isPremium: boolean;
  mode: "cookies" | "username";
}

export type LeetCodeTokenFields = {
  session: string;
  csrf: string;
  cfClearance?: string;
};

export async function connectLeetCodeWithCookies(
  rawCookies: string | LeetCodeTokenFields,
): Promise<LeetCodeConnectResult> {
  const userId = await requireUserId();

  let cookies: LeetCodeCookies;
  if (typeof rawCookies === "string") {
    const parsed = connectCookiesSchema.safeParse({ cookies: rawCookies });
    if (!parsed.success) {
      throw new Error(parsed.error.issues[0]?.message ?? "Invalid cookies");
    }
    cookies = parseLeetCodeCookies(parsed.data.cookies);
  } else {
    const parsed = connectTokenFieldsSchema.safeParse({
      session: cleanCookieValue(rawCookies.session ?? ""),
      csrf: cleanCookieValue(rawCookies.csrf ?? ""),
      cfClearance: rawCookies.cfClearance
        ? cleanCookieValue(rawCookies.cfClearance)
        : undefined,
    });
    if (!parsed.success) {
      throw new Error(parsed.error.issues[0]?.message ?? "Invalid tokens");
    }
    cookies = {
      session: parsed.data.session,
      csrf: parsed.data.csrf,
      ...(parsed.data.cfClearance
        ? { cfClearance: parsed.data.cfClearance }
        : {}),
    };
  }
  const status = await getUserStatus(cookies);

  await db.leetCodeAccount.upsert({
    where: { userId },
    create: {
      userId,
      username: status.username,
      isPremium: status.isPremium,
      encryptedSession: encryptLeetCodeSecret(cookies.session),
      encryptedCsrf: encryptLeetCodeSecret(cookies.csrf),
      encryptedCfClearance: cookies.cfClearance
        ? encryptLeetCodeSecret(cookies.cfClearance)
        : null,
      syncStatus: "idle",
    },
    update: {
      username: status.username,
      isPremium: status.isPremium,
      encryptedSession: encryptLeetCodeSecret(cookies.session),
      encryptedCsrf: encryptLeetCodeSecret(cookies.csrf),
      encryptedCfClearance: cookies.cfClearance
        ? encryptLeetCodeSecret(cookies.cfClearance)
        : null,
      syncStatus: "idle",
      lastError: null,
    },
  });

  // Catalog + solved list can take tens of seconds on first sync. Run it in
  // the background like the research hub; the dashboard polls syncStatus.
  void syncLeetCodeAccount(userId).catch((error) => {
    console.error("[leetcode] background sync failed", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  revalidatePath("/dsa");
  return {
    username: status.username,
    isPremium: status.isPremium,
    mode: "cookies",
  };
}

export async function connectLeetCodeWithUsername(
  username: string,
): Promise<LeetCodeConnectResult> {
  const userId = await requireUserId();
  const parsed = connectUsernameSchema.safeParse({ username });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid username");
  }
  const clean = parsed.data.username.trim();

  // Verify the profile exists before storing anything.
  const profile = await getPublicProfile(clean);

  await db.leetCodeAccount.upsert({
    where: { userId },
    create: {
      userId,
      username: profile.username,
      isPremium: false,
      syncStatus: "idle",
    },
    update: {
      username: profile.username,
      syncStatus: "idle",
      lastError: null,
    },
  });

  void syncLeetCodeAccount(userId).catch((error) => {
    console.error("[leetcode] background sync failed", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  revalidatePath("/dsa");
  return { username: profile.username, isPremium: false, mode: "username" };
}

export async function disconnectLeetCode(): Promise<void> {
  const userId = await requireUserId();
  await db.leetCodeAccount.deleteMany({ where: { userId } });
  revalidatePath("/dsa");
}

export async function syncLeetCodeNow() {
  const userId = await requireUserId();
  const result = await syncLeetCodeAccount(userId);
  revalidatePath("/dsa");
  return result;
}

const addToPracticeSchema = z.object({
  titleSlug: z.string().regex(/^[a-z0-9-]+$/, "Invalid problem slug"),
});

export async function addDsaProblemToPractice(titleSlug: string) {
  const userId = await requireUserId();
  const parsed = addToPracticeSchema.safeParse({ titleSlug });
  if (!parsed.success) throw new Error("Invalid problem");

  const problem = await db.dsaProblem.findUnique({
    where: { titleSlug: parsed.data.titleSlug },
    select: { id: true },
  });
  if (!problem) throw new Error("Problem not in catalog — sync LeetCode first");

  const existing = await db.dsaUserProblem.findUnique({
    where: { userId_problemId: { userId, problemId: problem.id } },
    select: { status: true },
  });
  if (!existing) {
    await db.dsaUserProblem.create({
      data: { userId, problemId: problem.id, status: "IN_PROGRESS" },
    });
  } else if (existing.status !== "SOLVED") {
    await db.dsaUserProblem.update({
      where: { userId_problemId: { userId, problemId: problem.id } },
      data: { status: "IN_PROGRESS" },
    });
  }

  await db.dsaReview.upsert({
    where: { userId_problemId: { userId, problemId: problem.id } },
    create: {
      userId,
      problemId: problem.id,
      dueAt: new Date(),
      ...INITIAL_REVIEW_STATE,
    },
    update: {},
  });

  await db.dsaRecommendation.updateMany({
    where: { userId, problemId: problem.id, status: "PENDING" },
    data: { status: "IN_PRACTICE" },
  });

  revalidatePath("/dsa");
  return { ok: true as const };
}

const logAttemptSchema = z.object({
  problemId: z.string().min(1),
  rating: z.string().min(1),
  minutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .optional(),
  confidence: z.number().int().min(1).max(5).optional(),
  notes: z.string().max(2000).optional(),
});

export async function logDsaAttempt(input: {
  problemId: string;
  rating: string;
  minutes?: number;
  confidence?: number;
  notes?: string;
}) {
  const userId = await requireUserId();
  const parsed = logAttemptSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid attempt");
  }
  const rating = normalizeRating(parsed.data.rating);

  const problem = await db.dsaProblem.findUnique({
    where: { id: parsed.data.problemId },
    select: { id: true },
  });
  if (!problem) throw new Error("Problem not found");

  const now = new Date();
  await db.dsaAttempt.create({
    data: {
      userId,
      problemId: problem.id,
      rating,
      minutes: parsed.data.minutes ?? null,
      confidence: parsed.data.confidence ?? null,
      notes: parsed.data.notes ?? null,
    },
  });

  const solved = rating === "GOOD" || rating === "EASY";
  await db.dsaUserProblem.upsert({
    where: { userId_problemId: { userId, problemId: problem.id } },
    create: {
      userId,
      problemId: problem.id,
      status: solved ? "SOLVED" : "IN_PROGRESS",
      solvedAt: solved ? now : null,
      lastAttemptedAt: now,
    },
    update: {
      status: solved ? "SOLVED" : "IN_PROGRESS",
      lastAttemptedAt: now,
      ...(solved ? { solvedAt: now } : {}),
    },
  });

  const current = await db.dsaReview.findUnique({
    where: { userId_problemId: { userId, problemId: problem.id } },
    select: {
      intervalDays: true,
      easeFactor: true,
      repetitions: true,
      lapses: true,
    },
  });
  const next = scheduleReview(current ?? INITIAL_REVIEW_STATE, rating, now);
  await db.dsaReview.upsert({
    where: { userId_problemId: { userId, problemId: problem.id } },
    create: {
      userId,
      problemId: problem.id,
      dueAt: next.dueAt,
      intervalDays: next.intervalDays,
      easeFactor: next.easeFactor,
      repetitions: next.repetitions,
      lapses: next.lapses,
      lastRating: next.lastRating,
    },
    update: {
      dueAt: next.dueAt,
      intervalDays: next.intervalDays,
      easeFactor: next.easeFactor,
      repetitions: next.repetitions,
      lapses: next.lapses,
      lastRating: next.lastRating,
    },
  });

  if (solved) {
    await db.dsaRecommendation.updateMany({
      where: {
        userId,
        problemId: problem.id,
        status: { in: ["PENDING", "IN_PRACTICE"] },
      },
      data: { status: "DONE" },
    });
  }

  revalidatePath("/dsa");
  return { ok: true as const, nextDueAt: next.dueAt.toISOString() };
}

const snoozeSchema = z.object({
  problemId: z.string().min(1),
  days: z.number().int().min(1).max(30).default(3),
});

export async function snoozeDsaReview(problemId: string, days = 3) {
  const userId = await requireUserId();
  const parsed = snoozeSchema.safeParse({ problemId, days });
  if (!parsed.success) throw new Error("Invalid snooze");
  const review = await db.dsaReview.findFirst({
    where: { id: parsed.data.problemId, userId },
    select: { id: true, dueAt: true },
  });
  // Accept either the review id or fall through: the UI passes review ids.
  const target =
    review ??
    (await db.dsaReview.findUnique({
      where: {
        userId_problemId: {
          userId,
          problemId: parsed.data.problemId,
        },
      },
      select: { id: true, dueAt: true },
    }));
  if (!target) throw new Error("Review not found");
  const base = target.dueAt > new Date() ? target.dueAt : new Date();
  await db.dsaReview.update({
    where: { id: target.id },
    data: {
      dueAt: new Date(base.getTime() + parsed.data.days * 24 * 60 * 60 * 1000),
    },
  });
  revalidatePath("/dsa");
  return { ok: true as const };
}
