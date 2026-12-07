"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  addDsaProblemToPractice,
  connectLeetCodeWithCookies,
  connectLeetCodeWithUsername,
  disconnectLeetCode,
  logDsaAttempt,
  snoozeDsaReview,
  syncLeetCodeNow,
} from "@/app/actions/leetcode";
import type { DsaDashboardData } from "@/lib/leetcode/queries";

const inputClass =
  "w-full rounded-xl border border-stroke bg-surface-800 px-4 py-3 text-sm text-foreground-900 outline-none transition-[border-color,box-shadow] placeholder:text-foreground-600-subtle focus:border-accent focus:shadow-[0_0_0_3px_var(--color-primary-ring)]";

const primaryBtn =
  "rounded-xl bg-gradient-to-br from-[var(--color-btn-primary-from)] to-[var(--color-btn-primary-to)] px-4 py-2.5 text-sm font-semibold text-[var(--color-btn-primary-text)] transition hover:brightness-105 disabled:cursor-wait disabled:opacity-60";

const ghostBtn =
  "rounded-lg border border-stroke bg-surface-800 px-3 py-2 text-xs font-medium text-foreground-600 transition hover:text-foreground-900 disabled:opacity-50";

const RATINGS = ["AGAIN", "HARD", "GOOD", "EASY"] as const;

function formatDate(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function DsaClient({ data }: { data: DsaDashboardData }) {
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
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [syncing, router]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 flex-1 text-xl font-semibold text-foreground-900">
          DSA practice
        </h1>
        <Link
          href="/research/dsa"
          className="rounded-xl bg-gradient-to-br from-[var(--color-btn-primary-from)] to-[var(--color-btn-primary-to)] px-4 py-2.5 text-sm font-semibold text-[var(--color-btn-primary-text)] transition hover:brightness-105"
        >
          Plan problems with AI
        </Link>
      </div>

      {error ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-4 py-2 text-sm text-rose-400">
          {error}
        </p>
      ) : null}

      {/* LeetCode connection */}
      <section
        aria-label="LeetCode connection"
        className="rounded-2xl border border-stroke bg-surface-700 p-5 shadow-lg"
      >
        <h2 className="text-base font-semibold text-foreground-900">
          LeetCode account
        </h2>
        {account ? (
          <div className="mt-3 space-y-3 text-sm text-foreground-600">
            <p>
              <span className="font-medium text-foreground-900">
                {account.username}
              </span>{" "}
              · {account.isPremium ? "Premium" : "Free"} ·{" "}
              {account.hasCookies ? "cookie connection" : "username only"}
            </p>
            <p>
              Status:{" "}
              <span className="font-medium text-foreground-900 capitalize">
                {account.syncStatus}
              </span>
              {account.lastSyncedAt
                ? ` · last synced ${formatDate(account.lastSyncedAt)}`
                : " · not synced yet"}
            </p>
            {account.syncStatus === "expired" ? (
              <p className="text-rose-400">
                Your LeetCode cookies expired. Disconnect and reconnect with
                fresh cookies below.
              </p>
            ) : null}
            {account.lastError && account.syncStatus === "error" ? (
              <p className="text-amber-400">{account.lastError}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={primaryBtn}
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
                className={ghostBtn}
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
          <div className="mt-3 space-y-5">
            <p className="text-sm text-foreground-600">
              Connect LeetCode so the research agent can see what you have
              already solved and plan around your gaps. Cookie connection reads
              your full solved list. Username-only reads your public stats and
              recent solves.
            </p>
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
                className={`${primaryBtn} mt-2`}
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
                    Click any request to leetcode.com, open Headers, and copy
                    the whole <code>Cookie:</code> header value. Pasting the
                    full “Copy as cURL” command also works.
                  </li>
                  <li>
                    Cookies are encrypted at rest, only sent to leetcode.com,
                    and never shown to the AI agent.
                  </li>
                </ol>
              </details>
            </div>
            <div className="border-t border-stroke pt-4">
              <label
                htmlFor="leetcode-username"
                className="mb-2 block text-sm font-medium text-foreground-900"
              >
                Or connect by username
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="leetcode-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="your-leetcode-username"
                  className={`${inputClass} max-w-xs`}
                />
                <button
                  type="button"
                  className={ghostBtn}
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
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Stats */}
      <section
        aria-label="Progress"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      >
        {[
          { label: "Solved", value: `${data.solved.total}` },
          {
            label: "Easy / Med / Hard",
            value: `${data.solved.Easy} / ${data.solved.Medium} / ${data.solved.Hard}`,
          },
          { label: "Due for review", value: `${data.dueReviews.length}` },
          { label: "Day streak", value: `${data.streakDays}` },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-2xl border border-stroke bg-surface-800 p-4"
          >
            <p className="text-2xl font-bold text-foreground-900">{s.value}</p>
            <p className="mt-1 text-xs text-foreground-600-subtle">{s.label}</p>
          </div>
        ))}
      </section>

      {/* Due reviews */}
      <section aria-label="Due reviews" className="space-y-3">
        <h2 className="text-base font-semibold text-foreground-900">
          Due for review{" "}
          <span className="text-sm font-normal text-foreground-600-subtle">
            ({data.dueReviews.length} due · {data.upcomingCount} in the next
            week · {data.practiceCount} in practice)
          </span>
        </h2>
        {data.dueReviews.length === 0 ? (
          <p className="rounded-2xl border border-stroke bg-surface-800 p-4 text-sm text-foreground-600">
            Nothing due right now. Add a problem to practice from a research
            plan and it will show up here when it is time to revisit it.
          </p>
        ) : (
          data.dueReviews.map((r) => (
            <article
              key={r.reviewId}
              className="rounded-2xl border border-stroke bg-surface-800 p-4"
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
                <span className="text-xs text-foreground-600-subtle">
                  {r.difficulty} · due {formatDate(r.dueAt)}
                  {r.overdue ? " (overdue)" : ""}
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
                          setRated((prev) => ({ ...prev, [r.reviewId]: true }));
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
          ))
        )}
      </section>

      {/* Pending recommendations */}
      {data.pendingRecommendations.length > 0 ? (
        <section aria-label="From your plans" className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="min-w-0 flex-1 text-base font-semibold text-foreground-900">
              Waiting from your plans
            </h2>
            <Link
              href="/dsa/problems"
              className="text-xs font-medium text-accent underline-offset-4 hover:underline"
            >
              View all problems
            </Link>
          </div>
          {data.pendingRecommendations.map((rec) => (
            <article
              key={rec.id}
              className="flex flex-wrap items-start gap-3 rounded-2xl border border-stroke bg-surface-800 p-4"
            >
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
                  <span className="text-xs font-normal text-foreground-600-subtle">
                    {rec.difficulty} ·{" "}
                    {rec.kind === "review" ? "review" : "new"}
                  </span>
                </p>
                <p className="mt-1 text-sm break-words text-foreground-600">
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
      ) : null}

      {/* Topic mastery */}
      {data.topicMastery.length > 0 ? (
        <section aria-label="Topic mastery" className="space-y-3">
          <h2 className="text-base font-semibold text-foreground-900">
            Topic mastery
          </h2>
          <div className="rounded-2xl border border-stroke bg-surface-800 p-4">
            <ul className="space-y-2.5">
              {data.topicMastery.map((t) => {
                const pct =
                  t.total > 0 ? Math.round((t.solved / t.total) * 100) : 0;
                return (
                  <li key={t.slug} className="flex items-center gap-3 text-sm">
                    <span className="w-36 shrink-0 truncate text-foreground-900">
                      {t.name}
                    </span>
                    <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-700">
                      <span
                        className="block h-full rounded-full bg-gradient-to-r from-[var(--color-btn-primary-from)] to-[var(--color-btn-primary-to)]"
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="shrink-0 text-xs text-foreground-600-subtle">
                      {t.solved}/{t.total} ({pct}%)
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      ) : null}

      {/* Recent plans */}
      {data.recentPlans.length > 0 ? (
        <section aria-label="Recent plans" className="space-y-3">
          <h2 className="text-base font-semibold text-foreground-900">
            Recent plans
          </h2>
          <ul className="space-y-2">
            {data.recentPlans.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/research/dsa?sessionId=${p.sessionId}`}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-stroke bg-surface-800 px-4 py-3 text-sm transition hover:border-accent"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground-900">
                    {p.goal}
                    {p.targetCompany ? ` · ${p.targetCompany}` : ""}
                  </span>
                  <span className="text-xs text-foreground-600-subtle">
                    {p.recommendationCount} problems · {formatDate(p.createdAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
