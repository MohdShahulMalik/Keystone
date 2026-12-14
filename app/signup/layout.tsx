import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSessionUserId } from "@/lib/session-guard";

export default async function SignupPageLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (await getSessionUserId()) redirect("/job");

  // Keep in sync with app/login/layout.tsx — the Google button must vanish
  // when OAuth credentials are not configured.
  const googleEnabled = Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
  );

  return (
    <>
      {googleEnabled ? null : (
        <style>{".keystone-google-signin { display: none !important; }"}</style>
      )}
      {children}
    </>
  );
}
