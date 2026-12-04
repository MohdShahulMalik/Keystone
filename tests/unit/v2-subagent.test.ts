// OpenCode v2 subagent semantics: subagents run in the BACKGROUND.
//   - `subagent` tool success = child scheduled, NOT finished
//   - child session id arrives via session.tool.progress / session.tool.success
//     metadata (key `sessionID`), not on session.tool.called
//   - parent `session.execution.succeeded` fires after EVERY execution, incl.
//     right after subagents are scheduled; completion requires no active
//     subagents
//   - subagent completion = child session.execution.succeeded / session.idle /
//     parent `<background-result kind="subagent">` inbox message
//   - on v2 child events flow on the global stream under the child session id
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { db } from "@/lib/db";
import {
  createToolState,
  normalizeV2Event,
} from "@/lib/opencode/v2-event-bridge";
import { createStreamCtx, handleHubEvent } from "@/lib/research/stream";

const PARENT = "ses_parent";
const CHILD = "ses_child";
const CALL = "call_task1";

function eventsOf(sent: string[]) {
  return sent.map((s) => s.split("\n")[0].replace("event: ", ""));
}
function dataOf(sent: string[], name: string) {
  return sent
    .filter((s) => s.startsWith(`event: ${name}\n`))
    .map((s) => JSON.parse(s.split("\n")[1].replace("data: ", "")));
}

beforeEach(() => {
  (db as unknown as Record<string, unknown>).subagentSession = {
    upsert: mock(async () => ({})),
    update: mock(async () => ({})),
  };
  (db as unknown as Record<string, unknown>).searchSession = {
    findUnique: mock(async () => ({ status: "running" })),
    update: mock(async () => ({})),
  };
  (db as unknown as Record<string, unknown>).searchResult = {
    count: mock(async () => 0),
    create: mock(async () => ({})),
  };
  (db as unknown as Record<string, unknown>).jobListing = {
    findMany: mock(async () => []),
    createMany: mock(async () => ({})),
  };
  (db as unknown as Record<string, unknown>).researchSegment = {
    create: mock(async () => ({})),
    update: mock(async () => ({})),
  };
  (db as unknown as Record<string, unknown>).subagentSegment = {
    create: mock(async () => ({})),
    update: mock(async () => ({})),
  };
});

/** Raw OpenCode v2 wire event. */
function v2(type: string, data: Record<string, unknown>) {
  return { id: `evt_${Math.random()}`, created: 1, type, data };
}

/** Run a raw v2 event through the bridge + hub into a fresh collector. */
async function pipe(
  ctx: ReturnType<typeof createStreamCtx>,
  raw: unknown,
  toolState = createToolState(),
) {
  const mapped = normalizeV2Event(raw, toolState);
  if (mapped != null) await handleHubEvent(ctx, mapped as never);
}

describe("OpenCode v2 background subagents", () => {
  test("subagent tool success schedules but does NOT complete; parent not done until child finishes", async () => {
    const sent: string[] = [];
    const ctx = createStreamCtx(PARENT, "db-1", "user-1", (t) => sent.push(t));
    const ts = createToolState();

    // task/subagent tool called on parent
    await pipe(
      ctx,
      v2("session.tool.input.started", {
        sessionID: PARENT,
        assistantMessageID: "m1",
        id: CALL,
        name: "subagent",
      }),
      ts,
    );
    await pipe(
      ctx,
      v2("session.tool.input.ended", {
        sessionID: PARENT,
        assistantMessageID: "m1",
        id: CALL,
        text: JSON.stringify({
          agent: "general",
          description: "Say hello test",
          prompt: "hi",
        }),
      }),
      ts,
    );
    await pipe(
      ctx,
      v2("session.tool.called", {
        sessionID: PARENT,
        assistantMessageID: "m1",
        id: CALL,
        input: {
          agent: "general",
          description: "Say hello test",
          prompt: "hi",
        },
        executed: false,
      }),
      ts,
    );
    // child session created (v2 links parent/child)
    await pipe(
      ctx,
      v2("session.created", {
        sessionID: CHILD,
        parentID: PARENT,
        title: "Say hello test",
        agent: "general",
      }),
      ts,
    );
    // child id delivered here on v2
    await pipe(
      ctx,
      v2("session.tool.progress", {
        sessionID: PARENT,
        assistantMessageID: "m1",
        id: CALL,
        metadata: { sessionID: CHILD, status: "running" },
      }),
      ts,
    );
    // tool SUCCESS = scheduled, not completed
    await pipe(
      ctx,
      v2("session.tool.success", {
        sessionID: PARENT,
        assistantMessageID: "m1",
        id: CALL,
        content: [{ type: "text", text: "working in background" }],
        metadata: { sessionID: CHILD, status: "running", truncated: false },
        executed: false,
      }),
      ts,
    );

    // subagent.started emitted once, with real info
    const started = dataOf(sent, "subagent.started");
    expect(started.length).toBe(1);
    expect(started[0].childSessionId).toBe(CHILD);
    expect(started[0].id).toBe(CALL);
    expect(started[0].title).toBe("Say hello test");
    expect(started[0].subagentType).toBe("general");
    // NOT completed yet
    expect(eventsOf(sent)).not.toContain("subagent.completed");
    // child session events routed (registered)
    expect(ctx.childSessions.has(CHILD)).toBe(true);
    expect(ctx.activeSubagents.has(CHILD)).toBe(true);

    // parent's first execution ends right after scheduling subagent…
    await pipe(
      ctx,
      v2("session.execution.succeeded", { sessionID: PARENT }),
      ts,
    );
    // …but UI must NOT be told it's done, and DB not completed
    expect(eventsOf(sent)).not.toContain("done");
    const complete = db.searchSession.update as unknown as ReturnType<
      typeof mock
    >;
    expect(
      complete.mock.calls.some(
        (c) =>
          (c[0] as { data?: { status?: string } }).data?.status === "completed",
      ),
    ).toBe(false);

    // child works in background; child tool events arrive under child id
    await pipe(
      ctx,
      v2("session.tool.input.started", {
        sessionID: CHILD,
        assistantMessageID: "cm",
        id: "c1",
        name: "webfetch",
      }),
      ts,
    );
    await pipe(
      ctx,
      v2("session.tool.called", {
        sessionID: CHILD,
        assistantMessageID: "cm",
        id: "c1",
        input: { url: "https://example.com" },
      }),
      ts,
    );
    // child finishes its work in background
    await pipe(
      ctx,
      v2("session.execution.succeeded", { sessionID: CHILD }),
      ts,
    );

    // subagent completed exactly once
    expect(dataOf(sent, "subagent.completed").length).toBe(1);
    expect(dataOf(sent, "subagent.completed")[0].childSessionId).toBe(CHILD);
    expect(ctx.activeSubagents.has(CHILD)).toBe(false);
    // still not "done": parent hasn't re-run its final turn yet
    expect(eventsOf(sent)).not.toContain("done");

    // parent notified + re-woken, then ends its second execution
    await pipe(
      ctx,
      v2("session.inbox.enqueued", {
        sessionID: PARENT,
        inboxID: "msg2",
        item: {
          type: "synthetic",
          payload: {
            text: `<background-result kind="subagent" sessionID="${CHILD}" state="completed" description="Say hello test">\nhello\n</background-result>`,
            description: "Say hello test",
            metadata: {
              source: "subagent",
              childID: CHILD,
              agent: "General",
              state: "completed",
            },
          },
          delivery: "steer",
        },
      }),
      ts,
    );
    await pipe(ctx, v2("session.execution.started", { sessionID: PARENT }), ts);
    await pipe(
      ctx,
      v2("session.execution.succeeded", { sessionID: PARENT }),
      ts,
    );

    // NOW done + completed
    expect(eventsOf(sent)).toContain("done");
    expect(eventsOf(sent)).toContain("message.completed");
    expect(dataOf(sent, "subagent.completed").length).toBe(1); // not re-emitted
    expect(
      (
        db.searchSession.update as unknown as ReturnType<typeof mock>
      ).mock.calls.some(
        (c) =>
          (c[0] as { data?: { status?: string } }).data?.status === "completed",
      ),
    ).toBe(true);
  });

  test("child session.idle also completes a v2 subagent", async () => {
    const sent: string[] = [];
    const ctx = createStreamCtx(PARENT, "db-1", "user-1", (t) => sent.push(t));
    const ts = createToolState();
    await pipe(
      ctx,
      v2("session.tool.input.started", {
        sessionID: PARENT,
        assistantMessageID: "m",
        id: CALL,
        name: "subagent",
      }),
      ts,
    );
    await pipe(
      ctx,
      v2("session.tool.called", {
        sessionID: PARENT,
        assistantMessageID: "m",
        id: CALL,
        input: { agent: "general", description: "x", prompt: "y" },
      }),
      ts,
    );
    await pipe(
      ctx,
      v2("session.tool.progress", {
        sessionID: PARENT,
        assistantMessageID: "m",
        id: CALL,
        metadata: { sessionID: CHILD, status: "running" },
      }),
      ts,
    );
    await pipe(ctx, v2("session.idle", { sessionID: CHILD }), ts);
    expect(eventsOf(sent)).toContain("subagent.completed");
    expect(ctx.activeSubagents.size).toBe(0);
  });

  test("v1 `task` tool still completes subagent on task-tool completion (no __v2)", async () => {
    const sent: string[] = [];
    const ctx = createStreamCtx(PARENT, "db-1", "user-1", (t) => sent.push(t));
    const part = {
      id: "task-1",
      sessionID: PARENT,
      messageID: "m",
      type: "tool",
      tool: "task",
      state: {
        status: "running",
        title: "Search",
        input: { description: "Rust jobs", subagent_type: "explore" },
        metadata: { sessionId: "child-v1" },
        time: { start: 1 },
      },
    } as never;
    await handleHubEvent(ctx, {
      type: "message.part.updated",
      properties: { part, delta: undefined },
    } as never);
    expect(eventsOf(sent)).toContain("subagent.started");

    await handleHubEvent(ctx, {
      type: "message.part.updated",
      properties: {
        part: {
          ...(part as object),
          state: {
            status: "completed",
            input: { description: "Rust jobs", subagent_type: "explore" },
            title: "Search",
            output: "done",
            metadata: { sessionId: "child-v1" },
            time: { start: 1, end: 2 },
          },
        },
        delta: undefined,
      },
    } as never);
    expect(eventsOf(sent)).toContain("subagent.completed");
  });
});
