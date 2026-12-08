import { redirect } from "next/navigation";

/** The stats page moved from /dashboard to /job. Keep old links working. */
export default function DashboardRedirect() {
  redirect("/job");
}
