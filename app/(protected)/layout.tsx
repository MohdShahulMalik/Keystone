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
      {children}
    </>
  );
}
