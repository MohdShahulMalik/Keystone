import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSessionUserId } from "@/lib/session-guard";

export default async function LoginPageLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (await getSessionUserId()) redirect("/job");

  // Hide the Google button when OAuth credentials are not configured —
  // leaving it visible turns a click into an opaque server error.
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
