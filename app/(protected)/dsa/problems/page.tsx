import { redirect } from "next/navigation";
import { getDsaProblemsLibrary } from "@/lib/leetcode/queries";
import { getSessionUserId } from "@/lib/session-guard";
import { DsaProblemsClient } from "./DsaProblemsClient";

export default async function DsaProblemsPage() {
  const userId = await getSessionUserId();
  if (!userId) redirect("/login");

  const items = await getDsaProblemsLibrary(userId);

  return (
    <main className="min-h-screen overflow-x-clip bg-surface-900 px-4 py-8 sm:px-6 lg:py-12">
      <div className="mx-auto max-w-3xl">
        <DsaProblemsClient initialItems={items} />
      </div>
    </main>
  );
}
