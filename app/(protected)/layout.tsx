import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { TopNav } from "@/components/TopNav";
import { getSessionUserId } from "@/lib/session-guard";

export default async function ProtectedLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (!(await getSessionUserId())) redirect("/login");
  return (
    <>
      <TopNav />
      {/* Clearance for the fixed bottom tab bar below lg. */}
      <div className="pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0">
        {children}
      </div>
    </>
  );
}
