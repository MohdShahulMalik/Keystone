import { db } from "@/lib/db";
import type { DsaPlanPayload, DsaProblemPayload } from "./dsa-schema";

/**
 * Persist for streamed DSA research lines, called from lib/research/stream.ts
 * as DSA_PLAN_JSON / DSA_PROBLEM_JSON lines are parsed. Mirrors
 * persist-jobs.ts: this is the single write path for research -> DsaPlan /
 * DsaRecommendation, plus a SearchResult row per line so reload history can
 * rebuild the exact cards the live stream showed.
 *
 * Kept out of "use server" modules for the same reason as persist-jobs.ts.
 */

interface PersistPlanInput {
  userId: string;
  dbSessionId: string;
  payload: DsaPlanPayload;
}

export async function persistDsaPlanFromResearch(
  input: PersistPlanInput,
): Promise<{ planId: string }> {
  const { userId, dbSessionId, payload } = input;
  const fields = {
    goal: payload.goal,
    targetCompany: payload.targetCompany ?? null,
    totalProblems: payload.totalProblems,
    weeks: payload.weeks,
    hoursPerWeek: payload.hoursPerWeek,
    ...(payload.difficultyMix
      ? {
          difficultyMix: {
            Easy: payload.difficultyMix.Easy ?? 0,
            Medium: payload.difficultyMix.Medium ?? 0,
            Hard: payload.difficultyMix.Hard ?? 0,
          },
        }
      : {}),
    focusTags: payload.focusTags ?? [],
    countRationale: payload.countRationale,
    planRationale: payload.planRationale,
  };

  const plan = await db.dsaPlan.upsert({
    where: { sessionId: dbSessionId },
    create: { userId, sessionId: dbSessionId, ...fields },
    update: fields,
  });

  await db.searchResult.create({
    data: {
      sessionId: dbSessionId,
      kind: "DSA_PLAN",
      jobListingJson: payload as unknown as object,
    },
  });

  return { planId: plan.id };
}

interface PersistProblemInput {
  userId: string;
  dbSessionId: string;
  payload: DsaProblemPayload;
}

export async function persistDsaProblemFromResearch(
  input: PersistProblemInput,
): Promise<{ created: boolean; skipped?: string }> {
  const { userId, dbSessionId, payload } = input;

  const problem = await db.dsaProblem.findUnique({
    where: { titleSlug: payload.titleSlug },
    select: { id: true },
  });
  if (!problem) {
    // The agent may only pick from the candidate pool, but a stale slug
    // must never become a fake row. Drop and let the stream log it.
    console.warn("[dsa] dropping recommendation for unknown slug", {
      dbSessionId,
      titleSlug: payload.titleSlug,
    });
    return { created: false, skipped: "unknown slug" };
  }

  // Problems can arrive before the plan line in a noisy stream. Ensure a
  // plan row exists (persistDsaPlanFromResearch upserts the same row when
  // the real plan line lands).
  let plan = await db.dsaPlan.findUnique({
    where: { sessionId: dbSessionId },
    select: { id: true },
  });
  if (!plan) {
    const session = await db.searchSession.findUnique({
      where: { id: dbSessionId },
      select: { preferences: true },
    });
    const prefs = (session?.preferences ?? {}) as Record<string, unknown>;
    plan = await db.dsaPlan.create({
      data: {
        userId,
        sessionId: dbSessionId,
        goal:
          typeof prefs.goal === "string" && prefs.goal
            ? prefs.goal
            : "DSA practice",
        targetCompany:
          typeof prefs.targetCompany === "string" ? prefs.targetCompany : null,
        focusTags: Array.isArray(prefs.focusTags) ? prefs.focusTags : [],
      },
      select: { id: true },
    });
  }

  await db.dsaRecommendation.upsert({
    where: {
      sessionId_problemId: { sessionId: dbSessionId, problemId: problem.id },
    },
    create: {
      userId,
      planId: plan.id,
      sessionId: dbSessionId,
      problemId: problem.id,
      kind: payload.kind,
      reason: payload.reason,
      priority: payload.priority,
      estimatedMinutes: payload.estimatedMinutes ?? null,
      companyTags: payload.companyTags ?? [],
      status: "PENDING",
    },
    update: {
      kind: payload.kind,
      reason: payload.reason,
      priority: payload.priority,
      estimatedMinutes: payload.estimatedMinutes ?? null,
      companyTags: payload.companyTags ?? [],
    },
  });

  await db.searchResult.create({
    data: {
      sessionId: dbSessionId,
      kind: "DSA_PROBLEM",
      dsaProblemSlug: payload.titleSlug,
      jobListingJson: payload as unknown as object,
    },
  });

  return { created: true };
}
