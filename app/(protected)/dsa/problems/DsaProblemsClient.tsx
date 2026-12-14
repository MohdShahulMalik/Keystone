"use client";

import Link from "next/link";
import { useDeferredValue, useMemo, useState } from "react";
import { addDsaProblemToPractice } from "@/app/actions/leetcode";
import { DsaProblemCard } from "@/components/cards/dsa";
import {
  type DsaLibraryFilters,
  type DsaLibraryItem,
  type DsaLibraryStatusFilter,
  dsaLibraryStatusCounts,
  filterDsaLibraryItems,
} from "@/lib/leetcode/library-filter";
import type {
  DsaDifficulty,
  DsaProblemPayload,
} from "@/lib/research/dsa-schema";

const STATUS_OPTIONS: Array<{
  value: DsaLibraryStatusFilter;
  label: string;
}> = [
  { value: "All", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "IN_PRACTICE", label: "In practice" },
  { value: "DONE", label: "Done" },
  { value: "SKIPPED", label: "Skipped" },
];

const PAGE_SIZE = 20;

function toCardPayload(item: DsaLibraryItem): DsaProblemPayload {
  const difficulty = (["Easy", "Medium", "Hard"] as const).includes(
    item.problem.difficulty as DsaDifficulty,
  )
    ? (item.problem.difficulty as DsaDifficulty)
    : "Medium";
  return {
    id: item.id,
    sessionId: item.plan?.sessionId ?? "",
    seq: item.priority,
    title: item.problem.title,
    titleSlug: item.problem.titleSlug,
    frontendId: item.problem.frontendId,
    difficulty,
    topicTags: item.problem.topicTags.map((t) => t.name),
    url: item.problem.url,
    kind: item.kind === "review" ? "review" : "new",
    reason: item.reason,
    priority: item.priority,
    estimatedMinutes: item.estimatedMinutes ?? undefined,
    companyTags: item.companyTags,
    reviewDueAt: null,
  };
}

function formatDate(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function DsaProblemsClient({
  initialItems,
}: {
  initialItems: DsaLibraryItem[];
}) {
  const [status, setStatus] = useState<DsaLibraryStatusFilter>("All");
  const [kind, setKind] = useState<DsaLibraryFilters["kind"]>("All");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const counts = useMemo(
    () => dsaLibraryStatusCounts(initialItems),
    [initialItems],
  );
  const filtered = useMemo(
    () =>
      filterDsaLibraryItems(initialItems, {
        status,
        kind,
        query: deferredQuery,
      }),
    [initialItems, status, kind, deferredQuery],
  );
  const visible = filtered.slice(0, visibleCount);

  const pickStatus = (next: DsaLibraryStatusFilter) => {
    setStatus(next);
    setVisibleCount(PAGE_SIZE);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 flex-1 text-xl font-semibold text-foreground-900">
          DSA problems{" "}
          <span className="text-sm font-normal text-foreground-600-subtle">
            {initialItems.length} from your research plans
          </span>
        </h1>
        <Link
          href="/research/dsa"
          className="rounded-xl border border-acc-cyan bg-acc-cyan px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:border-[#33C7DE] hover:bg-[#33C7DE]"
        >
          Plan new problems
        </Link>
      </div>

      {initialItems.length === 0 ? (
        <section className="rounded-2xl border border-stroke bg-surface-800 p-6 text-sm text-foreground-600">
          <p className="font-medium text-foreground-900">No problems yet.</p>
          <p className="mt-2">
            Run a DSA research session and every problem the agent picks lands
            here, like researched jobs land in Listings. You can add them to
            practice and track reviews from here.
          </p>
          <Link
            href="/research/dsa"
            className="mt-4 inline-block text-sm font-medium text-accent underline-offset-4 hover:underline"
          >
            Start DSA research
          </Link>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_OPTIONS.map((option) => {
              const active = status === option.value;
              const count =
                option.value === "All" ? counts.all : counts[option.value];
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickStatus(option.value)}
                  className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${
                    active
                      ? "border-filter-chip-active-border bg-gradient-to-br from-filter-chip-active-from to-filter-chip-active-to text-foreground-900 shadow-filter-chip-active"
                      : "border-stroke bg-surface-800 text-foreground-600 hover:border-accent hover:text-foreground-900"
                  }`}
                >
                  {option.label} ({count})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-3">
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              placeholder="Search title, topic, company, or plan goal..."
              aria-label="Search problems"
              className="min-w-48 flex-1 rounded-xl border border-stroke bg-surface-800 px-4 py-3 text-sm text-foreground-900 outline-none transition-[border-color,box-shadow] placeholder:text-foreground-600-subtle focus:border-accent focus:shadow-[0_0_0_3px_var(--color-primary-ring)]"
            />
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as DsaLibraryFilters["kind"]);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Filter by kind"
              className="rounded-xl border border-stroke bg-surface-800 px-4 py-3 text-sm text-foreground-900 outline-none transition-[border-color,box-shadow] focus:border-accent focus:shadow-[0_0_0_3px_var(--color-primary-ring)]"
            >
              <option value="All">New and reviews</option>
              <option value="new">New problems</option>
              <option value="review">Reviews</option>
            </select>
          </div>

          {filtered.length === 0 ? (
            <p className="rounded-2xl border border-stroke bg-surface-800 p-5 text-sm text-foreground-600">
              No problems match these filters.
            </p>
          ) : (
            <div className="space-y-4">
              {visible.map((item) => (
                <div key={item.id} className="space-y-1.5">
                  {item.plan ? (
                    <p className="px-1 text-xs text-foreground-600-subtle">
                      From{" "}
                      <Link
                        href={`/research/dsa?sessionId=${item.plan.sessionId}`}
                        className="font-medium text-accent underline-offset-4 hover:underline"
                      >
                        {item.plan.goal}
                        {item.plan.targetCompany
                          ? ` · ${item.plan.targetCompany}`
                          : ""}
                      </Link>{" "}
                      · {formatDate(item.createdAt)}
                    </p>
                  ) : null}
                  <DsaProblemCard
                    problem={toCardPayload(item)}
                    practiceStatus={item.status}
                    onAddToPractice={async (slug) => {
                      await addDsaProblemToPractice(slug);
                    }}
                  />
                </div>
              ))}
            </div>
          )}

          {filtered.length > visibleCount ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="rounded-xl border border-stroke bg-surface-800 px-6 py-2.5 text-sm font-semibold text-foreground-900 transition hover:bg-surface-700"
              >
                Load more ({filtered.length - visibleCount} remaining)
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
