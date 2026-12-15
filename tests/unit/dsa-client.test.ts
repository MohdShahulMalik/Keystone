// Intent: the LeetCode client must parse pasted cookies (header or curl),
// validate sessions, paginate the problem list, and map auth/rate-limit/
// bot-check failures to stable error codes the sync layer can act on.
import { describe, expect, test } from "bun:test";
import {
  getPublicProfile,
  getUserStatus,
  graphql,
  LeetCodeError,
  listProblems,
  parseLeetCodeCookies,
} from "@/lib/leetcode/client";

const COOKIES = { session: "sess-value", csrf: "csrf-value" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("parseLeetCodeCookies", () => {
  test("reads a bare Cookie header", () => {
    const parsed = parseLeetCodeCookies(
      "csrftoken=abc123; LEETCODE_SESSION=xyz789; other=1",
    );
    expect(parsed.session).toBe("xyz789");
    expect(parsed.csrf).toBe("abc123");
  });

  test("reads cookies out of a curl command", () => {
    const curl = `curl 'https://leetcode.com/graphql/' -H 'x-csrftoken: tok42' -b 'csrftoken=tok42; LEETCODE_SESSION=sess9; cf_clearance=clear1'`;
    const parsed = parseLeetCodeCookies(curl);
    expect(parsed.session).toBe("sess9");
    expect(parsed.csrf).toBe("tok42");
    expect(parsed.cfClearance).toBe("clear1");
  });

  test("falls back to the x-csrftoken header when the cookie is absent", () => {
    const parsed = parseLeetCodeCookies(
      `curl -H 'x-csrftoken: headertok' -H 'Cookie: LEETCODE_SESSION=onlysess'`,
    );
    expect(parsed.csrf).toBe("headertok");
  });

  test("reads a cookie-editor JSON export", () => {
    const json = JSON.stringify([
      { name: "csrftoken", value: "jsoncsrf", domain: "leetcode.com" },
      { name: "LEETCODE_SESSION", value: "jsonsess", httpOnly: true },
    ]);
    const parsed = parseLeetCodeCookies(json);
    expect(parsed.session).toBe("jsonsess");
    expect(parsed.csrf).toBe("jsoncsrf");
  });

  test("reads a Netscape cookies.txt export", () => {
    const txt = [
      "# Netscape HTTP Cookie File",
      "leetcode.com\tTRUE\t/\tTRUE\t1893456000\tLEETCODE_SESSION\ttxtsess",
      "leetcode.com\tTRUE\t/\tFALSE\t1893456000\tcsrftoken\ttxtcsrf",
    ].join("\n");
    const parsed = parseLeetCodeCookies(txt);
    expect(parsed.session).toBe("txtsess");
    expect(parsed.csrf).toBe("txtcsrf");
  });

  test("reads bare token values with no names (JWT session + csrf)", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoxLCJleHAiOjE4OTM0NTYwMDB9.signaturepart123";
    const parsed = parseLeetCodeCookies(`${jwt} a1b2c3d4e5f6a1b2c3d4e5f6a1b2`);
    expect(parsed.session).toBe(jwt);
    expect(parsed.csrf).toBe("a1b2c3d4e5f6a1b2c3d4e5f6a1b2");
  });

  test("strips quotes and curl line-continuation backslashes", () => {
    const parsed = parseLeetCodeCookies(
      `curl https://leetcode.com/graphql \\\n -b "csrftoken=tok99; LEETCODE_SESSION=sess99\\"`,
    );
    expect(parsed.session).toBe("sess99");
    expect(parsed.csrf).toBe("tok99");
  });

  test("names the missing cookie in the error", () => {
    expect(() => parseLeetCodeCookies("LEETCODE_SESSION=onlysess")).toThrow(
      /Missing csrftoken/,
    );
  });

  test("throws a coded error when cookies are missing", () => {
    try {
      parseLeetCodeCookies("nothing useful here");
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(LeetCodeError);
      expect((e as LeetCodeError).code).toBe("MISSING_COOKIES");
    }
  });
});

describe("getUserStatus", () => {
  test("returns username and premium flag for a signed-in session", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        data: {
          userStatus: { username: "maxum", isSignedIn: true, isPremium: false },
        },
      })) as unknown as typeof fetch;
    const status = await getUserStatus(COOKIES, { fetchImpl });
    expect(status.username).toBe("maxum");
    expect(status.isPremium).toBe(false);
  });

  test("signed-out cookies raise AUTH_EXPIRED", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        data: {
          userStatus: { username: "", isSignedIn: false, isPremium: false },
        },
      })) as unknown as typeof fetch;
    await expect(getUserStatus(COOKIES, { fetchImpl })).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
    });
  });
});

describe("listProblems pagination", () => {
  test("walks pages until total is covered and sends the AC filter", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const mk = (id: string) => ({
      questionFrontendId: id,
      title: `Problem ${id}`,
      titleSlug: `problem-${id}`,
      difficulty: "Medium",
      status: "AC",
      isPaidOnly: false,
      acRate: 0.42,
      topicTags: [{ name: "Array", slug: "array", id: "1" }],
    });
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >;
      bodies.push(body);
      const variables = body.variables as { skip?: number };
      const skip = variables.skip ?? 0;
      if (skip === 0) {
        return jsonResponse({
          data: {
            problemsetQuestionList: { total: 3, questions: [mk("1"), mk("2")] },
          },
        });
      }
      return jsonResponse({
        data: { problemsetQuestionList: { total: 3, questions: [mk("3")] } },
      });
    }) as unknown as typeof fetch;

    const { problems, total } = await listProblems({
      cookies: COOKIES,
      statusFilter: "AC",
      pageSize: 2,
      delayMs: 0,
      fetchImpl,
    });
    expect(total).toBe(3);
    expect(problems.map((p) => p.titleSlug)).toEqual([
      "problem-1",
      "problem-2",
      "problem-3",
    ]);
    const firstVars = bodies[0]?.variables as { filters?: unknown };
    expect(firstVars.filters).toEqual({ status: "AC" });
    const secondVars = bodies[1]?.variables as { skip?: number };
    expect(secondVars.skip).toBe(2);
  });
});

describe("graphql failure mapping", () => {
  test("429 maps to RATE_LIMITED", async () => {
    const fetchImpl = (async () =>
      new Response("too many", { status: 429 })) as unknown as typeof fetch;
    await expect(
      graphql("query { x }", {}, { fetchImpl, retries: 0 }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  test("Cloudflare 403 maps to BLOCKED", async () => {
    const fetchImpl = (async () =>
      new Response("<title>Just a moment...</title>", {
        status: 403,
      })) as unknown as typeof fetch;
    await expect(
      graphql("query { x }", {}, { fetchImpl, retries: 0 }),
    ).rejects.toMatchObject({
      code: "BLOCKED",
    });
  });

  test("401 maps to AUTH_EXPIRED", async () => {
    const fetchImpl = (async () =>
      new Response("unauthorized", { status: 401 })) as unknown as typeof fetch;
    await expect(
      graphql("query { x }", {}, { fetchImpl, retries: 0 }),
    ).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
    });
  });
});

describe("getPublicProfile", () => {
  test("maps stats, tag counts, and totals", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        data: {
          allQuestionsCount: [
            { difficulty: "Easy", count: 900 },
            { difficulty: "Medium", count: 1800 },
          ],
          matchedUser: {
            username: "lee215",
            submitStatsGlobal: {
              acSubmissionNum: [
                { difficulty: "Easy", count: 100, submissions: 120 },
              ],
              totalSubmissionNum: [
                { difficulty: "Easy", count: 900, submissions: 120 },
              ],
            },
            tagProblemCounts: {
              advanced: [
                {
                  tagName: "Dynamic Programming",
                  tagSlug: "dynamic-programming",
                  problemsSolved: 12,
                },
              ],
              intermediate: [],
              fundamental: [
                { tagName: "Array", tagSlug: "array", problemsSolved: 200 },
              ],
            },
          },
          userProfileUserQuestionProgressV2: {
            numAcceptedQuestions: [{ difficulty: "Easy", count: 100 }],
            numFailedQuestions: [{ difficulty: "Easy", count: 5 }],
            numUntouchedQuestions: [{ difficulty: "Easy", count: 795 }],
          },
        },
      })) as unknown as typeof fetch;
    const profile = await getPublicProfile("lee215", { fetchImpl });
    expect(profile.username).toBe("lee215");
    expect(profile.acceptedByDifficulty).toEqual([
      { difficulty: "Easy", count: 100 },
    ]);
    expect(profile.tagCounts.advanced[0]?.problemsSolved).toBe(12);
    expect(profile.allByDifficulty.length).toBe(2);
  });
});
