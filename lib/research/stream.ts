import type {
  Event,
  Part,
  ReasoningPart,
  TextPart,
  ToolPart,
  ToolStateCompleted,
  ToolStateError,
  ToolStateRunning,
} from "@opencode-ai/sdk";
import { db } from "@/lib/db";
import type { StreamedJob } from "./job-schema";

export function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export interface PartDeltaProperties {
  sessionID: string;
  messageID: string;
  partID: string;
  field: string;
  delta: string;
}

export type StreamEvent =
  | Event
  | { type: "message.part.delta"; properties: PartDeltaProperties };

export type SegmentKind = "text" | "thinking" | "tool";

export interface StreamCtx {
  sessionId: string; // opencode parent session id
  dbSessionId: string; // SearchSession.id for FK
  userId: string; // owner of the SearchSession — used for JobListing writes
  childSessions: Map<string, string>; // childSessionId (opencode) -> parentToolId (task tool id)
  buffers: { chunk: string; thinking: string };
  parts: Map<string, { sessionId: string; type: string }>; // partId -> {sessionId, type: "text" | "reasoning" | "tool"}
  pendingDeltas: Map<string, string[]>; // partId -> delta[] queued before part type known
  emittedTools: Set<string>; // toolId set already sent as tool.started
  send: (text: string) => void;
  openSegments: Map<
    string,
    { kind: SegmentKind; text: string; toolId?: string }
  >; // sessionId (opencode) -> coalesced segment buffer
  seq: Map<string, number>; // sessionId (opencode) -> last seq written
  lastSent: Map<string, number>; // sessionId -> index already sent via flush
  pendingTools: Map<string, { sessionID: string; seq: number; text: string }>; // toolId -> pending running tool for in-place update
  // subagent (child session) lifecycle
  activeSubagents: Set<string>; // childSessionIds currently running
  completedSubagents: Set<string>; // childSessionIds already reported completed
  emittedSubagents: Set<string>; // childSessionIds already announced via subagent.started
  // incremental job streaming
  jobBuffers: Map<string, string>; // sessionID -> incomplete tail for JOB_JSON line
  jobSeq: Map<string, number>; // sessionID -> monotonic seq for jobs
  emittedJobKeys: Set<string>; // dedup key: title|company|url
  // queued DB persist via lib/research/persist-jobs.ts bulkCreateJobsFromResearch
  jobPersistQueue: Map<string, StreamedJob[]>;
  jobPersistTimers: Map<string, ReturnType<typeof setTimeout>>;
  // consecutive flush failures per dbSessionId (bounded retry / dead-letter)
  jobPersistAttempts: Map<string, number>;
  // in-flight flush guard per dbSessionId (no overlapping take-drain-requeue)
  jobPersistInflight: Set<string>;
  persist: (
    sessionId: string,
    kind: SegmentKind,
    text: string,
    toolId?: string,
    timeTaken?: string,
  ) => Promise<void>;
  persistToolUpdate: (
    sessionId: string,
    seq: number,
    text: string,
    toolId: string,
    timeTaken?: string,
  ) => Promise<void>;
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m > 0) return `${m}m ${s % 60}s`;
  if (s > 0) return `${s}s`;
  return `${ms}ms`;
}

function toTitleCase(tool: string): string {
  return tool.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function webfetchDisplayText(part: ToolPart): string {
  if (part.tool === "webfetch") {
    const url = (part.state as ToolStateRunning).input?.url as
      | string
      | undefined;
    const name = toTitleCase(part.tool);
    if (url) return `${name} ↳ ${url}`;
    return name;
  }
  const state: unknown = part.state;
  if (
    state &&
    typeof state === "object" &&
    "title" in (state as Record<string, unknown>)
  ) {
    const t = (state as { title?: string }).title;
    if (t) return t;
  }
  return toTitleCase(part.tool);
}

function getOrCreateOpenSegment(
  ctx: StreamCtx,
  sessionID: string,
  kind: SegmentKind,
  toolId?: string,
) {
  const existing = ctx.openSegments.get(sessionID);
  if (existing && existing.kind === kind && existing.toolId === toolId)
    return existing;
  const next = { kind, text: "", toolId };
  ctx.openSegments.set(sessionID, next);
  return next;
}

function _emitChildSegment(
  ctx: StreamCtx,
  buf: { kind: SegmentKind; text: string; toolId?: string },
  sessionID: string,
  seq: number,
) {
  if (buf.kind === "thinking") {
    ctx.send(
      sse("subagent.thinking", {
        id: sessionID,
        childSessionId: sessionID,
        text: buf.text,
        done: true,
        seq,
      }),
    );
  } else {
    ctx.send(
      sse("subagent.chunk", {
        id: sessionID,
        childSessionId: sessionID,
        text: buf.text,
        seq,
      }),
    );
  }
}

function _emitParentSegment(
  ctx: StreamCtx,
  buf: { kind: SegmentKind; text: string; toolId?: string },
  sessionID: string,
  seq: number,
) {
  if (buf.kind === "thinking") {
    ctx.send(sse("thinking", { text: buf.text, done: true, seq }));
  } else {
    ctx.send(sse("chunk", { text: buf.text, seq, id: sessionID }));
  }
}

async function commitOpenSegment(ctx: StreamCtx, sessionID: string) {
  const buf = ctx.openSegments.get(sessionID);
  if (!buf || !buf.text) return;
  // Snapshot + detach synchronously BEFORE any await so the 100ms
  // interval flush() can never resend the same tail (duplicate "chunk").
  const { kind, toolId, text } = buf;
  const isChild = ctx.childSessions.has(sessionID);
  const last = ctx.lastSent.get(sessionID) ?? 0;
  if (text.length > last) {
    const delta = text.slice(last);
    if (kind === "thinking") {
      if (isChild)
        ctx.send(
          sse("subagent.thinking", {
            id: sessionID,
            childSessionId: sessionID,
            text: delta,
            done: false,
            seq: ctx.seq.get(sessionID) ?? 0,
          }),
        );
      else
        ctx.send(
          sse("thinking", {
            text: delta,
            done: false,
            seq: ctx.seq.get(sessionID) ?? 0,
          }),
        );
    } else if (kind === "text") {
      if (isChild)
        ctx.send(
          sse("subagent.chunk", {
            id: sessionID,
            childSessionId: sessionID,
            text: delta,
            seq: ctx.seq.get(sessionID) ?? 0,
          }),
        );
      else
        ctx.send(
          sse("chunk", {
            text: delta,
            seq: ctx.seq.get(sessionID) ?? 0,
            id: sessionID,
          }),
        );
    }
  }
  const seq = (ctx.seq.get(sessionID) ?? 0) + 1;
  ctx.seq.set(sessionID, seq);
  if (kind === "thinking") {
    if (isChild)
      ctx.send(
        sse("subagent.thinking", {
          id: sessionID,
          childSessionId: sessionID,
          text: "",
          done: true,
          seq,
        }),
      );
    else ctx.send(sse("thinking", { text: "", done: true, seq }));
  }
  ctx.openSegments.delete(sessionID);
  ctx.lastSent.delete(sessionID);
  try {
    await ctx.persist(sessionID, kind, text, toolId, undefined);
  } catch (error) {
    console.error("[research] persist segment failed", {
      sessionID,
      kind,
      seq,
      error,
    });
  }
}

function appendToOpenSegment(
  ctx: StreamCtx,
  sessionID: string,
  kind: SegmentKind,
  delta: string,
  toolId?: string,
) {
  const seg = getOrCreateOpenSegment(ctx, sessionID, kind, toolId);
  seg.text += delta;
}

const JOB_PREFIX = "JOB_JSON:";
const JOB_PREFIX_TRIMMED = JOB_PREFIX; // we check trimmedStart

function makeJobKey(job: {
  title: string;
  company: string;
  url?: string | null;
}): string {
  return `${job.title.toLowerCase().trim()}|${job.company.toLowerCase().trim()}|${(job.url ?? "").toLowerCase().trim()}`;
}

// ---- queued persist via lib/research/persist-jobs.ts (bulkCreateJobsFromResearch) ----
const JOB_PERSIST_BATCH_SIZE = 8;
const JOB_PERSIST_FLUSH_MS = 1200;
// Bounded retry: after this many consecutive failures the batch is
// dead-lettered (dropped) instead of requeued forever. Must be >5 so a
// short outage still retries, but <=10 so a sustained outage drains.
const JOB_PERSIST_MAX_ATTEMPTS = 5;

function getAttempts(ctx: StreamCtx, key: string): number {
  return ctx.jobPersistAttempts.get(key) ?? 0;
}

/** Normalize any rejection value (Error, ErrorEvent, string, DOMException…) into a loggable record. */
export function describePersistError(e: unknown): {
  name: string;
  message: string;
  code?: string;
  timeStamp?: unknown;
} {
  if (e instanceof ErrorEvent) {
    const ev = e as ErrorEvent & { code?: unknown; timeStamp?: unknown };
    return {
      name: "ErrorEvent",
      message:
        typeof (e as ErrorEvent).message === "string" &&
        (e as ErrorEvent).message
          ? (e as ErrorEvent).message
          : "DOM ErrorEvent (no message — likely Neon WS transient)",
      code: typeof ev.code === "string" ? ev.code : undefined,
      timeStamp: ev.timeStamp,
    };
  }
  if (e instanceof Error) {
    const withCode = e as Error & { code?: unknown };
    return {
      name: e.name || "Error",
      message: e.message,
      code: typeof withCode.code === "string" ? withCode.code : undefined,
    };
  }
  if (typeof e === "string") return { name: "StringThrow", message: e };
  try {
    return { name: "UnknownThrow", message: JSON.stringify(e) ?? String(e) };
  } catch {
    return { name: "UnknownThrow", message: String(e) };
  }
}

function enqueueJobForPersist(ctx: StreamCtx, job: StreamedJob) {
  const key = ctx.dbSessionId;
  const q = ctx.jobPersistQueue.get(key) ?? [];
  q.push(job);
  ctx.jobPersistQueue.set(key, q);

  if (q.length >= JOB_PERSIST_BATCH_SIZE) {
    void flushJobPersistQueue(ctx);
  } else {
    scheduleJobPersistFlush(ctx);
  }
}

function scheduleJobPersistFlush(ctx: StreamCtx) {
  const key = ctx.dbSessionId;
  if (ctx.jobPersistTimers.has(key)) return;
  const t = setTimeout(() => {
    ctx.jobPersistTimers.delete(key);
    void flushJobPersistQueue(ctx);
  }, JOB_PERSIST_FLUSH_MS);
  // allow process to exit even if timer pending
  if (typeof (t as unknown as { unref?: () => void }).unref === "function") {
    (t as unknown as { unref: () => void }).unref();
  }
  ctx.jobPersistTimers.set(key, t);
}

export async function flushJobPersistQueue(ctx: StreamCtx): Promise<boolean> {
  const key = ctx.dbSessionId;
  if (ctx.jobPersistInflight.has(key)) return false;
  const timer = ctx.jobPersistTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    ctx.jobPersistTimers.delete(key);
  }
  const batch = ctx.jobPersistQueue.get(key);
  if (!batch || batch.length === 0) return true;
  ctx.jobPersistInflight.add(key);
  ctx.jobPersistQueue.set(key, []);
  const toPersist = [...batch];
  const attempt = getAttempts(ctx, key) + 1;
  try {
    // dynamic import to avoid circular dep: stream.ts <-> lib/research/persist-jobs.ts
    let bulkCreateJobsFromResearch: (
      userId: string,
      jobs: StreamedJob[],
    ) => Promise<unknown>;
    try {
      ({ bulkCreateJobsFromResearch } = await import(
        "@/lib/research/persist-jobs"
      ));
    } catch (importError) {
      const d = describePersistError(importError);
      console.error("[research] flushJobPersistQueue failed", {
        dbSessionId: ctx.dbSessionId,
        userId: ctx.userId,
        batchSize: toPersist.length,
        attempt,
        source: "import",
        errorName: d.name,
        errorMessage: d.message,
        error: importError,
      });
      throw importError;
    }
    try {
      await bulkCreateJobsFromResearch(ctx.userId, toPersist);
    } catch (dbError) {
      const d = describePersistError(dbError);
      console.error("[research] flushJobPersistQueue failed", {
        dbSessionId: ctx.dbSessionId,
        userId: ctx.userId,
        batchSize: toPersist.length,
        attempt,
        source: "db",
        errorName: d.name,
        errorMessage: d.message,
        errorCode: d.code,
        error: dbError,
      });
      throw dbError;
    }
    ctx.jobPersistAttempts.set(key, 0);
    return true;
  } catch {
    // Bounded retry: requeue up to MAX, then dead-letter (drop) so a
    // transient hiccup retries but a sustained outage can't stall forever.
    if (attempt > JOB_PERSIST_MAX_ATTEMPTS) {
      const existing = ctx.jobPersistQueue.get(key) ?? [];
      // Drop the poisoned batch, keep jobs that arrived during the flush.
      ctx.jobPersistQueue.set(key, [...existing]);
      ctx.jobPersistAttempts.set(key, 0);
      console.error("[research] flushJobPersistQueue dead-lettered", {
        dbSessionId: ctx.dbSessionId,
        userId: ctx.userId,
        dropped: toPersist.length,
        remaining: existing.length,
      });
      return false;
    }
    ctx.jobPersistAttempts.set(key, attempt);
    // re-queue on failure (avoid loss) — prepend
    const existing = ctx.jobPersistQueue.get(key) ?? [];
    ctx.jobPersistQueue.set(key, [...toPersist, ...existing]);
    return false;
  } finally {
    ctx.jobPersistInflight.delete(key);
  }
}

export async function flushAllJobPersistQueues(
  ctx: StreamCtx,
): Promise<boolean> {
  return flushJobPersistQueue(ctx);
}

function tryEmitSingleJob(ctx: StreamCtx, sessionID: string, jsonStr: string) {
  // ONLY main agent jobs should be sent to client / stored — ignore subagent JOB_JSON
  if (sessionID !== ctx.sessionId) return;
  const trimmed = jsonStr.trim();
  if (!trimmed) return;
  // allow both object and JSON with trailing chars; extract first {...}
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    // try to recover: find first { and last } (handles stray prefix/suffix)
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end === -1) return;
    try {
      obj = JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return;
    }
  }
  // lazy import to avoid cycle - validate shape minimally here, full Zod on client
  const maybe = obj as Record<string, unknown>;
  if (typeof maybe.title !== "string" || typeof maybe.company !== "string")
    return;
  if (!maybe.title.trim() || !maybe.company.trim()) return;
  const key = makeJobKey(
    maybe as { title: string; company: string; url?: string | null },
  );
  if (ctx.emittedJobKeys.has(key)) return;
  ctx.emittedJobKeys.add(key);
  const seq = (ctx.jobSeq.get(sessionID) ?? 0) + 1;
  ctx.jobSeq.set(sessionID, seq);
  // normalize minimal fields for client; keep them StreamedJobSchema-compliant
  // (client re-validates, DB history does not) so live and reload agree.
  const rawType = String(maybe.type ?? "remote")
    .trim()
    .toLowerCase();
  const rawUrl =
    typeof maybe.url === "string" ? maybe.url.trim() : (maybe.url ?? null);
  let url: string | null = null;
  if (typeof rawUrl === "string" && rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      // `new URL("javascript:alert(1)")` does not throw, and these listings
      // render as clickable anchors later — only web schemes survive.
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        url = parsed.toString();
      }
    } catch {
      url = null;
    }
  }
  const orNull = (v: unknown): string | null =>
    typeof v === "string" ? (v.trim() ? v.trim() : null) : null;
  const payload = {
    id: `${sessionID}-${seq}-${Date.now()}`,
    sessionId: sessionID,
    seq,
    title: String(maybe.title).trim(),
    company: String(maybe.company).trim(),
    location: String(maybe.location ?? "").trim() || "Unknown",
    url,
    description:
      String(maybe.description ?? "").trim() || "No description provided",
    salary: orNull(maybe.salary),
    experience: String(maybe.experience ?? "Mid").trim() || "Mid",
    visa: orNull(maybe.visa),
    type:
      rawType === "remote" || rawType === "hybrid" || rawType === "onsite"
        ? rawType
        : "remote",
    country: orNull(maybe.country),
    notes: orNull(maybe.notes),
  };
  ctx.send(sse("job", payload));
  // queue for DB via app/actions/jobs.ts bulkCreateJobsFromResearch + keep lightweight searchResult for history
  const streamedForDb: StreamedJob = {
    title: payload.title,
    company: payload.company,
    location: payload.location,
    url: payload.url,
    description: payload.description,
    salary: payload.salary,
    experience: payload.experience,
    visa: payload.visa,
    type: payload.type as StreamedJob["type"],
    country: payload.country,
    notes: payload.notes,
  };
  enqueueJobForPersist(ctx, streamedForDb);
  const searchSessionId = ctx.dbSessionId;
  void db.searchResult
    .create({
      data: {
        sessionId: searchSessionId,
        jobListingJson: payload as unknown as object,
      },
    })
    .catch((error) => {
      console.error("[research] searchResult.create failed", {
        dbSessionId: searchSessionId,
        error,
      });
    });
}

function stripJobLines(
  ctx: StreamCtx,
  sessionID: string,
  rawDelta: string,
): string {
  // combine with any pending tail from previous incomplete JOB_JSON line
  const prevTail = ctx.jobBuffers.get(sessionID) ?? "";
  let pending = prevTail + rawDelta;
  let filtered = "";

  // process complete lines (terminated by \n)
  while (true) {
    const nlIdx = pending.indexOf("\n");
    if (nlIdx === -1) break;
    const line = pending.slice(0, nlIdx + 1); // include newline
    pending = pending.slice(nlIdx + 1);
    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith(JOB_PREFIX_TRIMMED)) {
      const jsonStr = trimmedStart.slice(JOB_PREFIX_TRIMMED.length);
      tryEmitSingleJob(ctx, sessionID, jsonStr);
      // drop this line from narrative entirely
      continue;
    }
    filtered += line;
  }

  // pending is remainder without \n
  // Heuristic: if remainder looks like it could be the start/middle of a JOB_JSON line, buffer it
  // covers splits like "JOB", "JOB_JSON:", "JOB_JSON: {\"title\""
  const trimmedPending = pending.trimStart();
  const isPotentialJobStart =
    pending.length > 0 &&
    (trimmedPending.length === 0 ||
      JOB_PREFIX.startsWith(trimmedPending) ||
      trimmedPending.startsWith(JOB_PREFIX) ||
      trimmedPending.startsWith("JOB") ||
      // already inside JSON fragment after prefix but no newline yet: keep buffered only if we saw prefix earlier
      // we detect that prevTail already held a JOB prefix and we never completed
      (prevTail.trimStart().startsWith(JOB_PREFIX) &&
        pending.length > prevTail.length));

  // More robust: if previous tail was a partial job line, keep buffering until newline
  const wasInJob =
    prevTail.trimStart().startsWith(JOB_PREFIX) && !prevTail.includes("\n");
  if (wasInJob) {
    // pending still part of same job line
    ctx.jobBuffers.set(sessionID, pending);
    return filtered;
  }

  if (isPotentialJobStart && trimmedPending.startsWith("JOB")) {
    // Could be "JOB_JSON: ..." split across chunks without newline yet
    ctx.jobBuffers.set(sessionID, pending);
    return filtered;
  }

  // normal text fragment without newline -> forward immediately (don't buffer)
  filtered += pending;
  ctx.jobBuffers.set(sessionID, "");
  return filtered;
}

function deliverDelta(
  ctx: StreamCtx,
  type: string,
  sessionID: string,
  delta: string,
) {
  if (type === "reasoning") {
    appendToOpenSegment(ctx, sessionID, "thinking", delta);
    return;
  }
  const filtered = stripJobLines(ctx, sessionID, delta);
  if (filtered) appendToOpenSegment(ctx, sessionID, "text", filtered);
}

function registerPart(ctx: StreamCtx, part: Part) {
  ctx.parts.set(part.id, { sessionId: part.sessionID, type: part.type });

  const pending = ctx.pendingDeltas.get(part.id);
  if (!pending) return;
  ctx.pendingDeltas.delete(part.id);

  for (const delta of pending) {
    deliverDelta(ctx, part.type, part.sessionID, delta);
  }
}

export function handlePartDelta(ctx: StreamCtx, props: PartDeltaProperties) {
  if (props.field !== "text") return;

  const isChild = ctx.childSessions.has(props.sessionID);
  const isParent = props.sessionID === ctx.sessionId;
  if (!isChild && !isParent) return;

  const part = ctx.parts.get(props.partID);
  if (!part) {
    const pending = ctx.pendingDeltas.get(props.partID) ?? [];
    pending.push(props.delta);
    ctx.pendingDeltas.set(props.partID, pending);
    return;
  }

  deliverDelta(ctx, part.type, props.sessionID, props.delta);
}

export function flushPendingJobs(ctx: StreamCtx) {
  for (const [sid, tail] of ctx.jobBuffers) {
    const trimmed = tail.trimStart();
    if (trimmed.startsWith(JOB_PREFIX)) {
      const jsonStr = trimmed.slice(JOB_PREFIX.length);
      if (jsonStr.trim()) {
        tryEmitSingleJob(ctx, sid, jsonStr);
      }
      ctx.jobBuffers.set(sid, "");
    } else {
      // subagent tails that look like JOB_JSON are dropped silently (no emit)
      if (sid !== ctx.sessionId) ctx.jobBuffers.set(sid, "");
    }
  }
}

export async function flush(ctx: StreamCtx) {
  // emit any job line that got buffered without trailing newline (end of stream)
  // we only flush jobs when no open text delta remains, to avoid premature emit of incomplete JSON
  // caller should call flushPendingJobs explicitly at idle/done; here we just flush text segments
  for (const [sid, buf] of ctx.openSegments) {
    if (buf.kind !== "text" && buf.kind !== "thinking") continue;
    const last = ctx.lastSent.get(sid) ?? 0;
    if (buf.text.length <= last) continue;
    const delta = buf.text.slice(last);
    const isChild = ctx.childSessions.has(sid);
    if (buf.kind === "thinking") {
      if (isChild)
        ctx.send(
          sse("subagent.thinking", {
            id: sid,
            childSessionId: sid,
            text: delta,
            done: false,
            seq: ctx.seq.get(sid) ?? 0,
          }),
        );
      else
        ctx.send(
          sse("thinking", {
            text: delta,
            done: false,
            seq: ctx.seq.get(sid) ?? 0,
          }),
        );
    } else {
      if (isChild)
        ctx.send(
          sse("subagent.chunk", {
            id: sid,
            childSessionId: sid,
            text: delta,
            seq: ctx.seq.get(sid) ?? 0,
          }),
        );
      else
        ctx.send(
          sse("chunk", { text: delta, seq: ctx.seq.get(sid) ?? 0, id: sid }),
        );
    }
    ctx.lastSent.set(sid, buf.text.length);
  }

  // legacy buffers kept for compat - drain if anything remains there
  if (ctx.buffers.chunk) {
    appendToOpenSegment(ctx, ctx.sessionId, "text", ctx.buffers.chunk);
    ctx.buffers.chunk = "";
  }
  if (ctx.buffers.thinking) {
    appendToOpenSegment(ctx, ctx.sessionId, "thinking", ctx.buffers.thinking);
    ctx.buffers.thinking = "";
  }
}

export function handleTextPart(
  ctx: StreamCtx,
  part: TextPart,
  delta: string | undefined,
) {
  if (!delta) return;
  appendToOpenSegment(ctx, part.sessionID, "text", delta);
}

export async function handleReasoningPart(
  ctx: StreamCtx,
  part: ReasoningPart,
  delta: string | undefined,
) {
  if (delta) appendToOpenSegment(ctx, part.sessionID, "thinking", delta);
  if (!part.time?.end) return;

  await commitOpenSegment(ctx, part.sessionID);
}

// Subagent-spawning tool is `task` on OpenCode v1, `subagent` on v2.
const SUBAGENT_TOOLS = new Set(["task", "subagent"]);

export function isSubagentTool(tool: string | undefined): boolean {
  return !!tool && SUBAGENT_TOOLS.has(tool);
}

/** Pull the subagent child-session id out of a tool state across v1/v2 shapes. */
export function pickChildSessionId(state: unknown): string | undefined {
  const s = state as Record<string, unknown> | undefined;
  if (!s) return undefined;
  const meta = (s.metadata ?? {}) as Record<string, unknown>;
  const candidates = [
    meta.sessionId,
    meta.sessionID,
    meta.childID,
    meta.childId,
    s.sessionId,
    s.sessionID,
    s.childID,
    s.childId,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c) return c;
  }
  return undefined;
}

export function subagentTypeOf(
  input: Record<string, unknown> | undefined,
): string | undefined {
  if (!input) return undefined;
  const v = input.subagent_type ?? input.subagent ?? input.agent;
  return typeof v === "string" && v ? v : undefined;
}

/**
 * Register a subagent child session. Idempotent across the several v2 signals
 * that carry the child id (session.tool.progress, session.tool.success,
 * session.created, task-tool part): `subagent.started` fires once per child.
 */
export async function registerSubagent(
  ctx: StreamCtx,
  opts: {
    toolId: string;
    childSessionId: string;
    input?: Record<string, unknown>;
    title?: string;
    description?: string;
    subagentType?: string;
  },
) {
  const { childSessionId } = opts;
  if (!childSessionId) return;
  // keep an existing tool id; don't downgrade to ""
  const existingToolId = ctx.childSessions.get(childSessionId);
  ctx.childSessions.set(childSessionId, opts.toolId || existingToolId || "");
  ctx.activeSubagents.add(childSessionId);
  ctx.completedSubagents.delete(childSessionId);
  if (!ctx.seq.has(childSessionId)) ctx.seq.set(childSessionId, 0);
  // routing-only call (e.g. v2 session.created): no tool id yet — child
  // events can route now; `subagent.started` fires once the tool id is known.
  if (!opts.toolId) return;
  if (ctx.emittedSubagents.has(childSessionId)) return;
  ctx.emittedSubagents.add(childSessionId);

  const input = opts.input ?? {};
  const description =
    opts.description ??
    (typeof input.description === "string" ? input.description : undefined);
  const title =
    opts.title ??
    description ??
    (typeof input.prompt === "string" ? input.prompt : undefined) ??
    "Subagent";
  const subagentType = opts.subagentType ?? subagentTypeOf(input);

  // ensure SubagentSession row exists for FK of SubagentSegment
  try {
    await db.subagentSession.upsert({
      where: { sessionId: childSessionId },
      create: {
        sessionId: childSessionId,
        parentId: ctx.dbSessionId,
        title,
        description,
        subagentType,
        status: "running",
        openCodeParentToolId: opts.toolId || null,
      },
      update: {},
    });
  } catch {}

  ctx.send(
    sse("subagent.started", {
      id: opts.toolId || childSessionId,
      childSessionId,
      title,
      description,
      subagentType,
    }),
  );
}

/**
 * Mark a subagent child session finished. Idempotent: emits `subagent.completed`
 * once per finished round; a later round of work re-opens it (child
 * `session.execution.started` clears the completed flag).
 */
export async function completeSubagent(
  ctx: StreamCtx,
  childSessionId: string,
  opts?: {
    durationMs?: number;
    timeTaken?: string;
    title?: string;
    description?: string;
    subagentType?: string;
    failed?: boolean;
  },
) {
  if (!childSessionId) return;
  const wasActive = ctx.activeSubagents.delete(childSessionId);
  if (!wasActive && ctx.completedSubagents.has(childSessionId)) return;
  ctx.completedSubagents.add(childSessionId);
  const toolId = ctx.childSessions.get(childSessionId) ?? "";
  const timeTaken = opts?.timeTaken;

  try {
    await db.subagentSession.update({
      where: { sessionId: childSessionId },
      data: {
        status: opts?.failed ? "failed" : "completed",
        completedAt: new Date(),
        ...(timeTaken ? { timeTaken } : {}),
      },
    });
  } catch {}

  ctx.send(
    sse("subagent.completed", {
      id: toolId || childSessionId,
      childSessionId,
      title: opts?.title ?? "",
      description: opts?.description,
      subagentType: opts?.subagentType,
      durationMs: opts?.durationMs,
      timeTaken,
      failed: opts?.failed ?? false,
    }),
  );
}

export async function handleToolRunning(
  ctx: StreamCtx,
  part: ToolPart,
  isChild: boolean,
) {
  const state = part.state as ToolStateRunning;

  // Subagent detection is independent of the tool.started dedupe: on OpenCode
  // v2 the child-session id arrives after `session.tool.called` (via
  // session.tool.progress / session.tool.success), so registration must run on
  // repeated running updates for the same tool id.
  if (isSubagentTool(part.tool)) {
    const childSessionId = pickChildSessionId(state);
    if (childSessionId) {
      await registerSubagent(ctx, {
        toolId: part.id,
        childSessionId,
        input: (state.input ?? {}) as Record<string, unknown>,
        title: typeof state.title === "string" ? state.title : undefined,
      });
    }
  }

  if (ctx.emittedTools.has(part.id)) return;
  ctx.emittedTools.add(part.id);

  // commit any open text/thinking before tool
  await commitOpenSegment(ctx, part.sessionID);

  // emit running via same commit path but store pending for in-place update on completed
  const seq = (ctx.seq.get(part.sessionID) ?? 0) + 1;
  ctx.seq.set(part.sessionID, seq);
  const displayText = webfetchDisplayText(part);
  ctx.pendingTools.set(part.id, {
    sessionID: part.sessionID,
    seq,
    text: displayText,
  });
  await ctx.persist(part.sessionID, "tool", displayText, part.id, undefined);

  ctx.send(
    sse("tool.started", {
      id: part.id,
      tool: part.tool,
      title: state.title,
      input: state.input,
      sessionId: isChild ? part.sessionID : undefined,
      seq,
    }),
  );

}

export async function handleToolCompleted(
  ctx: StreamCtx,
  part: ToolPart,
  v2 = false,
) {
  const state = part.state as ToolStateCompleted;
  const durationStr = formatDuration(state.time.end - state.time.start);
  const isChild = ctx.childSessions.has(part.sessionID);
  const pending = ctx.pendingTools.get(part.id);
  const seq = pending?.seq ?? (ctx.seq.get(part.sessionID) ?? 0) + 1;
  if (!pending) ctx.seq.set(part.sessionID, seq);
  const displayText =
    part.tool === "webfetch" &&
    typeof (state.input as Record<string, unknown>)?.url === "string"
      ? `${toTitleCase(part.tool)} ↳ ${(state.input as Record<string, unknown>).url as string}`
      : state.title || toTitleCase(part.tool);
  const completedText = `✓ ${displayText} (${durationStr})`;
  if (pending) {
    await ctx.persistToolUpdate(
      part.sessionID,
      seq,
      completedText,
      part.id,
      durationStr,
    );
    ctx.pendingTools.delete(part.id);
  } else {
    await ctx.persist(
      part.sessionID,
      "tool",
      completedText,
      part.id,
      durationStr,
    );
  }

  ctx.send(
    sse("tool.completed", {
      id: part.id,
      tool: part.tool,
      title: state.title || undefined,
      input: state.input,
      durationMs: state.time.end - state.time.start,
      outputPreview: state.output?.slice(0, 2000) || "",
      seq,
      timeTaken: durationStr,
      sessionId: isChild ? part.sessionID : undefined,
    }),
  );

  // Subagent tool finishing means different things across OpenCode dialects:
  //
  // v1 `task` tool completes only after the child session finished → the
  //   subagent is done.
  // v2 `subagent` tool completes as soon as the child session has been
  //   *scheduled in the background* ("The subagent is working in the
  //   background…"). NOT completion. On v2 the child session's own
  //   `session.execution.succeeded` / `session.idle` / the parent's
  //   `<background-result kind="subagent">` inbox message mark completion.
  if (!v2 && isSubagentTool(part.tool)) {
    const childSessionId = pickChildSessionId(state);
    if (childSessionId) {
      const input = (state.input ?? {}) as Record<string, unknown>;
      await completeSubagent(ctx, childSessionId, {
        durationMs: state.time.end - state.time.start,
        timeTaken: durationStr,
        title: typeof state.title === "string" ? state.title : undefined,
        description:
          typeof input.description === "string" ? input.description : undefined,
        subagentType: subagentTypeOf(input),
      });
    }
  }
}

export async function handleToolError(ctx: StreamCtx, part: ToolPart) {
  const state = part.state as ToolStateError;
  await commitOpenSegment(ctx, part.sessionID);
  const durationStr = formatDuration(state.time.end - state.time.start);
  const isChild = ctx.childSessions.has(part.sessionID);
  const pending = ctx.pendingTools.get(part.id);
  const seq = pending?.seq ?? (ctx.seq.get(part.sessionID) ?? 0) + 1;
  if (!pending) ctx.seq.set(part.sessionID, seq);
  const errorText = `✗ ${toTitleCase(part.tool)}: ${state.error}`;
  if (pending) {
    await ctx.persistToolUpdate(
      part.sessionID,
      seq,
      errorText,
      part.id,
      durationStr,
    );
    ctx.pendingTools.delete(part.id);
  } else {
    await ctx.persist(part.sessionID, "tool", errorText, part.id, durationStr);
  }

  ctx.send(
    sse("tool.error", {
      id: part.id,
      tool: part.tool,
      error: state.error,
      durationMs: state.time.end - state.time.start,
      timeTaken: durationStr,
      seq,
      sessionId: isChild ? part.sessionID : undefined,
    }),
  );
}

export async function handleToolPart(
  ctx: StreamCtx,
  part: ToolPart,
  isChild: boolean,
  v2 = false,
) {
  const { state } = part;
  if (state.status === "running") await handleToolRunning(ctx, part, isChild);
  else if (state.status === "completed")
    await handleToolCompleted(ctx, part, v2);
  else if (state.status === "error") await handleToolError(ctx, part);
}

export function createStreamCtx(
  openCodeSessionId: string,
  dbSessionId: string,
  userId: string,
  send: (text: string) => void,
): StreamCtx {
  const childSessions = new Map<string, string>();
  const ctx: StreamCtx = {
    sessionId: openCodeSessionId,
    dbSessionId,
    userId,
    childSessions,
    buffers: { chunk: "", thinking: "" },
    parts: new Map(),
    pendingDeltas: new Map(),
    emittedTools: new Set(),
    send,
    openSegments: new Map(),
    seq: new Map(),
    lastSent: new Map(),
    pendingTools: new Map(),
    activeSubagents: new Set(),
    completedSubagents: new Set(),
    emittedSubagents: new Set(),
    jobBuffers: new Map(),
    jobSeq: new Map(),
    emittedJobKeys: new Set(),
    jobPersistQueue: new Map(),
    jobPersistTimers: new Map(),
    jobPersistAttempts: new Map(),
    jobPersistInflight: new Set(),
    persist: async (
      sid: string,
      kind: SegmentKind,
      text: string,
      toolId?: string,
      timeTaken?: string,
    ) => {
      const seq = ctx.seq.get(sid) ?? 0;
      const isChild = ctx.childSessions.has(sid);
      try {
        if (isChild) {
          await db.subagentSegment.create({
            data: { sessionId: sid, seq, kind, text, toolId, timeTaken },
          });
        } else {
          await db.researchSegment.create({
            data: {
              sessionId: dbSessionId,
              seq,
              kind,
              text,
              toolId,
              timeTaken,
            },
          });
        }
      } catch {
        // ignore duplicate seq races - will be retried on next commit
      }
    },
    persistToolUpdate: async (
      sid: string,
      seq: number,
      text: string,
      toolId: string,
      timeTaken?: string,
    ) => {
      const isChild = ctx.childSessions.has(sid);
      try {
        if (isChild) {
          await db.subagentSegment.update({
            where: { sessionId_seq: { sessionId: sid, seq } },
            data: { text, timeTaken },
          });
        } else {
          await db.researchSegment.update({
            where: { sessionId_seq: { sessionId: dbSessionId, seq } },
            data: { text, timeTaken },
          });
        }
      } catch {
        // if update fails (row not found), fallback to create
        try {
          if (isChild) {
            await db.subagentSegment.create({
              data: {
                sessionId: sid,
                seq,
                kind: "tool",
                text,
                toolId,
                timeTaken,
              },
            });
          } else {
            await db.researchSegment.create({
              data: {
                sessionId: dbSessionId,
                seq,
                kind: "tool",
                text,
                toolId,
                timeTaken,
              },
            });
          }
        } catch {}
      }
    },
  };
  return ctx;
}

export async function completeSearchSession(dbSessionId: string) {
  try {
    const existing = await db.searchSession.findUnique({
      where: { id: dbSessionId },
      select: { status: true },
    });
    if (!existing || existing.status === "completed") return;
    const resultCount = await db.searchResult.count({
      where: { sessionId: dbSessionId },
    });
    await db.searchSession.update({
      where: { id: dbSessionId },
      data: {
        status: "completed",
        completedAt: new Date(),
        resultCount,
      },
    });
  } catch {
    // best-effort — hub retry / route replay covers gaps
  }
}

export async function failSearchSession(dbSessionId: string, message: string) {
  try {
    const existing = await db.searchSession.findUnique({
      where: { id: dbSessionId },
      select: { status: true },
    });
    if (!existing || existing.status === "completed") return;
    await db.searchSession.update({
      where: { id: dbSessionId },
      data: { status: "failed", error: message },
    });
  } catch {}
}

/**
 * Single shared event router used by the background hub (and previously by
 * the per-connection SSE route). Guards filter by session so it is safe to
 * call for every registered ctx on every global event.
 */
/** True when the event came through the OpenCode v2 event bridge. */
function isV2Event(raw: StreamEvent): boolean {
  return (raw as { __v2?: unknown }).__v2 === true;
}

/**
 * Parent completion gate. A parent turn only truly ends when the session is
 * idle AND no background subagent is still running. OpenCode v2 ends the
 * parent's first execution right after subagents are *scheduled*, then wakes
 * the parent again when each child finishes — so `session.execution.succeeded`
 * / `session.idle` alone must not mark the research completed.
 */
async function maybeCompleteParent(
  ctx: StreamCtx,
  opts: { messageId?: string; idle?: boolean },
) {
  await flush(ctx);
  flushPendingJobs(ctx);

  if (ctx.activeSubagents.size > 0) {
    // Subagents still running in the background: not done. Tell the UI to
    // keep showing progress instead of "completed".
    ctx.send(sse("status", { status: { type: "busy" } }));
    return;
  }

  const persistOk = await flushJobPersistQueue(ctx);
  const pending = (ctx.jobPersistQueue.get(ctx.dbSessionId)?.length ?? 0) > 0;
  if (!persistOk || pending) {
    await failSearchSession(
      ctx.dbSessionId,
      "Job persist failed — listings incomplete",
    );
    ctx.send(
      sse("error", { message: "Job persist failed — listings incomplete" }),
    );
    return;
  }
  await completeSearchSession(ctx.dbSessionId);
  if (opts.idle) ctx.send(sse("status", { status: "idle" }));
  if (opts.messageId)
    ctx.send(sse("message.completed", { messageId: opts.messageId }));
  ctx.send(sse("done", {}));
}

export async function handleHubEvent(ctx: StreamCtx, raw: StreamEvent) {
  const event = raw as StreamEvent;
  const v2 = isV2Event(event);
  if (event.type === "message.part.delta") {
    handlePartDelta(ctx, event.properties);
    return;
  }
  if (event.type === "message.part.updated") {
    await handlePartUpdated(
      ctx,
      event.properties.part,
      event.properties.delta,
      v2,
    );
    return;
  }
  if (event.type === "message.updated") {
    const msg = event.properties.info;
    const sessionID = msg.sessionID;
    if (msg.role === "assistant") {
      if ((msg.time as { completed?: unknown })?.completed) {
        if (sessionID === ctx.sessionId) {
          // parent execution ended; only complete when no subagents are running
          await maybeCompleteParent(ctx, { messageId: msg.id });
        } else if (ctx.childSessions.has(sessionID)) {
          // OpenCode v2: child session finished its work in the background
          if (v2 || ctx.activeSubagents.has(sessionID)) {
            await completeSubagent(ctx, sessionID);
          }
        }
      }
    }
    return;
  }

  // ── OpenCode v2 subagent signals ──────────────────────────────────────
  // `session.created` for a child session links parent↔child directly.
  if (event.type === "session.created" && v2) {
    const p = (event.properties ?? {}) as unknown as Record<string, unknown>;
    const sid = typeof p.sessionID === "string" ? p.sessionID : undefined;
    const parentID = typeof p.parentID === "string" ? p.parentID : undefined;
    if (sid && parentID === ctx.sessionId && !ctx.childSessions.has(sid)) {
      await registerSubagent(ctx, {
        toolId: "",
        childSessionId: sid,
        title: typeof p.title === "string" ? p.title : undefined,
        subagentType: typeof p.agent === "string" ? p.agent : undefined,
      });
    }
    return;
  }
  // `session.execution.started`: parent re-wake after a subagent report, or
  // a subagent starting (another) round of work in the background.
  // (not part of the v1 SDK Event union; present on OpenCode v2)
  if ((event as { type?: string }).type === "session.execution.started") {
    const p = ((event as { properties?: unknown }).properties ?? {}) as Record<
      string,
      unknown
    >;
    const sid = typeof p.sessionID === "string" ? p.sessionID : undefined;
    if (sid === ctx.sessionId) {
      ctx.send(sse("status", { status: { type: "busy" } }));
    } else if (sid && ctx.childSessions.has(sid)) {
      ctx.activeSubagents.add(sid);
      ctx.completedSubagents.delete(sid);
    }
    return;
  }
  // `session.inbox.enqueued` synthetic `<background-result kind="subagent">`:
  // authoritative "subagent finished and parent was notified" signal on v2.
  if ((event as { type?: string }).type === "session.inbox.enqueued" && v2) {
    const p = ((event as { properties?: unknown }).properties ?? {}) as Record<
      string,
      unknown
    >;
    const sid = typeof p.sessionID === "string" ? p.sessionID : undefined;
    const item = p.item as
      | { type?: string; payload?: Record<string, unknown> }
      | undefined;
    const meta = (item?.payload?.metadata ?? {}) as Record<string, unknown>;
    if (
      sid === ctx.sessionId &&
      item?.type === "synthetic" &&
      meta.source === "subagent"
    ) {
      const childID =
        (typeof meta.childID === "string" && meta.childID) ||
        (typeof meta.childId === "string" && meta.childId) ||
        undefined;
      const text =
        typeof item?.payload?.text === "string" ? item.payload.text : "";
      const m = /sessionID="([^"]+)"/.exec(text);
      const childSessionId = childID ?? m?.[1];
      if (childSessionId && meta.state !== "running") {
        await completeSubagent(ctx, childSessionId, {
          description:
            typeof item?.payload?.description === "string"
              ? item.payload.description
              : undefined,
        });
      }
    }
    return;
  }

  if (event.type === "session.status") {
    if (event.properties.sessionID === ctx.sessionId) {
      ctx.send(sse("status", { status: event.properties.status }));
    }
    return;
  }
  if (event.type === "session.idle") {
    const sid = event.properties.sessionID;
    if (sid === ctx.sessionId) {
      // parent idle; only complete when no background subagents are running
      await maybeCompleteParent(ctx, { idle: true });
    } else if (ctx.childSessions.has(sid)) {
      if (v2 || ctx.activeSubagents.has(sid)) await completeSubagent(ctx, sid);
    }
    return;
  }
  if (event.type === "session.error") {
    const sid = event.properties.sessionID;
    if (sid === ctx.sessionId) {
      await flush(ctx);
      flushPendingJobs(ctx);
      await flushJobPersistQueue(ctx);
      for (const t of ctx.jobPersistTimers.values()) clearTimeout(t);
      ctx.jobPersistTimers.clear();
      const message =
        typeof event.properties.error === "string"
          ? event.properties.error
          : "Session error";
      await failSearchSession(ctx.dbSessionId, message);
      ctx.send(sse("error", { message }));
    } else if (sid && ctx.childSessions.has(sid)) {
      // subagent failed; don't hang the parent waiting for it
      if (v2 || ctx.activeSubagents.has(sid)) {
        await completeSubagent(ctx, sid, { failed: true });
      }
    }
    return;
  }
}

export async function handlePartUpdated(
  ctx: StreamCtx,
  part: Part,
  _delta: string | undefined,
  v2 = false,
) {
  const isChild = ctx.childSessions.has(part.sessionID);
  const isParent = part.sessionID === ctx.sessionId;
  if (!isChild && !isParent) return;

  const open = ctx.openSegments.get(part.sessionID);
  if (open && open.kind !== (part.type as SegmentKind)) {
    await commitOpenSegment(ctx, part.sessionID);
  }

  registerPart(ctx, part);

  if (part.type === "tool") {
    await handleToolPart(ctx, part, isChild, v2);
  } else if (part.type === "reasoning") {
    const reasoning = part as ReasoningPart;
    if (reasoning.time?.end) await commitOpenSegment(ctx, part.sessionID);
  }
  // text/reasoning deltas are handled solely via handlePartDelta -> deliverDelta
}
