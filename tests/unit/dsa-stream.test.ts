// Intent: DSA_PLAN_JSON / DSA_PROBLEM_JSON lines must behave exactly like
// JOB_JSON lines: stripped from the narrative, reassembled across chunk
// splits, deduped (one plan, unique slugs), main-agent only, and persisted
// through persist-dsa with unknown slugs dropped.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { db } from "@/lib/db";
import {
  createStreamCtx,
  flushPendingJobs,
  handleHubEvent,
  handlePartDelta,
  type StreamCtx,
} from "@/lib/research/stream";

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected a defined test value");
  return value;
}

const PARENT = "opencode-parent-1";

function makeCtx() {
  const sent: string[] = [];
  const ctx = createStreamCtx(
    PARENT,
    "db-dsa-1",
    "user-1",
    (t) => sent.push(t),
    "dsa",
  );
  ctx.persist = async () => {};
  ctx.persistToolUpdate = async () => {};
  return { ctx, sent };
}

function events(sent: string[], name: string) {
  return sent
    .filter((s) => s.startsWith(`event: ${name}`))
    .map((s) => JSON.parse(s.split("\n")[1].replace("data: ", "")));
}

function feed(ctx: StreamCtx, delta: string) {
  ctx.parts.set("p1", { sessionId: PARENT, type: "text" });
  handlePartDelta(ctx, {
    sessionID: PARENT,
    messageID: "m",
    partID: "p1",
    field: "text",
    delta,
  });
}

const PLAN = `DSA_PLAN_JSON: {"goal":"Get good at DP","targetCompany":"Amazon","totalProblems":2,"weeks":4,"hoursPerWeek":8,"difficultyMix":{"Easy":1,"Medium":1,"Hard":0},"focusTags":["Dynamic Programming"],"countRationale":"8h x 4 weeks fits about 24 slots.","planRationale":"Easy DP first, then climb."}\n`;
const PROBLEM_1 = `DSA_PROBLEM_JSON: {"title":"Climbing Stairs","titleSlug":"climbing-stairs","frontendId":"70","difficulty":"Easy","topicTags":["Dynamic Programming"],"kind":"new","reason":"Classic 1-D DP entry point.","priority":1,"estimatedMinutes":15}\n`;
const PROBLEM_DUP = `DSA_PROBLEM_JSON: {"title":"Climbing Stairs Again","titleSlug":"climbing-stairs","difficulty":"Easy","reason":"duplicate slug","priority":2}\n`;
const PROBLEM_2 = `DSA_PROBLEM_JSON: {"title":"Coin Change","titleSlug":"coin-change","frontendId":"322","difficulty":"Medium","topicTags":["Dynamic Programming"],"kind":"review","reason":"Due for review.","priority":2,"estimatedMinutes":35,"reviewDueAt":"2026-12-01"}\n`;
const UNKNOWN_SLUG = `DSA_PROBLEM_JSON: {"title":"Made Up","titleSlug":"made-up-problem","reason":"hallucinated","priority":3}\n`;

beforeEach(() => {
  (db as unknown as Record<string, unknown>).searchResult = {
    create: mock(async () => ({})),
  };
  (db as unknown as Record<string, unknown>).searchSession = {
    findUnique: mock(async () => ({ preferences: { goal: "Get good at DP" } })),
  };
  (db as unknown as Record<string, unknown>).dsaProblem = {
    findUnique: mock(async (args: { where: { titleSlug: string } }) =>
      args.where.titleSlug === "made-up-problem"
        ? null
        : { id: `prob-${args.where.titleSlug}` },
    ),
  };
  (db as unknown as Record<string, unknown>).dsaPlan = {
    findUnique: mock(async () => ({ id: "plan-1" })),
    upsert: mock(async () => ({ id: "plan-1" })),
    create: mock(async () => ({ id: "plan-1" })),
  };
  (db as unknown as Record<string, unknown>).dsaRecommendation = {
    upsert: mock(async () => ({})),
  };
});

describe("DSA_JSON line handling", () => {
  test("emits plan + problems and strips the lines from narrative", async () => {
    const { ctx, sent } = makeCtx();
    feed(ctx, `Planning now.\n${PLAN}${PROBLEM_1}${PROBLEM_2}Done.\n`);
    await Promise.allSettled(ctx.dsaPersistPending);

    const plans = events(sent, "dsa.plan");
    expect(plans.length).toBe(1);
    expect(plans[0]).toMatchObject({
      goal: "Get good at DP",
      targetCompany: "Amazon",
      totalProblems: 2,
    });
    expect(plans[0].countRationale).toContain("8h x 4 weeks");

    const problems = events(sent, "dsa.problem");
    expect(problems.length).toBe(2);
    expect(problems[0]).toMatchObject({
      titleSlug: "climbing-stairs",
      difficulty: "Easy",
      kind: "new",
    });
    expect(problems[0].url).toBe(
      "https://leetcode.com/problems/climbing-stairs/",
    );
    expect(problems[1]).toMatchObject({
      titleSlug: "coin-change",
      kind: "review",
    });
    expect(problems[0].seq).toBeLessThan(problems[1].seq);

    const narrative = ctx.openSegments.get(PARENT)?.text ?? "";
    expect(narrative).toContain("Planning now.");
    expect(narrative).toContain("Done.");
    expect(narrative).not.toContain("DSA_PROBLEM_JSON");
    expect(narrative).not.toContain("DSA_PLAN_JSON");
  });

  test("reassembles a DSA_PROBLEM_JSON line split across chunks", async () => {
    const { ctx, sent } = makeCtx();
    const full = PROBLEM_1;
    const cut = full.indexOf("DSA_PROBLEM");
    feed(ctx, full.slice(0, cut + 4)); // "...DSA_"
    feed(ctx, full.slice(cut + 4, cut + 20)); // mid-prefix
    feed(ctx, full.slice(cut + 20)); // rest incl. newline
    const problems = events(sent, "dsa.problem");
    expect(problems.length).toBe(1);
    expect(problems[0].titleSlug).toBe("climbing-stairs");
  });

  test("dedupes by slug and keeps only the first plan", async () => {
    const { ctx, sent } = makeCtx();
    feed(ctx, `${PLAN}${PLAN}${PROBLEM_1}${PROBLEM_DUP}${PROBLEM_2}`);
    expect(events(sent, "dsa.plan").length).toBe(1);
    expect(events(sent, "dsa.problem").length).toBe(2);
  });

  test("flushes a buffered line with no trailing newline", async () => {
    const { ctx, sent } = makeCtx();
    feed(ctx, PROBLEM_1.trimEnd());
    expect(events(sent, "dsa.problem").length).toBe(0);
    flushPendingJobs(ctx);
    const problems = events(sent, "dsa.problem");
    expect(problems.length).toBe(1);
    expect(problems[0].titleSlug).toBe("climbing-stairs");
  });

  test("ignores malformed DSA lines without poisoning the stream", async () => {
    const { ctx, sent } = makeCtx();
    feed(
      ctx,
      `DSA_PROBLEM_JSON: not-json\nDSA_PROBLEM_JSON: {"titleSlug":"missing title"}\n${PROBLEM_1}`,
    );
    const problems = events(sent, "dsa.problem");
    expect(problems.length).toBe(1);
    expect(ctx.openSegments.get(PARENT)?.text ?? "").not.toContain(
      "DSA_PROBLEM_JSON",
    );
  });

  test("persists known problems and drops unknown slugs before DB write", async () => {
    const { ctx } = makeCtx();
    feed(ctx, `${PLAN}${PROBLEM_1}${UNKNOWN_SLUG}`);
    await Promise.allSettled(ctx.dsaPersistPending);

    const recommendationUpserts = (
      db.dsaRecommendation.upsert as ReturnType<typeof mock>
    ).mock.calls;
    // unknown slug never reaches the upsert
    expect(recommendationUpserts.length).toBe(1);
    const searchCreates = (db.searchResult.create as ReturnType<typeof mock>)
      .mock.calls;
    const kinds = searchCreates.map(
      (c) => (c[0] as { data: { kind: string } }).data.kind,
    );
    expect(kinds).toContain("DSA_PLAN");
    expect(kinds).toContain("DSA_PROBLEM");
    expect(kinds.filter((k) => k === "DSA_PROBLEM").length).toBe(1);
  });

  test("job-mode ctx ignores DSA lines (passes them to narrative)", async () => {
    const sent: string[] = [];
    const ctx = createStreamCtx(PARENT, "db-job", "user-1", (t) =>
      sent.push(t),
    );
    ctx.persist = async () => {};
    ctx.persistToolUpdate = async () => {};
    ctx.parts.set("p1", { sessionId: PARENT, type: "text" });
    handlePartDelta(ctx, {
      sessionID: PARENT,
      messageID: "m",
      partID: "p1",
      field: "text",
      delta: PROBLEM_1,
    });
    expect(events(sent, "dsa.problem").length).toBe(0);
  });

  test("session.idle completes the session only after DSA persists land", async () => {
    const sessionUpdates: Array<{ data: Record<string, unknown> }> = [];
    (db as unknown as Record<string, unknown>).searchSession = {
      findUnique: mock(async () => ({ status: "running" })),
      update: mock(async (args: { data: Record<string, unknown> }) => {
        sessionUpdates.push(args);
        return {};
      }),
    };
    (db as unknown as Record<string, unknown>).searchResult = {
      create: mock(async () => ({})),
      count: mock(async () => 2), // plan excluded by the kind filter in prod code
    };

    const { ctx, sent } = makeCtx();
    feed(ctx, `${PLAN}${PROBLEM_1}${PROBLEM_2}`);
    await handleHubEvent(ctx, {
      type: "session.idle",
      properties: { sessionID: PARENT },
    } as never);

    expect(sent.join("")).toContain("event: done");
    const completed = sessionUpdates.find((u) => u.data.status === "completed");
    expect(completed).toBeTruthy();
    expect(must(completed).data.resultCount).toBe(2);
  });
});
