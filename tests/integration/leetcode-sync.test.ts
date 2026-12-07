// Intent: connecting with pasted cookies validates the session against
// LeetCode, stores only encrypted cookies, then syncs profile stats and
// the solved list into DsaUserProblem rows. Expired cookies land the
// account in "expired", never with plaintext anywhere.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const TEST_USER_ID = "user-1";
mock.module("@/lib/session-guard", () => ({
  requireUserId: mock(async () => TEST_USER_ID),
  getSessionUserId: mock(async () => TEST_USER_ID),
}));

import { connectLeetCodeWithCookies } from "@/app/actions/leetcode";
import { db } from "@/lib/db";
import {
  decryptLeetCodeSecret,
  encryptLeetCodeSecret,
  resetLeetCodeKeyCache,
} from "@/lib/leetcode/crypto";
import { syncLeetCodeAccount } from "@/lib/leetcode/sync";

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("expected a defined test value");
  return value;
}

const SESSION = "plain-session-value-123";
const CSRF = "plain-csrf-value-456";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const PROBLEM = (id: string) => ({
  questionFrontendId: id,
  title: `Problem ${id}`,
  titleSlug: `problem-${id}`,
  difficulty: "Easy",
  status: "AC",
  isPaidOnly: false,
  acRate: 0.5,
  topicTags: [{ name: "Array", slug: "array", id: "1" }],
});

/** Route GraphQL calls by inspecting the query text, like the real API. */
function stubFetch(signedIn = true) {
  const fetchMock = mock(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const q = body.query;
    if (q.includes("userStatus")) {
      return jsonResponse({
        data: {
          userStatus: signedIn
            ? { username: "maxum", isSignedIn: true, isPremium: false }
            : { username: "", isSignedIn: false, isPremium: false },
        },
      });
    }
    if (q.includes("userProfileUserQuestionProgressV2")) {
      return jsonResponse({
        data: {
          allQuestionsCount: [{ difficulty: "Easy", count: 900 }],
          matchedUser: {
            username: "maxum",
            submitStatsGlobal: {
              acSubmissionNum: [
                { difficulty: "Easy", count: 2, submissions: 3 },
              ],
              totalSubmissionNum: [
                { difficulty: "Easy", count: 900, submissions: 3 },
              ],
            },
            tagProblemCounts: {
              advanced: [],
              intermediate: [],
              fundamental: [
                { tagName: "Array", tagSlug: "array", problemsSolved: 2 },
              ],
            },
          },
          userProfileUserQuestionProgressV2: {
            numAcceptedQuestions: [{ difficulty: "Easy", count: 2 }],
            numFailedQuestions: [{ difficulty: "Easy", count: 0 }],
            numUntouchedQuestions: [{ difficulty: "Easy", count: 898 }],
          },
        },
      });
    }
    if (q.includes("userProgressQuestionList")) {
      return jsonResponse({
        data: { userProgressQuestionList: { totalNum: 0, questions: [] } },
      });
    }
    if (q.includes("problemsetQuestionList")) {
      return jsonResponse({
        data: {
          problemsetQuestionList: {
            total: 2,
            questions: [PROBLEM("1"), PROBLEM("2")],
          },
        },
      });
    }
    return jsonResponse({ data: {} });
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

interface AccountUpdate {
  where: { userId: string };
  data: Record<string, unknown>;
}

let accountUpdates: AccountUpdate[] = [];
let accountUpsert: {
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
} | null = null;

function stubDb() {
  const d = db as unknown as Record<string, Record<string, unknown>>;
  accountUpdates = [];
  accountUpsert = null;
  d.leetCodeAccount = {
    findUnique: mock(async () => ({
      id: "acct-1",
      userId: TEST_USER_ID,
      username: "maxum",
      isPremium: false,
      encryptedSession: encryptLeetCodeSecret(SESSION),
      encryptedCsrf: encryptLeetCodeSecret(CSRF),
      encryptedCfClearance: null,
      syncStatus: "idle",
      lastError: null,
      lastSyncedAt: null,
      profileJson: null,
      tagStatsJson: null,
    })),
    update: mock(async (args: AccountUpdate) => {
      accountUpdates.push(args);
      return {};
    }),
    upsert: mock(
      async (args: {
        create?: Record<string, unknown>;
        update?: Record<string, unknown>;
      }) => {
        accountUpsert = args;
        // subsequent sync reads see the freshly stored row
        d.leetCodeAccount.findUnique = mock(async () => ({
          id: "acct-1",
          userId: TEST_USER_ID,
          username: "maxum",
          isPremium: false,
          encryptedSession: encryptLeetCodeSecret(SESSION),
          encryptedCsrf: encryptLeetCodeSecret(CSRF),
          encryptedCfClearance: null,
          syncStatus: "idle",
          lastError: null,
          lastSyncedAt: null,
          profileJson: null,
          tagStatsJson: null,
        }));
        return {};
      },
    ),
  };
  d.dsaProblem = {
    count: mock(async () => 900), // catalog exists: ensureCatalog is a no-op
    findMany: mock(
      async (args?: { where?: { titleSlug?: { in: string[] } } }) => {
        const wanted = args?.where?.titleSlug?.in;
        const all = [
          { id: "prob-1", titleSlug: "problem-1" },
          { id: "prob-2", titleSlug: "problem-2" },
        ];
        return wanted ? all.filter((p) => wanted.includes(p.titleSlug)) : all;
      },
    ),
    upsert: mock(async () => ({})),
  };
  d.dsaCompanyProblem = {
    createMany: mock(async () => ({ count: 0 })),
  };
  d.dsaUserProblem = {
    upsert: mock(async () => ({})),
  };
}

async function waitFor(predicate: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting for condition");
}

const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.LEETCODE_ENCRYPTION_KEY = "cd".repeat(32);
  resetLeetCodeKeyCache();
  stubDb();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.LEETCODE_ENCRYPTION_KEY;
  resetLeetCodeKeyCache();
});

describe("LeetCode sync", () => {
  test("imports the solved list and marks the account synced", async () => {
    stubFetch(true);
    const result = await syncLeetCodeAccount(TEST_USER_ID);
    expect(result.ok).toBe(true);
    expect(result.solvedCount).toBe(2);

    const final = must(accountUpdates[accountUpdates.length - 1]);
    expect(final.data.syncStatus).toBe("synced");
    const profile = final.data.profileJson as { importedSolved: number };
    expect(profile.importedSolved).toBe(2);

    const upserts = (
      db as unknown as Record<
        string,
        { upsert: { mock: { calls: unknown[][] } } }
      >
    ).dsaUserProblem.upsert.mock.calls;
    expect(upserts.length).toBe(2);
  });

  test("expired cookies land the account in expired state", async () => {
    stubFetch(false);
    const result = await syncLeetCodeAccount(TEST_USER_ID);
    expect(result.ok).toBe(false);
    expect(result.expired).toBe(true);
    const last = must(accountUpdates[accountUpdates.length - 1]);
    expect(last.data.syncStatus).toBe("expired");
  });
});

describe("connectLeetCodeWithCookies", () => {
  test("stores only encrypted cookies and kicks off a background sync", async () => {
    stubFetch(true);
    const result = await connectLeetCodeWithCookies(
      `csrftoken=${CSRF}; LEETCODE_SESSION=${SESSION}`,
    );
    expect(result.username).toBe("maxum");
    expect(accountUpsert).not.toBeNull();
    const stored = must(must(accountUpsert).create);
    expect(stored.encryptedSession).not.toContain(SESSION);
    expect(stored.encryptedCsrf).not.toContain(CSRF);
    expect(decryptLeetCodeSecret(stored.encryptedSession as string)).toBe(
      SESSION,
    );
    expect(decryptLeetCodeSecret(stored.encryptedCsrf as string)).toBe(CSRF);

    await waitFor(() =>
      accountUpdates.some((u) => u.data.syncStatus === "synced"),
    );
  });

  test("rejects cookies that are not signed in", async () => {
    stubFetch(false);
    await expect(
      connectLeetCodeWithCookies(
        `csrftoken=${CSRF}; LEETCODE_SESSION=${SESSION}`,
      ),
    ).rejects.toThrow();
    expect(accountUpsert).toBeNull();
  });
});
