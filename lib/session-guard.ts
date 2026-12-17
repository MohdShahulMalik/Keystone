import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { cache } from "react";

/**
 * Resolves the authenticated user's id from the incoming request's session,
 * or null when the caller is not authenticated (or there is no request
 * context — e.g. a background pipeline or a direct test invocation).
 */
export const getSessionUserId = cache(async (): Promise<string | null> => {
  try {
    const requestHeaders = await headers();
    if (!getSessionCookie(requestHeaders)) return null;
    const { auth } = await import("@/lib/auth");
    const session = await auth.api.getSession({ headers: requestHeaders });
    return session?.user?.id ?? null;
  } catch (error) {
    // Let Next.js switch to request-time rendering instead of treating its
    // prerender bailout as an unauthenticated session.
    unstable_rethrow(error);
    return null;
  }
});

/**
 * Server Action / Server Component guard. Throws ("Unauthorized") unless a
 * valid Better Auth session exists. Returns the session user's id so callers
 * never have to trust a client-supplied userId.
 */
export async function requireUserId(): Promise<string> {
  const userId = await getSessionUserId();
  if (!userId) throw new Error("Unauthorized");
  return userId;
}
