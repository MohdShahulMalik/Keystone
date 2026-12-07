import { redirect } from "next/navigation";
import { getDsaDashboard } from "@/lib/leetcode/queries";
import { getSessionUserId } from "@/lib/session-guard";
import { DsaClient } from "./DsaClient";

export default async function DsaPage() {
  const userId = await getSessionUserId();
  if (!userId) redirect("/login");

  const data = await getDsaDashboard(userId);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-12 sm:px-6">
      <DsaClient data={data} />
    </div>
  );
}
