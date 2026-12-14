import { Suspense } from "react";
import { ActivityHeatmapCard } from "@/components/dashboard/activity-heatmap";
import { AgentStatusCard } from "@/components/dashboard/agent-status";
import { ConversionCard } from "@/components/dashboard/conversion";
import { HeroMetricCard } from "@/components/dashboard/hero-metric";
import { LatestTrackedCard } from "@/components/dashboard/latest-tracked";
import { PipelineCard } from "@/components/dashboard/pipeline";
import { SalarySpreadCard } from "@/components/dashboard/salary-spread";
import {
  countStatuses,
  type DashboardSession,
  type JobListing,
} from "@/lib/dashboard/metrics";
import { db } from "@/lib/db";
import { getDbReadTimeoutMs, withResilientDb } from "@/lib/db-errors";
import { requireUserId } from "@/lib/session-guard";

export const metadata = {
  title: "Job stats · Keystone",
  description: "Hunt overview — pipeline, conversion, activity and agents.",
};

const HEATMAP_WINDOW_DAYS = 12 * 7;

async function getStatusChanges(userId: string) {
  try {
    const since = new Date(Date.now() - HEATMAP_WINDOW_DAYS * 86400000);
    const rows = await db.jobStatusChange.findMany({
      where: {
        listing: { userId },
        createdAt: { gte: since },
      },
      select: { createdAt: true, toStatus: true },
    });
    return rows;
  } catch (error) {
    console.error("[dashboard] getStatusChanges failed:", error);
    return [];
  }
}

async function getRecentSessions(userId: string): Promise<DashboardSession[]> {
  try {
    const rows = await db.searchSession.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        title: true,
        status: true,
        resultCount: true,
        createdAt: true,
        _count: { select: { children: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      status: String(r.status),
      resultCount: r.resultCount,
      createdAt: r.createdAt,
      subagents: r._count.children,
    }));
  } catch (error) {
    console.error("[dashboard] getRecentSessions failed:", error);
    return [];
  }
}

async function getDashboardListings(userId: string): Promise<JobListing[]> {
  try {
    return await withResilientDb(
      () =>
        db.jobListing.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            title: true,
            company: true,
            salary: true,
            status: true,
            createdAt: true,
          },
        }),
      getDbReadTimeoutMs(),
    );
  } catch (error) {
    console.error("[dashboard] getDashboardListings failed:", error);
    return [];
  }
}

type ListingProps = { data: Promise<JobListing[]> };

async function Overview({ data }: ListingProps) {
  const listings = await data;
  const counts = countStatuses(listings);
  return (
    <>
      <HeroMetricCard listings={listings} counts={counts} />
      <ConversionCard counts={counts} />
      <PipelineCard counts={counts} />
    </>
  );
}

async function Details({ data }: ListingProps) {
  const listings = await data;
  return (
    <>
      <LatestTrackedCard listings={listings} />
      <SalarySpreadCard listings={listings} />
    </>
  );
}

async function Activity({ userId }: { userId: string }) {
  return <ActivityHeatmapCard changes={await getStatusChanges(userId)} />;
}

async function Agents({ userId, data }: ListingProps & { userId: string }) {
  const [sessions, listings] = await Promise.all([
    getRecentSessions(userId),
    data,
  ]);
  return <AgentStatusCard sessions={sessions} tracked={listings.length} />;
}

function Placeholder({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`min-h-48 rounded-2xl bg-body/5 motion-safe:animate-pulse ${className}`}
    />
  );
}

export default async function DashboardPage() {
  const userId = await requireUserId();
  const listings = getDashboardListings(userId);

  return (
    <div className="min-h-screen overflow-x-clip bg-ink font-display text-body antialiased selection:bg-[rgba(0,184,214,0.3)] selection:text-[#EAFBFF]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-8 sm:py-12">
        <main className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-6 [&>section]:min-w-0">
          <Suspense
            fallback={
              <>
                <Placeholder className="sm:col-span-2 lg:col-span-3 lg:row-span-2" />
                <Placeholder className="sm:col-span-2 lg:col-span-3" />
                <Placeholder className="lg:col-span-2" />
              </>
            }
          >
            <Overview data={listings} />
          </Suspense>
          <Suspense
            fallback={<Placeholder className="sm:col-span-2 lg:col-span-4" />}
          >
            <Activity userId={userId} />
          </Suspense>
          <Suspense
            fallback={
              <>
                <Placeholder className="lg:col-span-2" />
                <Placeholder className="lg:col-span-2" />
              </>
            }
          >
            <Details data={listings} />
          </Suspense>
          <Suspense fallback={<Placeholder className="sm:col-span-2" />}>
            <Agents userId={userId} data={listings} />
          </Suspense>
        </main>
        <p className="mt-8 text-center font-mono text-[11px] leading-[1.4] text-body/45">
          Keystone · data refreshed just now
        </p>
      </div>
    </div>
  );
}
