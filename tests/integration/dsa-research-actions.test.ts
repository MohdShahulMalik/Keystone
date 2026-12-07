// Intent: startResearch in DSA mode must (a) validate a goal instead of
// job fields, (b) build the prompt from the candidate context (catalog
// problems minus solved), (c) send the DSA system prompt, (d) register the
// hub ctx in dsa mode, and (e) persist DSA preferences/title. Job mode
// keeps its previous behaviour. Practice actions (add/log) must write the
// right rows with the SRS due date.
import { beforeEach, describe, expect, mock, test } from "bun:test";

const TEST_USER_ID = "user-1";
mock.module("@/lib/session-guard", () => ({
  requireUserId: mock(async () => TEST_USER_ID),
  getSessionUserId: mock(async () => TEST_USER_ID),
}));

const sentPrompts: Array<{
  sessionId: string;
  prompt: string;
  systemPrompt?: string;
}> = [];
mock.module("@/lib/opencode/server", () => ({
  createResearchSession: mock(async () => ({ id: "oc-session-1" })),
  deleteResearchSession: mock(async () => {}),
  getDefaultModelV1: mock(async () => undefined),
  getDefaultModelV2: mock(async () => undefined),
  listAvailableModels: mock(async () => []),
  sendResearchPrompt: mock(
    async (
      sessionId: string,
      prompt: string,
      _model: unknown,
      systemPrompt?: string,
    ) => {
      sentPrompts.push({ sessionId, prompt, systemPrompt });
      return {};
    },
  ),
}));

const hubRegistrations: Array<{ mode?: string }> = [];
mock.module("@/lib/research/event-hub", () => ({
  ensureStarted: mock(async () => {}),
  register: mock(
    async (_db: string, _oc: string, _user: string, mode?: string) => {
      hubRegistrations.push({ mode });
    },
  ),
}));

import { addDsaProblemToPractice, logDsaAttempt } from "@/app/actions/leetcode";
import { startResearch } from "@/app/actions/research";
import { db } from "@/lib/db";

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected a defined test value");
  return value;
}

const CATALOG = [
  {
    titleSlug: "climbing-stairs",
    frontendId: "70",
    title: "Climbing Stairs",
    difficulty: "Easy",
    topicTags: [{ name: "Dynamic Programming", slug: "dynamic-programming" }],
    isPaidOnly: false,
    acRate: 0.51,
  },
  {
    titleSlug: "coin-change",
    frontendId: "322",
    title: "Coin Change",
    difficulty: "Medium",
    topicTags: [{ name: "Dynamic Programming", slug: "dynamic-programming" }],
    isPaidOnly: false,
    acRate: 0.44,
  },
  {
    titleSlug: "two-sum",
    frontendId: "1",
    title: "Two Sum",
    difficulty: "Easy",
    topicTags: [{ name: "Array", slug: "array" }],
    isPaidOnly: false,
    acRate: 0.54,
  },
];

interface CreatedSession {
  data: {
    mode: string;
    title: string;
    preferences: Record<string, unknown>;
    query: string;
  };
}

let createdSessions: CreatedSession[] = [];

function stubDb() {
  const d = db as unknown as Record<string, Record<string, unknown>>;
  d.searchSession = {
    count: mock(async () => 0),
    create: mock(async (args: unknown) => {
      createdSessions.push(args as CreatedSession);
      return { id: "db-session-1" };
    }),
    update: mock(async () => ({})),
    findUnique: mock(async () => ({ preferences: {} })),
  };
  d.leetCodeAccount = {
    findUnique: mock(async () => ({
      username: "maxum",
      isPremium: false,
      tagStatsJson: {
        advanced: [],
        intermediate: [{ tagName: "Dynamic Programming", problemsSolved: 2 }],
        fundamental: [{ tagName: "Array", problemsSolved: 20 }],
      },
      profileJson: null,
      encryptedSession: null,
      encryptedCsrf: null,
      encryptedCfClearance: null,
    })),
  };
  d.dsaUserProblem = {
    findMany: mock(async () => [
      { problem: { titleSlug: "two-sum", difficulty: "Easy" } },
    ]),
    findUnique: mock(async () => null),
    create: mock(async () => ({})),
    upsert: mock(async () => ({})),
    update: mock(async () => ({})),
  };
  d.dsaProblem = {
    findMany: mock(async () => CATALOG),
    findUnique: mock(async () => ({ id: "prob-70" })),
    count: mock(async () => CATALOG.length),
  };
  d.dsaReview = {
    findMany: mock(async () => []),
    findUnique: mock(async () => null),
    upsert: mock(async () => ({})),
  };
  d.dsaCompanyProblem = {
    findMany: mock(async () => [{ problem: { titleSlug: "coin-change" } }]),
  };
  d.dsaAttempt = { create: mock(async () => ({})) };
  d.dsaRecommendation = { updateMany: mock(async () => ({ count: 1 })) };
  d.resume = { findFirst: mock(async () => null) };
}

async function flushTicks(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

beforeEach(() => {
  sentPrompts.length = 0;
  hubRegistrations.length = 0;
  createdSessions = [];
  stubDb();
});

describe("startResearch DSA mode", () => {
  test("builds a DSA prompt from the candidate pool and sends the DSA system prompt", async () => {
    const result = await startResearch({
      mode: "dsa",
      goal: "Get good at DP for Amazon interviews",
      targetCompany: "Amazon",
      weeks: 4,
      hoursPerWeek: 8,
      focusTags: ["Dynamic Programming"],
      model: { providerID: "opencode", id: "glm-5.3-flash-free" },
      modelLabel: "GLM",
    });
    await flushTicks();

    expect(result.sessionId).toBe("db-session-1");
    expect(createdSessions.length).toBe(1);
    const created = must(createdSessions[0]);
    expect(created.data.mode).toBe("dsa");
    expect(created.data.title).toContain("Get good at DP");
    expect(created.data.preferences.goal).toBe(
      "Get good at DP for Amazon interviews",
    );

    expect(sentPrompts.length).toBe(1);
    const sent = must(sentPrompts[0]);
    expect(sent.systemPrompt).toContain("DSA_PLAN_JSON:");
    expect(sent.prompt).toContain("climbing-stairs");
    // coin-change is a company-mapped candidate and must be in the pool
    expect(sent.prompt).toContain("coin-change");
    // two-sum is solved, so it must not be offered as a new problem
    expect(sent.prompt).not.toContain("two-sum |");
    expect(sent.prompt).toContain("pick between");
    expect(sent.prompt).toContain("Estimated level:");

    expect(hubRegistrations).toEqual([{ mode: "dsa" }]);
  });

  test("rejects a DSA start without a goal", async () => {
    await expect(startResearch({ mode: "dsa", goal: "  " })).rejects.toThrow(
      "A DSA goal is required",
    );
    expect(createdSessions.length).toBe(0);
  });

  test("job mode still validates job fields and uses the job prompt", async () => {
    await expect(
      startResearch({
        mode: "job",
        jobTypes: [],
        countries: ["USA"],
        skills: ["Rust"],
      }),
    ).rejects.toThrow("At least one job type is required");

    const result = await startResearch({
      mode: "job",
      jobTypes: ["Remote"],
      countries: ["USA"],
      skills: ["Rust"],
    });
    await flushTicks();
    expect(result.sessionId).toBe("db-session-1");
    expect(must(createdSessions[createdSessions.length - 1]).data.mode).toBe(
      "job",
    );
    expect(must(sentPrompts[sentPrompts.length - 1]).prompt).toContain(
      "JOB_JSON",
    );
    expect(hubRegistrations[hubRegistrations.length - 1]).toEqual({
      mode: "job",
    });
  });
});

describe("DSA practice actions", () => {
  test("addDsaProblemToPractice creates an in-progress problem and a due-now review", async () => {
    const res = await addDsaProblemToPractice("climbing-stairs");
    expect(res.ok).toBe(true);
    const d = db as unknown as Record<
      string,
      Record<string, { mock: { calls: unknown[][] } }>
    >;
    const reviewUpserts = d.dsaReview.upsert.mock.calls;
    expect(reviewUpserts.length).toBe(1);
    const create = (must(reviewUpserts[0])[0] as { create: { dueAt: Date } })
      .create;
    expect(Math.abs(create.dueAt.getTime() - Date.now())).toBeLessThan(10_000);
    const recUpdates = d.dsaRecommendation.updateMany.mock.calls;
    expect(
      (must(recUpdates[0])[0] as { data: { status: string } }).data.status,
    ).toBe("IN_PRACTICE");
  });

  test("logDsaAttempt GOOD marks solved and schedules in 1 day", async () => {
    const before = Date.now();
    const res = await logDsaAttempt({
      problemId: "prob-70",
      rating: "GOOD",
      minutes: 20,
    });
    const d = db as unknown as Record<
      string,
      Record<string, { mock: { calls: unknown[][] } }>
    >;
    const attemptCreate = must(must(d.dsaAttempt.create.mock.calls[0])[0]) as {
      data: { rating: string; minutes: number };
    };
    expect(attemptCreate.data.rating).toBe("GOOD");
    expect(attemptCreate.data.minutes).toBe(20);

    const upsert = must(must(d.dsaUserProblem.upsert.mock.calls[0])[0]) as {
      create: { status: string; solvedAt: Date };
      update: { status: string };
    };
    expect(upsert.create.status).toBe("SOLVED");
    expect(upsert.update.status).toBe("SOLVED");

    const reviewUpsert = must(must(d.dsaReview.upsert.mock.calls[0])[0]) as {
      create: { dueAt: Date; intervalDays: number };
    };
    expect(reviewUpsert.create.intervalDays).toBe(1);
    const dueDelta = reviewUpsert.create.dueAt.getTime() - before;
    expect(dueDelta).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(res.nextDueAt).toBe(reviewUpsert.create.dueAt.toISOString());
  });

  test("logDsaAttempt rejects unknown ratings", async () => {
    await expect(
      logDsaAttempt({ problemId: "prob-70", rating: "MEH" }),
    ).rejects.toThrow();
  });
});
