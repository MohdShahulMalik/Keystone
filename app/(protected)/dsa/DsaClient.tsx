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

export function DsaClient({
  dashboard,
  plans,
}: {
  dashboard: Promise<DsaDashboardData>;
  plans: Promise<DsaPlanData>;
}) {
  const data = use(dashboard);
  const router = useRouter();
  const [cookieText, setCookieText] = useState("");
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
                  Your LeetCode cookies expired. Disconnect and reconnect with
                  fresh cookies below.
                </p>
              ) : null}
              {account.lastError && account.syncStatus === "error" ? (
                <p className="mt-3 text-sm text-amber-300">
                  {account.lastError}
                </p>
              ) : null}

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
            <div className="relative">
              <p className="text-3xl font-extrabold tracking-tight text-foreground-900">
                Not linked<span className="text-accent">.</span>
              </p>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-foreground-600">
                Link LeetCode and the agent plans around what you have already
                solved. Cookie link reads your full solved list. Username link
                reads public stats and recent solves.
              </p>
              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="leetcode-cookies"
                    className="mb-2 block text-sm font-medium text-foreground-900"
                  >
                    Paste your leetcode.com cookies
                  </label>
                  <textarea
                    id="leetcode-cookies"
                    value={cookieText}
                    onChange={(e) => setCookieText(e.target.value)}
                    rows={3}
                    placeholder="csrftoken=...; LEETCODE_SESSION=..."
                    className={inputClass}
                  />
                  <button
                    type="button"
                    className={`${primaryBtn} mt-2 w-full`}
                    disabled={busy !== null || !cookieText.trim()}
                    onClick={() =>
                      run("connect-cookies", async () => {
                        await connectLeetCodeWithCookies(cookieText);
                        setCookieText("");
                      })
                    }
                  >
                    {busy === "connect-cookies"
                      ? "Connecting…"
                      : "Connect with cookies"}
                  </button>
                  <details className="mt-3 text-sm text-foreground-600">
                    <summary className="cursor-pointer font-medium text-foreground-900">
                      How to copy your cookies
                    </summary>
                    <ol className="mt-2 list-decimal space-y-1 pl-5">
                      <li>Log in at leetcode.com in your browser.</li>
                      <li>Open devtools (F12), then the Network tab.</li>
                      <li>
                        Click any request to leetcode.com, open Headers, and
                        copy the whole <code>Cookie:</code> header value.
                        Pasting the full “Copy as cURL” command also works.
                      </li>
                      <li>
                        Cookies are encrypted at rest, only sent to
                        leetcode.com, and never shown to the AI agent.
                      </li>
                    </ol>
                  </details>
                </div>
                <div>
                  <label
                    htmlFor="leetcode-username"
                    className="mb-2 block text-sm font-medium text-foreground-900"
                  >
                    Or connect by username
                  </label>
                  <input
                    id="leetcode-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="your-leetcode-username"
                    className={inputClass}
                  />
                  <button
                    type="button"
                    className={`${ghostBtn} mt-2 w-full py-2.5`}
                    disabled={busy !== null || !username.trim()}
                    onClick={() =>
                      run("connect-username", async () => {
                        await connectLeetCodeWithUsername(username);
                        setUsername("");
                      })
                    }
                  >
                    {busy === "connect-username"
                      ? "Connecting…"
                      : "Connect by username"}
                  </button>
                  <p className="mt-3 text-xs leading-relaxed text-foreground-600-subtle">
                    Username mode never sees your password or cookies. You can
                    upgrade to a cookie link any time by disconnecting first.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Solved tile */}
        <section
          aria-label="Solved problems"
          className={`${tileClass} p-5 sm:p-6 lg:col-span-4`}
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
              className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]"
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
            className="mt-4 max-h-[21rem] min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1 lg:max-h-none [scrollbar-width:thin]"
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
            className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]"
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
