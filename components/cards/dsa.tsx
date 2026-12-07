"use client";

import { useState } from "react";
import type {
  DsaPlanPayload,
  DsaProblemPayload,
} from "@/lib/research/dsa-schema";

const difficultyClass: Record<string, string> = {
  Easy: "border-emerald-500/30 bg-emerald-500/15 text-emerald-400",
  Medium: "border-amber-500/30 bg-amber-500/15 text-amber-400",
  Hard: "border-rose-500/30 bg-rose-500/15 text-rose-400",
};

interface DsaProblemCardProps {
  problem: DsaProblemPayload;
  /** When provided, shows an "Add to practice" button. */
  onAddToPractice?: (titleSlug: string) => Promise<void> | void;
  /** Stored recommendation status, when shown outside its research session. */
  practiceStatus?: string;
}

export function DsaProblemCard({
  problem,
  onAddToPractice,
  practiceStatus,
}: DsaProblemCardProps) {
  const isDone = practiceStatus === "DONE";
  const [added, setAdded] = useState(
    () => practiceStatus === "IN_PRACTICE" || practiceStatus === "DONE",
  );
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeUrl =
    problem.url && /^https?:\/\//i.test(problem.url)
      ? problem.url
      : `https://leetcode.com/problems/${problem.titleSlug}/`;

  const handleAdd = async () => {
    if (!onAddToPractice || adding || added) return;
    setAdding(true);
    setError(null);
    try {
      await onAddToPractice(problem.titleSlug);
      setAdded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add to practice");
    } finally {
      setAdding(false);
    }
  };

  return (
    <article className="min-w-0 rounded-2xl border border-stroke bg-surface-800 p-4 shadow-lg sm:p-5">
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="min-w-0 text-base font-semibold break-words text-foreground-900">
            {problem.frontendId ? (
              <span className="mr-2 text-foreground-600">
                {problem.frontendId}.
              </span>
            ) : null}
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:text-accent hover:underline"
            >
              {problem.title}
            </a>
          </h4>
          <p className="mt-1.5 text-sm leading-relaxed break-words text-foreground-600">
            {problem.reason}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs font-semibold ${difficultyClass[problem.difficulty] ?? difficultyClass.Medium}`}
        >
          {problem.difficulty}
        </span>
        {problem.kind === "review" ? (
          <span className="shrink-0 rounded-lg border border-sky-500/30 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-400">
            Review
            {problem.reviewDueAt
              ? ` · due ${problem.reviewDueAt.slice(0, 10)}`
              : ""}
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
        {problem.topicTags.map((tag) => (
          <span
            key={tag}
            className="rounded-lg border border-stroke bg-surface-700 px-2.5 py-1 text-xs font-medium text-foreground-600"
          >
            {tag}
          </span>
        ))}
        {problem.companyTags.map((tag) => (
          <span
            key={`company-${tag}`}
            className="rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent"
          >
            {tag}
          </span>
        ))}
        {problem.estimatedMinutes ? (
          <span className="text-xs text-foreground-600-subtle">
            ~{problem.estimatedMinutes} min
          </span>
        ) : null}
        <span className="text-xs text-foreground-600-subtle">
          #{problem.priority}
        </span>
      </div>

      {onAddToPractice ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleAdd}
            disabled={adding || added}
            className="rounded-lg bg-gradient-to-br from-[var(--color-btn-primary-from)] to-[var(--color-btn-primary-to)] px-4 py-2 text-sm font-semibold text-[var(--color-btn-primary-text)] transition hover:brightness-105 disabled:cursor-wait disabled:opacity-60"
          >
            {isDone
              ? "Done"
              : added
                ? "Added to practice"
                : adding
                  ? "Adding…"
                  : "Add to practice"}
          </button>
          {error ? (
            <span className="text-xs text-rose-400">{error}</span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

interface DsaPlanPanelProps {
  plan: DsaPlanPayload;
  /** Problems actually received so far in this stream. */
  receivedCount?: number;
}

export function DsaPlanPanel({ plan, receivedCount }: DsaPlanPanelProps) {
  const mix = plan.difficultyMix;
  return (
    <section
      aria-label="Practice plan"
      className="rounded-2xl border border-stroke bg-surface-800 p-5 shadow-lg"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-base font-semibold break-words text-foreground-900">
          {plan.goal}
        </h3>
        <span className="rounded-xl bg-surface-700 px-2.5 py-1 text-xs font-medium text-foreground-600">
          {receivedCount ?? plan.totalProblems} of {plan.totalProblems} problems
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground-600">
        {plan.targetCompany ? <span>Target: {plan.targetCompany}</span> : null}
        <span>
          {plan.weeks} weeks · {plan.hoursPerWeek}h/week
        </span>
        {mix ? (
          <span>
            Easy {mix.Easy ?? 0} · Medium {mix.Medium ?? 0} · Hard{" "}
            {mix.Hard ?? 0}
          </span>
        ) : null}
      </div>

      {plan.focusTags.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {plan.focusTags.map((tag) => (
            <span
              key={tag}
              className="rounded-lg border border-stroke bg-surface-700 px-2.5 py-1 text-xs font-medium text-foreground-600"
            >
              {tag}
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-4 space-y-3 text-sm leading-relaxed text-foreground-600">
        <div>
          <p className="mb-1 text-xs font-semibold tracking-wide text-foreground-900 uppercase">
            Why this many problems
          </p>
          <p className="break-words">{plan.countRationale}</p>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold tracking-wide text-foreground-900 uppercase">
            Why these problems
          </p>
          <p className="break-words">{plan.planRationale}</p>
        </div>
      </div>
    </section>
  );
}
