import { getJobListings } from "@/app/actions/jobs";
import { ActivityHeatmapCard } from "@/components/dashboard/activity-heatmap";
import { AgentStatusCard } from "@/components/dashboard/agent-status";
import { ConversionCard } from "@/components/dashboard/conversion";
import { HeroMetricCard } from "@/components/dashboard/hero-metric";
import { LatestTrackedCard } from "@/components/dashboard/latest-tracked";
import { PipelineCard } from "@/components/dashboard/pipeline";
import { SalarySpreadCard } from "@/components/dashboard/salary-spread";
import type { DashboardSession } from "@/lib/dashboard/metrics";
import { db } from "@/lib/db";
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
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({ createdAt: r.createdAt, toStatus: r.toStatus }));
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

export default async function DashboardPage() {
  const userId = await requireUserId();
  const [listings, sessions, statusChanges] = await Promise.all([
    getJobListings(),
    getRecentSessions(userId),
    getStatusChanges(userId),
  ]);

  return (
    <div className="min-h-screen overflow-x-clip bg-ink font-display text-body antialiased selection:bg-[rgba(0,184,214,0.3)] selection:text-[#EAFBFF]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-8 sm:py-12">
        <main className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-6 [&>section]:min-w-0">
          <HeroMetricCard listings={listings} />
          <ConversionCard listings={listings} />
          <PipelineCard listings={listings} />
          <ActivityHeatmapCard changes={statusChanges} />
          <LatestTrackedCard listings={listings} />
          <SalarySpreadCard listings={listings} />
          <AgentStatusCard sessions={sessions} tracked={listings.length} />
        </main>

        <p className="mt-8 text-center font-mono text-[11px] leading-[1.4] text-body/45">
          Keystone · data refreshed just now
        </p>
      </div>
    </div>
  );
}
