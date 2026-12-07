"use server";

import { z } from "zod";
import type { Prisma } from "@/app/generated/prisma";
import { db } from "@/lib/db";
import { getDbReadTimeoutMs, withResilientDb } from "@/lib/db-errors";
import { buildDsaResearchContext } from "@/lib/leetcode/context";
import { accountCookies, ensureCatalog } from "@/lib/leetcode/sync";
import {
  buildDsaResearchPrompt,
  buildDsaSessionTitle,
  buildResearchPrompt,
  buildSessionTitle,
  DSA_SYSTEM_PROMPT,
} from "@/lib/opencode/prompts";
import {
  createResearchSession,
  deleteResearchSession,
  getDefaultModelV1,
  getDefaultModelV2,
  listAvailableModels,
  sendResearchPrompt,
} from "@/lib/opencode/server";
import { requireUserId } from "@/lib/session-guard";
import type { ModelRef, ResearchPreferences } from "@/lib/types/opencode";

const startResearchSchema = z.object({
  // Job-mode fields. Optional at the schema level because DSA mode does not
  // collect them; the per-mode checks in startResearch keep the original
  // required-field errors for job mode.
  jobTypes: z.array(z.string()).optional(),
  countries: z.array(z.string()).optional(),
  skills: z.array(z.string()).optional(),
  notes: z.string().optional(),
  resumeId: z.string().optional(),
  resumeName: z.string().optional(),
  modelLabel: z.string().optional(),
  mode: z.enum(["job", "dsa"]).optional(),
  // DSA-mode fields.
  goal: z.string().optional(),
  targetCompany: z.string().optional(),
  weeks: z.number().int().min(1).max(52).optional(),
  hoursPerWeek: z.number().int().min(1).max(60).optional(),
  difficultyPreference: z.array(z.string()).optional(),
  focusTags: z.array(z.string()).optional(),
  model: z
    .object({
      providerID: z.string(),
      id: z.string(),
      variant: z.string().optional(),
    })
    .optional(),
});

type ResearchPromptInput = Omit<
  ResearchPreferences,
  "resumeContent" | "jobTypes" | "countries" | "skills"
> & {
  jobTypes?: string[];
  countries?: string[];
  skills?: string[];
  resumeId?: string;
  resumeName?: string;
  model?: ModelRef;
  modelLabel?: string;
  mode?: "job" | "dsa";
  goal?: string;
  targetCompany?: string;
  weeks?: number;
  hoursPerWeek?: number;
  difficultyPreference?: string[];
  focusTags?: string[];
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Preserve the undici cause (HeadersTimeoutError / ECONNREFUSED…) that `error.message` alone strips. */
function describePromptError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  const cause =
    error instanceof Error
      ? (error as Error & { cause?: unknown }).cause
      : undefined;
  if (cause instanceof Error) {
    const code = (cause as Error & { code?: unknown }).code;
    const bits = [msg, `${cause.name}: ${cause.message}`];
    if (typeof code === "string" && !bits.join(" ").includes(code))
      bits.push(code);
    return bits.join(" | caused by ");
  }
  if (cause != null && cause !== undefined)
    return `${msg} | caused by ${String(cause)}`;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string") return `${msg} | ${code}`;
  return msg;
}

function isTransientPromptError(error: unknown): boolean {
  const cause =
    error instanceof Error
      ? (error as Error & { cause?: { code?: unknown; name?: unknown } }).cause
      : undefined;
  const code =
    (cause as { code?: unknown } | undefined)?.code ??
    (error as { code?: unknown } | null)?.code;
  const name =
    (cause as { name?: unknown } | undefined)?.name ??
    (error as { name?: unknown } | null)?.name;
  if (code === "UND_ERR_HEADERS_TIMEOUT" || name === "HeadersTimeoutError")
    return true;
  if (
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "EAI_AGAIN" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "UND_ERR_SOCKET"
  )
    return true;
  const msg = error instanceof Error ? error.message : String(error);
  if (/fetch failed|headers timeout|timeout|temporarily|econnreset/i.test(msg))
    return true;
  return false;
}

const PROMPT_SEND_MAX_ATTEMPTS = 3;

async function sendResearchPromptWithRetry(
  sessionId: string,
  prompt: string,
  model: ModelRef | undefined,
  systemPrompt?: string,
): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= PROMPT_SEND_MAX_ATTEMPTS; attempt++) {
    const t0 = Date.now();
    try {
      const res = await sendResearchPrompt(
        sessionId,
        prompt,
        model,
        systemPrompt,
      );
      return res;
    } catch (error) {
      lastError = error;
      const transient = isTransientPromptError(error);
      console.error("[research] stage=prompt-send", {
        sessionId,
        attempt,
        transient,
        latencyMs: Date.now() - t0,
        error: describePromptError(error),
      });
      if (!transient || attempt === PROMPT_SEND_MAX_ATTEMPTS) throw error;
      await sleep(150 * attempt);
    }
  }
  throw lastError;
}

export async function startResearch(preferences: ResearchPromptInput) {
  const parsed = startResearchSchema.safeParse(preferences);
  if (!parsed.success) {
    console.error(
      "[research] stage=validate error=",
      z.flattenError(parsed.error),
    );
    throw new Error(
      `Invalid research input: ${parsed.error.issues[0]?.message ?? "validation failed"}`,
    );
  }
  const parsedPreferences = parsed.data;
  const mode: "job" | "dsa" = parsedPreferences.mode ?? "job";

  // Per-mode required fields (schema-level optionality lets DSA mode skip
  // the job fields entirely).
  if (mode === "job") {
    if (!parsedPreferences.jobTypes?.length) {
      throw new Error(
        "Invalid research input: At least one job type is required",
      );
    }
    if (!parsedPreferences.countries?.length) {
      throw new Error(
        "Invalid research input: At least one country is required",
      );
    }
    if (!parsedPreferences.skills?.length) {
      throw new Error("Invalid research input: At least one skill is required");
    }
  } else if (!parsedPreferences.goal?.trim()) {
    throw new Error("Invalid research input: A DSA goal is required");
  }

  // Derive the acting user from the Better Auth session — never trust a
  // client-supplied id (this previously fell back to the dev user "maxum").
  const user = await requireUserId();

  // Cap concurrent runs per user. Every session spawns parallel LLM
  // subagents on the shared OpenCode server, so an unbounded count turns
  // into an unbounded spend.
  try {
    const running = await withResilientDb(
      () =>
        db.searchSession.count({
          where: { userId: user, status: "running" },
        }),
      getDbReadTimeoutMs(),
    );
    if (running >= 3) {
      throw new Error(
        "You already have 3 research sessions running. Wait for one to finish before starting another.",
      );
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("3 research sessions running")
    ) {
      throw error;
    }
    console.error("[research] stage=running-count error=", error);
    // Listing the cap is best-effort; never block research on a count failure.
  }

  let resumeContent: string | undefined;
  if (mode === "job" && parsedPreferences.resumeId) {
    try {
      // Scoped to the session user — a resume id belong to another user
      // must resolve exactly like an unknown id, otherwise a crafted
      // server-action call would leak someone else's resume text into
      // this user's research prompt.
      const resume = await withResilientDb(
        () =>
          db.resume.findFirst({
            where: { id: parsedPreferences.resumeId, userId: user },
          }),
        getDbReadTimeoutMs(),
      );
      resumeContent = resume?.content ?? undefined;
    } catch (error) {
      console.error("[research] stage=resume-lookup error=", error);
      throw new Error("Failed to load resume");
    }
  }

  // createResearchSession already retries internally (cold-boot) and throws
  // with cause instead of returning undefined.
  let openCodeSession: { id: string } & Record<string, unknown>;
  try {
    const created = await createResearchSession(parsedPreferences.model);
    if (!created) throw new Error("Empty session response");
    openCodeSession = created;
  } catch (error) {
    console.error("[research] stage=opencode-create error=", error);
    throw new Error(
      `Failed to create OpenCode session: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let prompt: string;
  let sessionTitle: string;
  let storedPreferences: Record<string, unknown>;
  let systemPrompt: string | undefined;

  if (mode === "dsa") {
    const dsaInput = {
      goal: parsedPreferences.goal?.trim() ?? "",
      targetCompany: parsedPreferences.targetCompany?.trim() || undefined,
      weeks: parsedPreferences.weeks ?? 4,
      hoursPerWeek: parsedPreferences.hoursPerWeek ?? 8,
      focusTags: parsedPreferences.focusTags ?? [],
      difficultyPreference: parsedPreferences.difficultyPreference ?? [],
    };
    let ctx = await buildDsaResearchContext(user, dsaInput);
    if (ctx.candidateCount === 0) {
      // First run (or never synced): populate the catalog once, bounded,
      // then rebuild the pool so the agent has something to pick from.
      try {
        const account = await db.leetCodeAccount.findUnique({
          where: { userId: user },
        });
        await ensureCatalog(account ? accountCookies(account) : undefined);
        ctx = await buildDsaResearchContext(user, dsaInput);
      } catch (error) {
        console.error("[research] stage=dsa-catalog-seed error=", error);
      }
    }
    prompt = buildDsaResearchPrompt({
      goal: dsaInput.goal,
      targetCompany: dsaInput.targetCompany ?? null,
      weeks: dsaInput.weeks,
      hoursPerWeek: dsaInput.hoursPerWeek,
      difficultyPreference: dsaInput.difficultyPreference,
      focusTags: dsaInput.focusTags,
      notes: parsedPreferences.notes,
      profileSummary: ctx.profileSummary,
      candidatePool: ctx.candidatePool,
      candidateCount: ctx.candidateCount,
      dueReviews: ctx.dueReviews,
      dueReviewCount: ctx.dueReviewCount,
      countRange: ctx.countRange,
    });
    systemPrompt = DSA_SYSTEM_PROMPT;
    sessionTitle = buildDsaSessionTitle(dsaInput);
    storedPreferences = {
      goal: dsaInput.goal,
      ...(dsaInput.targetCompany
        ? { targetCompany: dsaInput.targetCompany }
        : {}),
      weeks: dsaInput.weeks,
      hoursPerWeek: dsaInput.hoursPerWeek,
      ...(dsaInput.difficultyPreference.length > 0
        ? { difficultyPreference: dsaInput.difficultyPreference }
        : {}),
      focusTags: dsaInput.focusTags,
      ...(parsedPreferences.notes ? { notes: parsedPreferences.notes } : {}),
      ...(parsedPreferences.model ? { model: parsedPreferences.model } : {}),
      ...(parsedPreferences.modelLabel
        ? { modelLabel: parsedPreferences.modelLabel }
        : {}),
    };
  } else {
    prompt = buildResearchPrompt({
      jobTypes: parsedPreferences.jobTypes ?? [],
      countries: parsedPreferences.countries ?? [],
      skills: parsedPreferences.skills ?? [],
      notes: parsedPreferences.notes,
      resumeContent,
    });
    sessionTitle = buildSessionTitle(parsedPreferences);
    storedPreferences = {
      jobTypes: parsedPreferences.jobTypes ?? [],
      countries: parsedPreferences.countries ?? [],
      skills: parsedPreferences.skills ?? [],
      ...(parsedPreferences.notes ? { notes: parsedPreferences.notes } : {}),
      ...(parsedPreferences.model ? { model: parsedPreferences.model } : {}),
      ...(parsedPreferences.modelLabel
        ? { modelLabel: parsedPreferences.modelLabel }
        : {}),
      ...(parsedPreferences.resumeId
        ? { resumeId: parsedPreferences.resumeId }
        : {}),
      ...(parsedPreferences.resumeName
        ? { resumeName: parsedPreferences.resumeName }
        : {}),
    };
  }

  let session: { id: string };
  try {
    session = await withResilientDb(
      () =>
        db.searchSession.create({
          data: {
            userId: user,
            query: prompt,
            status: "running",
            openCodeSessionId: openCodeSession.id,
            mode,
            title: sessionTitle,
            preferences: storedPreferences as unknown as Prisma.InputJsonValue,
          },
        }),
      getDbReadTimeoutMs(),
    );
  } catch (error) {
    console.error("[research] stage=db-create error=", error);
    // Avoid orphaned remote session costing money/time.
    await deleteResearchSession(openCodeSession.id);
    throw new Error("Failed to save research session");
  }

  // Boot the always-on hub so persisting continues with no tab open.
  // Fire-and-forget: never fail the action if the hub is busy.
  void (async () => {
    try {
      const hub = await import("@/lib/research/event-hub");
      await hub.ensureStarted();
      await hub.register(session.id, openCodeSession.id, user, mode);
    } catch (error) {
      console.error("[research] hub register failed", error);
    }
  })();

  sendResearchPromptWithRetry(
    openCodeSession.id,
    prompt,
    parsedPreferences.model,
    systemPrompt,
  ).catch(async (error) => {
    console.error("Error sending research prompt:", error);
    await db.searchSession
      .update({
        where: { id: session.id },
        data: {
          status: "failed",
          error: describePromptError(error),
        },
      })
      .catch((updateError) => {
        console.error("[research] failed to mark session failed", {
          sessionId: session.id,
          updateError,
        });
      });
  });

  return {
    sessionId: session.id,
    openCodeSessionId: openCodeSession.id,
  };
}

export async function getAvailableModelsAction() {
  await requireUserId();
  return listAvailableModels();
}

export async function getDefaultModelAction(): Promise<ModelRef | undefined> {
  await requireUserId();
  return (await getDefaultModelV2()) ?? (await getDefaultModelV1());
}

export async function getResearchStatus(sessionId: string) {
  const userId = await requireUserId();
  const session = await db.searchSession.findFirst({
    where: { id: sessionId, userId },
    include: { results: true },
  });

  if (!session) {
    throw new Error("Research session not found");
  }

  return {
    id: session.id,
    status: session.status,
    results: session.results,
    error: session.error || null,
    createdAt: session.createdAt,
    completedAt: session.completedAt,
  };
}
