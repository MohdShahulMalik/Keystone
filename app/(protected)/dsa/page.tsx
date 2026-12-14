import { redirect } from "next/navigation";
import { getDsaDashboard, getDsaPlans } from "@/lib/leetcode/queries";
import { getSessionUserId } from "@/lib/session-guard";
import { DsaClient } from "./DsaClient";

export default async function DsaPage() {
  const userId = await getSessionUserId();
  if (!userId) redirect("/login");

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-12 sm:px-6">
      <DsaClient
        dashboard={getDsaDashboard(userId)}
        plans={getDsaPlans(userId)}
      />
    </div>
  );
}
