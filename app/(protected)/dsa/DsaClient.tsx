"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use, useEffect, useRef, useState } from "react";
import {
  addDsaProblemToPractice,
  connectLeetCodeWithCookies,
  connectLeetCodeWithUsername,
  disconnectLeetCode,
  logDsaAttempt,
  snoozeDsaReview,
  syncLeetCodeNow,
} from "@/app/actions/leetcode";
import {
  cleanCookieValue,
  inspectLeetCodeCookies,
} from "@/lib/leetcode/client";
import type { DsaDashboardData, DsaPlanData } from "@/lib/leetcode/queries";

const inputClass =
  "w-full rounded-xl border border-stroke bg-surface-800 px-4 py-3 text-sm text-foreground-900 outline-none transition-[border-color,box-shadow] placeholder:text-foreground-600-subtle focus:border-accent focus:shadow-[0_0_0_3px_var(--color-primary-ring)]";

const primaryBtn =
  "rounded-xl border border-acc-cyan bg-acc-cyan px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:border-[#33C7DE] hover:bg-[#33C7DE] disabled:cursor-wait disabled:opacity-60";

const ghostBtn =
  "rounded-lg border border-stroke bg-surface-800 px-3 py-2 text-xs font-medium text-foreground-600 transition hover:text-foreground-900 disabled:opacity-50";

const RATINGS = ["AGAIN", "HARD", "GOOD", "EASY"] as const;

const difficultyClass: Record<string, string> = {
  Easy: "border-emerald-500/30 bg-emerald-500/15 text-emerald-400",
  Medium: "border-amber-500/30 bg-amber-500/15 text-amber-400",
  Hard: "border-rose-500/30 bg-rose-500/15 text-rose-400",
};

const tileClass =
  "relative overflow-hidden rounded-2xl border border-stroke bg-surface-700 shadow-lg";

function formatDate(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function initials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9]/g, "");
  return (clean.slice(0, 2) || "?").toUpperCase();
}

type TokenFields = { session: string; csrf: string; cfClearance?: string };

function CookieConnectForm({
  busy,
  submitLabel,
  onConnect,
}: {
  busy: boolean;
  submitLabel: string;
  onConnect: (value: TokenFields) => Promise<void>;
}) {
  const [pasteText, setPasteText] = useState("");
  const [session, setSession] = useState("");
  const [csrf, setCsrf] = useState("");
  const [cfClearance, setCfClearance] = useState("");
  const [showValues, setShowValues] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pasteHint, setPasteHint] = useState<string | null>(null);

  const applyPaste = (text: string) => {
    setPasteText(text);
    setPasteHint(null);
    const found = inspectLeetCodeCookies(text);
    if (found.session) setSession(found.session);
    if (found.csrf) setCsrf(found.csrf);
    if (found.cfClearance) setCfClearance(found.cfClearance);
  };

  const pasteFromClipboard = async () => {
    try {
      applyPaste(await navigator.clipboard.readText());
    } catch {
      setPasteHint(
        "Browser blocked clipboard access — click the box and press Ctrl+V instead.",
      );
    }
  };

  const cleanField =
    (setter: (value: string) => void) =>
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      // Tokens never contain spaces; a pasted "name=value" gets unwrapped too.
      setter(
        /(?:LEETCODE_SESSION|csrftoken|cf_clearance)\s*[:=]/i.test(raw)
          ? cleanCookieValue(raw)
          : raw.replace(/\s+/g, ""),
      );
    };

  const ready = session.trim().length > 0 && csrf.trim().length > 0;
  const checklist = [
    {
      label: "LEETCODE_SESSION",
      hint: "required — your login session",
      value: session,
    },
    { label: "csrftoken", hint: "required", value: csrf },
    {
      label: "cf_clearance",
      hint: "optional — include if you have it",
      value: cfClearance,
    },
  ];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setFormError(null);
    try {
      await onConnect({
        session: cleanCookieValue(session),
        csrf: cleanCookieValue(csrf),
        cfClearance: cfClearance.trim()
          ? cleanCookieValue(cfClearance)
          : undefined,
      });
      setPasteText("");
      setSession("");
      setCsrf("");
      setCfClearance("");
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not connect — try again.",
      );
    }
  };

  const fieldClass = `${inputClass} font-mono text-xs`;
  const fieldType = showValues ? "text" : "password";

  return (
    <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
      <details className="text-sm text-foreground-600">
        <summary className="cursor-pointer font-medium text-accent">
          Where do I find my cookies?
        </summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 leading-relaxed">
          <li>
            Sign in at leetcode.com and press <kbd>F12</kbd>.
          </li>
          <li>Open Application → Cookies → leetcode.com.</li>
          <li>
            Copy the values of <code>LEETCODE_SESSION</code> and{" "}
            <code>csrftoken</code> into the matching fields below.
          </li>
        </ol>
      </details>

      <div>
        <label
          htmlFor="leetcode-cookies-paste"
          className="mb-2 block text-sm font-medium text-foreground-900"
        >
          Cookie header or cURL (optional, fills the fields below)
        </label>
        <textarea
          id="leetcode-cookies-paste"
          value={pasteText}
          onChange={(e) => applyPaste(e.target.value)}
          rows={3}
          placeholder="csrftoken=…; LEETCODE_SESSION=…"
          className={`${inputClass} font-mono text-xs`}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={pasteFromClipboard}
            className="text-xs font-medium text-accent underline-offset-2 hover:underline"
          >
            Paste from clipboard
          </button>
          {pasteHint ? (
            <span className="text-xs text-foreground-600-subtle">
              {pasteHint}
            </span>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="leetcode-session-token"
            className="mb-2 block text-sm font-medium text-foreground-900"
          >
            LEETCODE_SESSION <span className="text-rose-300">*</span>
          </label>
          <input
            id="leetcode-session-token"
            type={fieldType}
            value={session}
            onChange={cleanField(setSession)}
            placeholder="Paste the full value (starts with eyJ…)"
            className={fieldClass}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div>
          <label
            htmlFor="leetcode-csrf-token"
            className="mb-2 block text-sm font-medium text-foreground-900"
          >
            csrftoken <span className="text-rose-300">*</span>
          </label>
          <input
            id="leetcode-csrf-token"
            type={fieldType}
            value={csrf}
            onChange={cleanField(setCsrf)}
            placeholder="Paste the full csrftoken value"
            className={fieldClass}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="leetcode-cf-token"
          className="mb-2 block text-sm font-medium text-foreground-900"
        >
          cf_clearance{" "}
          <span className="font-normal text-foreground-600-subtle">
            (optional)
          </span>
        </label>
        <input
          id="leetcode-cf-token"
          type={fieldType}
          value={cfClearance}
          onChange={cleanField(setCfClearance)}
          placeholder="Only if you see cf_clearance in your cookies"
          className={fieldClass}
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      <ul className="space-y-1 text-sm" aria-live="polite">
        {checklist.map((item) => {
          const filled = item.value.trim().length > 0;
          const tooShort =
            filled &&
            ((item.label === "LEETCODE_SESSION" &&
              item.value.trim().length < 50) ||
              (item.label === "csrftoken" && item.value.trim().length < 16));
          return (
            <li
              key={item.label}
              className={
                filled ? "text-emerald-300" : "text-foreground-600-subtle"
              }
            >
              {filled ? "✓" : "○"} <code>{item.label}</code> — {item.hint}
              {filled ? ` (${item.value.trim().length} chars)` : ""}
              {tooShort ? (
                <span className="text-amber-300">
                  {" "}
                  — looks too short; did you copy the whole value?
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      {formError ? (
        <p
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-4 py-2 text-sm text-rose-300"
        >
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={primaryBtn} disabled={busy || !ready}>
          {busy ? "Connecting…" : submitLabel}
        </button>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground-600">
          <input
            type="checkbox"
            checked={showValues}
            onChange={(e) => setShowValues(e.target.checked)}
            className="accent-accent"
          />
          Show pasted values
        </label>
        <span className="text-xs text-foreground-600-subtle">
          Encrypted at rest, only sent to leetcode.com, never shown to the AI
          agent. Your pasted tokens stay put if connecting fails.
        </span>
      </div>
    </form>
  );
}

export function DsaClient({
  dashboard,
  plans,
}: {
  dashboard: Promise<DsaDashboardData>;
  plans: Promise<DsaPlanData>;
}) {
  const data = use(dashboard);
  const router = useRouter();
  const tokenDialog = useRef<HTMLDialogElement>(null);
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rated, setRated] = useState<Record<string, boolean>>({});

  const account = data.account;
  const syncing = account?.syncStatus === "syncing";

  // While a background sync runs, refresh so the status flips on its own.
  useEffect(() => {
    if (!syncing) return;
    const t = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 5000);
    return () => clearInterval(t);
  }, [syncing, router]);

  // Token connect owns its inline error (shown inside the form), so reject
  // on failure for the form to display it next to the pasted values.
  const handleConnectCookies = async (fields: TokenFields) => {
    setBusy("connect-cookies");
    setError(null);
    try {
      await connectLeetCodeWithCookies(fields);
      tokenDialog.current?.close();
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const profile = (account?.profileJson ?? {}) as {
    importedSolved?: unknown;
  };
  const importedSolved =
    typeof profile.importedSolved === "number"
      ? profile.importedSolved
      : data.solved.total;

  const solvedTotal = data.solved.total;
  const segPct = (n: number) =>
    solvedTotal > 0 ? `${Math.round((n / solvedTotal) * 100)}%` : "0%";

  const practicedLast7 = data.recentDays.filter((d) => d.practiced).length;

  // Cap the Waiting tile at the Topic mastery tile height. Topic height is
  // its natural content height, measured live so the cap tracks viewport.
  const topicRef = useRef<HTMLElement | null>(null);
  const [waitingMaxH, setWaitingMaxH] = useState<number | undefined>(undefined);
  useEffect(() => {
    const el = topicRef.current;
    if (!el || !data.topicMastery.length) {
      setWaitingMaxH(undefined);
      return;
    }
    const update = () =>
      setWaitingMaxH(Math.ceil(el.getBoundingClientRect().height));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [data.topicMastery.length]);

  // Cap Due reviews at 4 visible cards; the rest scroll inside the tile.
  // Card heights vary (wrapped titles/buttons), so measure the 4th card.
  const dueListRef = useRef<HTMLElement | null>(null);
  const [dueListMaxH, setDueListMaxH] = useState<number | undefined>(undefined);
  useEffect(() => {
    const list = dueListRef.current;
    if (!list || data.dueReviews.length <= 4) {
      setDueListMaxH(undefined);
      return;
    }
    const update = () => {
      const cards = list.children;
      if (cards.length <= 4) {
        setDueListMaxH(undefined);
        return;
      }
      const fourth = cards[3] as HTMLElement;
      setDueListMaxH(
        Math.ceil(fourth.offsetTop + fourth.offsetHeight - list.offsetTop),
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(list);
    for (const card of Array.from(list.children).slice(0, 4)) {
      ro.observe(card);
    }
    return () => ro.disconnect();
  }, [data.dueReviews]);

  return (
    <div className="space-y-6">
      {error ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-4 py-2 text-sm text-rose-400">
          {error}
        </p>
      ) : null}

      <dialog
        ref={tokenDialog}
        aria-labelledby="sync-title"
        className="scrollbar-minimal fixed inset-0 m-auto max-h-[90dvh] w-[min(36rem,92vw)] overflow-y-auto overscroll-contain rounded-2xl border border-stroke bg-surface-700 p-5 text-foreground-900 shadow-xl backdrop:bg-black/70 backdrop:backdrop-blur-sm sm:p-6"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="sync-title" className="text-xl font-bold tracking-tight">
            Sync full LeetCode history
          </h2>
          <button
            type="button"
            aria-label="Close"
            className="size-9 shrink-0 rounded-lg text-2xl text-foreground-600 hover:bg-surface-800"
            onClick={() => tokenDialog.current?.close()}
          >
            ×
          </button>
        </div>
        <p className="mt-1 text-sm text-foreground-600">
          Use your LeetCode cookies to import every problem you’ve solved.
        </p>
        <CookieConnectForm
          busy={busy === "connect-cookies"}
          submitLabel={account ? "Reconnect & sync" : "Connect & sync"}
          onConnect={handleConnectCookies}
        />
      </dialog>

      {/* Top bento row: account, solved, streak */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* LeetCode account tile */}
        <section
          aria-label="LeetCode connection"
          className={`${tileClass} p-5 sm:p-6 lg:col-span-5`}
        >
          {account ? (
            <div className="relative">
              <div className="flex items-center gap-4">
                <div
                  aria-hidden="true"
                  className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--color-btn-primary-from)] to-[var(--color-btn-primary-to)] text-2xl font-black text-[var(--color-btn-primary-text)] shadow-btn-primary"
                >
                  {initials(account.username)}
                </div>
                <div className="min-w-0">
                  <p className="text-3xl font-extrabold tracking-tight break-all text-foreground-900">
                    {account.username}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
                        account.isPremium
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                          : "border-stroke bg-surface-800 text-foreground-600"
                      }`}
                    >
                      {account.isPremium ? "Premium" : "Free"}
                    </span>
                    <span className="rounded-md border border-stroke bg-surface-800 px-2 py-0.5 text-[11px] font-bold tracking-wide text-foreground-600 uppercase">
                      {account.hasCookies ? "Cookie link" : "Username link"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-3 divide-x divide-stroke rounded-xl border border-stroke bg-surface-800/80">
                <div className="px-3 py-3">
                  <p className="text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                    Status
                  </p>
                  <p className="mt-1 truncate text-sm font-bold capitalize">
                    {account.syncStatus}
                  </p>
                </div>
                <div className="px-3 py-3">
                  <p className="text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                    Last synced
                  </p>
                  <p className="mt-1 truncate text-sm font-bold">
                    {account.lastSyncedAt
                      ? formatDate(account.lastSyncedAt)
                      : "Not yet"}
                  </p>
                </div>
                <div className="px-3 py-3">
                  <p className="text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                    Solved in
                  </p>
                  <p className="mt-1 text-sm font-bold">{importedSolved}</p>
                </div>
              </div>

              <div
                className="mt-4 h-[3px] overflow-hidden rounded-full bg-surface-800"
                role="progressbar"
                aria-valuenow={
                  account.syncStatus === "synced" ? 100 : syncing ? 60 : 0
                }
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Sync progress"
              >
                <div
                  className={`h-full rounded-full transition-all duration-700 ${
                    account.syncStatus === "expired"
                      ? "w-full bg-rose-400"
                      : account.syncStatus === "error"
                        ? "w-full bg-amber-400"
                        : syncing
                          ? "w-3/5 animate-pulse bg-accent"
                          : account.syncStatus === "synced"
                            ? "w-full bg-accent"
                            : "w-0"
                  }`}
                />
              </div>

              {account.syncStatus === "expired" ? (
                <p className="mt-3 text-sm text-rose-300">
                  Your LeetCode tokens expired. Replace them to resume syncing.
                </p>
              ) : null}
              {account.lastError && account.syncStatus === "error" ? (
                <p className="mt-3 text-sm text-amber-300">
                  {account.lastError}
                </p>
              ) : null}

              <button
                type="button"
                aria-haspopup="dialog"
                disabled={busy !== null}
                onClick={() => tokenDialog.current?.showModal()}
                className="mt-3 text-xs font-medium text-accent underline-offset-2 hover:underline"
              >
                {account.hasCookies ? "Replace tokens…" : "Sync full history →"}
              </button>

              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={`${primaryBtn} flex-1`}
                  disabled={busy !== null || syncing}
                  onClick={() =>
                    run("sync", async () => {
                      await syncLeetCodeNow();
                    })
                  }
                >
                  {syncing
                    ? "Syncing…"
                    : busy === "sync"
                      ? "Syncing…"
                      : "Sync now"}
                </button>
                <button
                  type="button"
                  className="rounded-xl border border-stroke bg-surface-800 px-4 py-2.5 text-sm font-medium text-foreground-600 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                  disabled={busy !== null}
                  onClick={() =>
                    run("disconnect", async () => {
                      await disconnectLeetCode();
                    })
                  }
                >
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl border border-amber-400/20 bg-amber-400/10">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="size-6 text-foreground-900"
                    fill="none"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                  >
                    <path
                      d="M15 2 5 12q-2 2 0 4l5 5q2 2 5 0l3-3"
                      stroke="#fbbf24"
                    />
                    <path d="M9 8q3-3 6-1l3 3M12 14h9" stroke="currentColor" />
                  </svg>
                </span>
                <h2 className="text-xl font-bold tracking-tight text-foreground-900">
                  LeetCode
                </h2>
                <span className="ml-auto rounded-full border border-stroke bg-surface-800 px-2.5 py-1 text-xs font-medium text-foreground-600">
                  Not linked
                </span>
              </div>
              <p className="text-sm leading-relaxed text-foreground-600">
                Enter your username to import public stats and recent solves for
                your practice plan.
              </p>
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy || !username.trim()) return;
                  run("connect-username", async () => {
                    await connectLeetCodeWithUsername(username.trim());
                    setUsername("");
                  });
                }}
              >
                <input
                  aria-label="LeetCode username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Username"
                  className={`${inputClass} min-w-0 flex-1`}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="submit"
                  className="rounded-xl bg-accent px-4 text-sm font-bold text-surface-800 transition hover:brightness-110 disabled:opacity-60"
                  disabled={busy !== null || !username.trim()}
                >
                  {busy === "connect-username" ? "Connecting…" : "Connect"}
                </button>
              </form>
              <button
                type="button"
                aria-haspopup="dialog"
                disabled={busy !== null}
                onClick={() => tokenDialog.current?.showModal()}
                className="mt-auto flex items-center justify-between border-t border-stroke pt-3 text-sm font-medium text-accent hover:underline"
              >
                Sync full history with cookies <span aria-hidden="true">→</span>
              </button>
            </div>
          )}
        </section>

        {/* Solved tile */}
        <section
          aria-label="Solved problems"
          className={`${tileClass} p-5 text-center sm:p-6 lg:col-span-4 lg:text-left`}
        >
          <p className="text-[11px] font-semibold tracking-[0.22em] text-foreground-600-subtle uppercase">
            Solved total
          </p>
          <p className="mt-2 text-6xl font-extrabold tracking-tight text-foreground-900">
            {data.solved.total}
          </p>
          <p className="mt-1 text-sm text-foreground-600">
            of {data.catalogByDifficulty.total} catalog problems
          </p>
          <div
            className="mt-5 flex h-2.5 overflow-hidden rounded-full bg-surface-800"
            role="img"
            aria-label={`Easy ${data.solved.Easy}, Medium ${data.solved.Medium}, Hard ${data.solved.Hard}`}
          >
            <span
              className="h-full bg-emerald-400"
              style={{ width: segPct(data.solved.Easy) }}
            />
            <span
              className="h-full bg-amber-400"
              style={{ width: segPct(data.solved.Medium) }}
            />
            <span
              className="h-full bg-rose-400"
              style={{ width: segPct(data.solved.Hard) }}
            />
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-xl font-extrabold text-emerald-300">
                {data.solved.Easy}
              </p>
              <p className="text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                Easy
              </p>
            </div>
            <div>
              <p className="text-xl font-extrabold text-amber-300">
                {data.solved.Medium}
              </p>
              <p className="text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                Medium
              </p>
            </div>
            <div>
              <p className="text-xl font-extrabold text-rose-300">
                {data.solved.Hard}
              </p>
              <p className="text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                Hard
              </p>
            </div>
          </div>
        </section>

        <section
          aria-label="Day streak"
          className={`${tileClass} flex flex-col p-5 lg:col-span-3`}
        >
          <p className="text-[11px] font-semibold tracking-[0.22em] text-foreground-600-subtle uppercase">
            Streak
          </p>
          <div className="mt-3 flex flex-1 flex-col items-center text-center">
            <p className="text-5xl leading-none font-extrabold tracking-tight text-foreground-900">
              {data.streakDays}
            </p>
            <p className="mt-1.5 text-[11px] font-semibold tracking-[0.22em] text-foreground-600-subtle uppercase">
              Day streak
            </p>
            <div
              className="mt-4 flex gap-2"
              role="img"
              aria-label={`Practiced ${practicedLast7} of the last 7 days`}
            >
              {data.recentDays.map((d) => (
                <div
                  key={d.date}
                  className="flex flex-col items-center gap-1.5"
                  title={d.date}
                >
                  <span
                    data-day-dot=""
                    data-practiced={d.practiced ? "true" : "false"}
                    className={`size-3 rounded-full ${
                      d.practiced
                        ? "bg-accent shadow-[0_0_10px_var(--color-primary-ring)]"
                        : d.isToday
                          ? "border border-accent/70 bg-surface-800"
                          : "border border-stroke bg-surface-800"
                    }`}
                  />
                  <span className="text-[10px] font-semibold text-foreground-600-subtle">
                    {d.weekday}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-auto grid w-full grid-cols-2 divide-x divide-stroke rounded-xl border border-stroke bg-surface-800">
              <div className="px-3 py-2.5">
                <p className="text-lg font-extrabold text-foreground-900">
                  {data.bestStreakDays}
                </p>
                <p className="mt-0.5 text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                  Best streak
                </p>
              </div>
              <div className="px-3 py-2.5">
                <p className="text-lg font-extrabold text-foreground-900">
                  {practicedLast7}/7
                </p>
                <p className="mt-0.5 text-[10px] font-semibold tracking-[0.18em] text-foreground-600-subtle uppercase">
                  Last 7 days
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Due, recent plans, topic mastery, waiting in one ordered grid */}
      <div className="grid items-start gap-4 lg:grid-cols-2 lg:items-stretch">
        <section
          aria-label="Due reviews"
          className={`${tileClass} flex h-full flex-col p-5`}
        >
          <h2 className="shrink-0 text-base font-semibold text-foreground-900">
            Due for review{" "}
            <span className="text-accent">{data.dueReviews.length}</span>
          </h2>
          {data.dueReviews.length === 0 ? (
            <p className="mt-3 rounded-xl border border-stroke bg-surface-800 p-4 text-sm text-foreground-600">
              Nothing due right now. Add a problem to practice from a research
              plan and it will show up here when it is time to revisit it.
            </p>
          ) : (
            <section
              ref={dueListRef}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Allow keyboard scrolling of overflow cards.
              tabIndex={0}
              aria-label="Due reviews list"
              className="scrollbar-minimal mt-3 -mr-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-3"
              style={dueListMaxH ? { maxHeight: dueListMaxH } : undefined}
            >
              {data.dueReviews.map((r) => (
                <article
                  key={r.reviewId}
                  className="rounded-xl border border-stroke bg-surface-800 p-4"
                >
                  <div className="flex flex-wrap items-start gap-2">
                    <h3 className="min-w-0 flex-1 text-sm font-semibold break-words text-foreground-900">
                      {r.frontendId ? (
                        <span className="mr-2 text-foreground-600">
                          {r.frontendId}.
                        </span>
                      ) : null}
                      <a
                        href={`https://leetcode.com/problems/${r.titleSlug}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline-offset-4 hover:text-accent hover:underline"
                      >
                        {r.title}
                      </a>
                    </h3>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase ${difficultyClass[r.difficulty] ?? difficultyClass.Medium}`}
                    >
                      {r.difficulty}
                    </span>
                    <span className="text-xs text-foreground-600-subtle">
                      due {formatDate(r.dueAt)}
                      {r.overdue ? " · overdue" : ""}
                    </span>
                  </div>
                  {rated[r.reviewId] ? (
                    <p className="mt-2 text-xs text-emerald-400">
                      Logged. Next review scheduled.
                    </p>
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {RATINGS.map((rating) => (
                        <button
                          key={rating}
                          type="button"
                          className={ghostBtn}
                          disabled={busy !== null}
                          onClick={() =>
                            run(`rate-${r.reviewId}-${rating}`, async () => {
                              await logDsaAttempt({
                                problemId: r.problemId,
                                rating,
                              });
                              setRated((prev) => ({
                                ...prev,
                                [r.reviewId]: true,
                              }));
                            })
                          }
                        >
                          {rating === "AGAIN"
                            ? "Again"
                            : rating === "HARD"
                              ? "Hard"
                              : rating === "GOOD"
                                ? "Good"
                                : "Easy"}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={ghostBtn}
                        disabled={busy !== null}
                        onClick={() =>
                          run(`snooze-${r.reviewId}`, async () => {
                            await snoozeDsaReview(r.reviewId, 3);
                          })
                        }
                      >
                        Snooze 3d
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </section>
          )}
        </section>

        {data.topicMastery.length > 0 ? (
          <section
            ref={(el) => {
              topicRef.current = el;
            }}
            aria-label="Topic mastery"
            className={`${tileClass} order-3 self-start p-5`}
          >
            <h2 className="text-base font-semibold text-foreground-900">
              Topic mastery
            </h2>
            <ul className="mt-4 space-y-3">
              {data.topicMastery.map((t) => {
                const pct =
                  t.total > 0 ? Math.round((t.solved / t.total) * 100) : 0;
                return (
                  <li key={t.slug}>
                    <div className="flex items-baseline gap-3 text-sm">
                      <span className="min-w-0 flex-1 truncate text-foreground-900">
                        {t.name}
                      </span>
                      <span className="shrink-0 text-xs text-foreground-600-subtle">
                        {t.solved}/{t.total} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[var(--color-btn-primary-from)] to-[var(--color-btn-primary-to)]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <Suspense
          fallback={
            <div
              className={`${tileClass} order-2 min-h-48 motion-safe:animate-pulse`}
            />
          }
        >
          <PlanTiles
            plans={plans}
            waitingMaxH={waitingMaxH}
            busy={busy}
            run={run}
          />
        </Suspense>
      </div>
    </div>
  );
}

function PlanTiles({
  plans,
  waitingMaxH,
  busy,
  run,
}: {
  plans: Promise<DsaPlanData>;
  waitingMaxH: number | undefined;
  busy: string | null;
  run: (label: string, fn: () => Promise<void>) => Promise<void>;
}) {
  const data = use(plans);
  return (
    <>
      {data.recentPlans.length > 0 ? (
        <section
          aria-label="Recent plans"
          className={`${tileClass} flex h-full flex-col p-5 order-2`}
        >
          <h2 className="text-base font-semibold text-foreground-900">
            Recent plans
          </h2>
          <section
            className="scrollbar-minimal mt-4 -mr-3 max-h-[21rem] min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-3 lg:max-h-none"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Allow keyboard scrolling of overflow plans.
            tabIndex={0}
            aria-label="Recent plans list"
          >
            {data.recentPlans.map((p) => (
              <Link
                key={p.id}
                href={`/research/dsa?sessionId=${p.sessionId}`}
                className="group block rounded-xl border border-stroke bg-surface-800 p-4 transition hover:border-accent"
              >
                <p className="font-semibold break-words text-foreground-900 group-hover:text-accent">
                  {p.goal}
                </p>
                <p className="mt-1.5 text-xs text-foreground-600-subtle">
                  {p.recommendationCount} problems
                  {p.targetCompany ? ` · ${p.targetCompany}` : ""} ·{" "}
                  {formatDate(p.createdAt)}
                </p>
                <p className="mt-2 text-xs font-medium text-accent">
                  Open session →
                </p>
              </Link>
            ))}
          </section>
        </section>
      ) : null}

      {/* Waiting from your plans second, vertical stack */}
      {data.pendingRecommendations.length > 0 ? (
        <section
          aria-label="From your plans"
          className={`${tileClass} flex flex-col p-5 order-4`}
          style={waitingMaxH ? { maxHeight: waitingMaxH } : undefined}
        >
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="min-w-0 flex-1 text-base font-semibold text-foreground-900">
              Waiting from your plans{" "}
              <span className="text-accent">
                {data.pendingRecommendations.length}
              </span>
            </h2>
            <Link
              href="/dsa/problems"
              className="text-xs font-medium text-accent underline-offset-4 hover:underline"
            >
              View all problems
            </Link>
          </div>
          <section
            className="scrollbar-minimal mt-4 -mr-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-3"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: Allow keyboard scrolling of overflow recommendations.
            tabIndex={0}
            aria-label="Waiting plans list"
          >
            {data.pendingRecommendations.map((rec, index) => (
              <article
                key={rec.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-stroke bg-surface-800 p-4"
              >
                <span
                  aria-hidden="true"
                  className="w-8 shrink-0 text-center text-xl font-extrabold text-accent/70"
                >
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold break-words text-foreground-900">
                    {rec.frontendId ? (
                      <span className="mr-2 text-foreground-600">
                        {rec.frontendId}.
                      </span>
                    ) : null}
                    <a
                      href={`https://leetcode.com/problems/${rec.titleSlug}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline-offset-4 hover:text-accent hover:underline"
                    >
                      {rec.title}
                    </a>{" "}
                    <span
                      className={`ml-1 rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase ${difficultyClass[rec.difficulty] ?? difficultyClass.Medium}`}
                    >
                      {rec.difficulty}
                    </span>
                    <span className="ml-1 text-xs font-normal text-foreground-600-subtle">
                      {rec.kind === "review" ? "review" : "new"}
                    </span>
                  </p>
                  <p
                    className="mt-1 line-clamp-2 text-sm break-words text-foreground-600"
                    title={rec.reason}
                  >
                    {rec.reason}
                  </p>
                </div>
                <button
                  type="button"
                  className={ghostBtn}
                  disabled={busy !== null}
                  onClick={() =>
                    run(`add-${rec.id}`, async () => {
                      await addDsaProblemToPractice(rec.titleSlug);
                    })
                  }
                >
                  Add to practice
                </button>
              </article>
            ))}
          </section>
        </section>
      ) : null}
    </>
  );
}
