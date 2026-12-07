/**
 * Server-side client for leetcode.com's GraphQL API.
 *
 * LeetCode has no OAuth and no official API. Reading a user's solved list
 * requires their own browser session cookies (LEETCODE_SESSION + csrftoken),
 * which is exactly how the VS Code extension and leetcode-cli authenticate.
 * The cookies are a bearer credential: this module only ever sends them to
 * leetcode.com and never logs them.
 *
 * Public queries (profile stats, tag counts, recent submissions) also work
 * with just a username and no cookies.
 */

export interface LeetCodeCookies {
  session: string;
  csrf: string;
  cfClearance?: string;
}

export type LeetCodeErrorCode =
  | "AUTH_EXPIRED"
  | "MISSING_COOKIES"
  | "BLOCKED"
  | "RATE_LIMITED"
  | "NETWORK"
  | "BAD_RESPONSE";

export class LeetCodeError extends Error {
  code: LeetCodeErrorCode;
  status?: number;

  constructor(code: LeetCodeErrorCode, message: string, status?: number) {
    super(message);
    this.name = "LeetCodeError";
    this.code = code;
    this.status = status;
  }
}

const GRAPHQL_URL = "https://leetcode.com/graphql";
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Accept a pasted Cookie header, a full `curl ...` command copied from
 * devtools, or loose `name=value` text, and pull the cookies we need out.
 */
export function parseLeetCodeCookies(input: string): LeetCodeCookies {
  const text = input ?? "";

  const pick = (name: string): string | undefined => {
    const match = new RegExp(`${name}=([^;\\s"']+)`, "i").exec(text);
    return match?.[1];
  };

  const session = pick("LEETCODE_SESSION");
  const csrfCookie = pick("csrftoken");
  // curl copies often carry the token only as the x-csrftoken header.
  const csrfHeader = /x-csrftoken["']?\s*[:=]\s*["']?([A-Za-z0-9_-]+)/i.exec(
    text,
  )?.[1];
  const cfClearance = pick("cf_clearance");

  const csrf = csrfCookie ?? csrfHeader;
  if (!session || !csrf) {
    throw new LeetCodeError(
      "MISSING_COOKIES",
      "Could not find both LEETCODE_SESSION and csrftoken in what you pasted. Copy the full Cookie header from a leetcode.com request.",
    );
  }
  return {
    session,
    csrf,
    ...(cfClearance ? { cfClearance } : {}),
  };
}

export interface LeetCodeProblemSummary {
  frontendId: string;
  title: string;
  titleSlug: string;
  difficulty: "Easy" | "Medium" | "Hard";
  status: "AC" | "TRIED" | "NOT_STARTED" | null;
  isPaidOnly: boolean;
  acRate: number | null;
  topicTags: Array<{ name: string; slug: string }>;
  isFavor?: boolean;
}

export interface LeetCodeUserStatus {
  username: string;
  isPremium: boolean;
}

export interface LeetCodeTagCounts {
  advanced: Array<{ tagName: string; tagSlug: string; problemsSolved: number }>;
  intermediate: Array<{
    tagName: string;
    tagSlug: string;
    problemsSolved: number;
  }>;
  fundamental: Array<{
    tagName: string;
    tagSlug: string;
    problemsSolved: number;
  }>;
}

export interface LeetCodePublicProfile {
  username: string;
  acceptedByDifficulty: Array<{ difficulty: string; count: number }>;
  totalByDifficulty: Array<{ difficulty: string; count: number }>;
  failedByDifficulty: Array<{ difficulty: string; count: number }>;
  untouchedByDifficulty: Array<{ difficulty: string; count: number }>;
  allByDifficulty: Array<{ difficulty: string; count: number }>;
  tagCounts: LeetCodeTagCounts;
}

export interface LeetCodeRecentSubmission {
  title: string;
  titleSlug: string;
  timestamp: number;
  statusDisplay: string;
  lang: string;
}

interface GraphqlOptions {
  cookies?: LeetCodeCookies;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Retries for 429/network failures (bounded). */
  retries?: number;
}

function buildCookieHeader(cookies?: LeetCodeCookies): string {
  if (!cookies) return "";
  const parts = [
    `csrftoken=${cookies.csrf}`,
    `LEETCODE_SESSION=${cookies.session}`,
  ];
  if (cookies.cfClearance) parts.push(`cf_clearance=${cookies.cfClearance}`);
  return parts.join("; ");
}

export async function graphql<T>(
  query: string,
  variables: Record<string, unknown>,
  opts: GraphqlOptions = {},
): Promise<T> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const maxAttempts = (opts.retries ?? 1) + 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchImpl(GRAPHQL_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://leetcode.com",
          referer: "https://leetcode.com",
          "user-agent": USER_AGENT,
          ...(opts.cookies
            ? {
                cookie: buildCookieHeader(opts.cookies),
                "x-csrftoken": opts.cookies.csrf,
              }
            : {}),
        },
        body: JSON.stringify({ query, variables, operationName: undefined }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 429) {
        throw new LeetCodeError(
          "RATE_LIMITED",
          "LeetCode rate limited the request (429). Try again in a minute.",
          429,
        );
      }
      if (res.status === 401) {
        throw new LeetCodeError(
          "AUTH_EXPIRED",
          "LeetCode rejected the session cookies (401). Reconnect with fresh cookies.",
          401,
        );
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        if (
          res.status === 403 &&
          (/just a moment/i.test(body) || /cloudflare/i.test(body))
        ) {
          throw new LeetCodeError(
            "BLOCKED",
            "LeetCode served a bot check instead of data. Wait a minute and sync again, or reconnect from a normal browser session.",
            403,
          );
        }
        throw new LeetCodeError(
          "BAD_RESPONSE",
          `LeetCode GraphQL failed with HTTP ${res.status}`,
          res.status,
        );
      }

      const json = (await res.json()) as {
        data?: T;
        errors?: Array<{ message?: string }>;
      };
      if (json.errors?.length && json.data == null) {
        const message = json.errors[0]?.message ?? "GraphQL error";
        if (/signed in|sign in|unauthenticated|login required/i.test(message)) {
          throw new LeetCodeError("AUTH_EXPIRED", message, 401);
        }
        throw new LeetCodeError("BAD_RESPONSE", message);
      }
      if (json.data == null) {
        throw new LeetCodeError("BAD_RESPONSE", "Empty GraphQL response");
      }
      return json.data;
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof LeetCodeError ? error.code === "RATE_LIMITED" : true; // network/timeout errors retry once
      if (!retryable || attempt >= maxAttempts) break;
      await sleep(1200 * attempt);
    }
  }

  if (lastError instanceof LeetCodeError) throw lastError;
  throw new LeetCodeError(
    "NETWORK",
    `Could not reach leetcode.com: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

/** Validate pasted cookies and learn the account they belong to. */
export async function getUserStatus(
  cookies: LeetCodeCookies,
  opts: GraphqlOptions = {},
): Promise<LeetCodeUserStatus> {
  const data = await graphql<{
    userStatus?: {
      username?: string;
      isSignedIn?: boolean;
      isPremium?: boolean;
    } | null;
  }>(
    `query { userStatus { username isSignedIn isPremium } }`,
    {},
    { ...opts, cookies },
  );
  const status = data.userStatus;
  if (!status?.isSignedIn || !status.username) {
    throw new LeetCodeError(
      "AUTH_EXPIRED",
      "These cookies are not signed in to LeetCode (or have expired). Log in at leetcode.com and copy fresh cookies.",
      401,
    );
  }
  return { username: status.username, isPremium: Boolean(status.isPremium) };
}

const PUBLIC_PROFILE_QUERY = `
query publicProfile($username: String!) {
  allQuestionsCount { difficulty count }
  matchedUser(username: $username) {
    username
    submitStatsGlobal {
      acSubmissionNum { difficulty count submissions }
      totalSubmissionNum { difficulty count submissions }
    }
    tagProblemCounts {
      advanced { tagName tagSlug problemsSolved }
      intermediate { tagName tagSlug problemsSolved }
      fundamental { tagName tagSlug problemsSolved }
    }
  }
  userProfileUserQuestionProgressV2(userSlug: $username) {
    numAcceptedQuestions { difficulty count }
    numFailedQuestions { difficulty count }
    numUntouchedQuestions { difficulty count }
  }
}`;

interface PublicProfileRaw {
  allQuestionsCount?: Array<{ difficulty: string; count: number }>;
  matchedUser?: {
    username?: string;
    submitStatsGlobal?: {
      acSubmissionNum?: Array<{
        difficulty: string;
        count: number;
        submissions?: number;
      }>;
      totalSubmissionNum?: Array<{
        difficulty: string;
        count: number;
        submissions?: number;
      }>;
    } | null;
    tagProblemCounts?: LeetCodeTagCounts | null;
  } | null;
  userProfileUserQuestionProgressV2?: {
    numAcceptedQuestions?: Array<{ difficulty: string; count: number }>;
    numFailedQuestions?: Array<{ difficulty: string; count: number }>;
    numUntouchedQuestions?: Array<{ difficulty: string; count: number }>;
  } | null;
}

export async function getPublicProfile(
  username: string,
  opts: GraphqlOptions = {},
): Promise<LeetCodePublicProfile> {
  const data = await graphql<PublicProfileRaw>(
    PUBLIC_PROFILE_QUERY,
    {
      username,
    },
    opts,
  );
  if (!data.matchedUser?.username) {
    throw new LeetCodeError(
      "BAD_RESPONSE",
      `No LeetCode user named "${username}" was found.`,
    );
  }
  const emptyTags: LeetCodeTagCounts = {
    advanced: [],
    intermediate: [],
    fundamental: [],
  };
  return {
    username: data.matchedUser.username,
    acceptedByDifficulty:
      data.userProfileUserQuestionProgressV2?.numAcceptedQuestions ??
      data.matchedUser.submitStatsGlobal?.acSubmissionNum?.map((d) => ({
        difficulty: d.difficulty,
        count: d.count,
      })) ??
      [],
    totalByDifficulty:
      data.matchedUser.submitStatsGlobal?.totalSubmissionNum?.map((d) => ({
        difficulty: d.difficulty,
        count: d.count,
      })) ?? [],
    failedByDifficulty:
      data.userProfileUserQuestionProgressV2?.numFailedQuestions ?? [],
    untouchedByDifficulty:
      data.userProfileUserQuestionProgressV2?.numUntouchedQuestions ?? [],
    allByDifficulty: data.allQuestionsCount ?? [],
    tagCounts: data.matchedUser.tagProblemCounts ?? emptyTags,
  };
}

export async function getRecentSubmissions(
  username: string,
  limit = 20,
  opts: GraphqlOptions = {},
): Promise<LeetCodeRecentSubmission[]> {
  const data = await graphql<{
    recentSubmissionList?: LeetCodeRecentSubmission[] | null;
  }>(
    `query recentSubmissions($username: String!, $limit: Int) {
       recentSubmissionList(username: $username, limit: $limit) {
         title titleSlug timestamp statusDisplay lang
       }
     }`,
    { username, limit },
    opts,
  );
  return data.recentSubmissionList ?? [];
}

const PROBLEM_LIST_QUERY = `
query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
  problemsetQuestionList: questionList(
    categorySlug: $categorySlug
    limit: $limit
    skip: $skip
    filters: $filters
  ) {
    total: totalNum
    questions: data {
      questionFrontendId
      title
      titleSlug
      difficulty
      status
      isPaidOnly
      acRate
      isFavor
      topicTags { name slug id }
    }
  }
}`;

interface ProblemListRaw {
  problemsetQuestionList?: {
    total?: number;
    questions?: Array<{
      questionFrontendId?: string;
      title?: string;
      titleSlug?: string;
      difficulty?: string;
      status?: string | null;
      isPaidOnly?: boolean;
      acRate?: number;
      isFavor?: boolean;
      topicTags?: Array<{ name?: string; slug?: string }>;
    }>;
  } | null;
}

function normalizeDifficulty(
  value: string | undefined,
): LeetCodeProblemSummary["difficulty"] {
  if (value === "Medium" || value === "Hard") return value;
  return "Easy";
}

export interface ListProblemsOptions extends GraphqlOptions {
  /** "AC" for the signed-in user's solved problems. Null for the catalog. */
  statusFilter?: "AC" | null;
  pageSize?: number;
  maxProblems?: number;
  delayMs?: number;
}

/**
 * Paginate the full problem list (catalog) or, with a signed-in cookie and
 * statusFilter "AC", every problem the user has solved.
 */
export async function listProblems(
  opts: ListProblemsOptions = {},
): Promise<{ problems: LeetCodeProblemSummary[]; total: number }> {
  const pageSize = opts.pageSize ?? 100;
  const delayMs = opts.delayMs ?? 250;
  const maxProblems = opts.maxProblems ?? Number.POSITIVE_INFINITY;
  const filters = opts.statusFilter === "AC" ? { status: "AC" } : {};

  const problems: LeetCodeProblemSummary[] = [];
  let total = Number.POSITIVE_INFINITY;
  let skip = 0;

  while (problems.length < total && problems.length < maxProblems) {
    const data = await graphql<ProblemListRaw>(
      PROBLEM_LIST_QUERY,
      { categorySlug: "", limit: pageSize, skip, filters },
      opts,
    );
    const list = data.problemsetQuestionList;
    if (!list) break;
    if (typeof list.total === "number") total = list.total;
    const questions = list.questions ?? [];
    if (questions.length === 0) break;

    for (const q of questions) {
      if (!q.titleSlug || !q.title) continue;
      problems.push({
        frontendId: String(q.questionFrontendId ?? ""),
        title: q.title,
        titleSlug: q.titleSlug,
        difficulty: normalizeDifficulty(q.difficulty),
        status:
          q.status === "AC"
            ? "AC"
            : q.status === "TRIED"
              ? "TRIED"
              : q.status
                ? "NOT_STARTED"
                : null,
        isPaidOnly: Boolean(q.isPaidOnly),
        acRate: typeof q.acRate === "number" ? q.acRate : null,
        isFavor: q.isFavor,
        topicTags: (q.topicTags ?? [])
          .filter((t) => t.name && t.slug)
          .map((t) => ({ name: t.name as string, slug: t.slug as string })),
      });
    }

    skip += questions.length;
    if (skip >= total) break;
    if (problems.length >= maxProblems) break;
    if (delayMs > 0) await sleep(delayMs);
  }

  return { problems, total: Number.isFinite(total) ? total : problems.length };
}

/**
 * Premium-only solved list with last-submitted timestamps. Returns null on
 * free accounts (the endpoint answers empty there) so callers fall back to
 * the paginated AC list.
 */
export async function getPremiumSolvedProgress(
  cookies: LeetCodeCookies,
  opts: GraphqlOptions = {},
): Promise<Array<{
  titleSlug: string;
  frontendId: string;
  title: string;
  difficulty: string;
  lastSubmittedAt: string | null;
  numSubmitted: number | null;
  topicTags: Array<{ name: string; slug: string }>;
}> | null> {
  try {
    const data = await graphql<{
      userProgressQuestionList?: {
        totalNum?: number;
        questions?: Array<{
          frontendId?: string;
          title?: string;
          titleSlug?: string;
          difficulty?: string;
          lastSubmittedAt?: string | null;
          numSubmitted?: number | null;
          topicTags?: Array<{ name?: string; slug?: string }>;
        }>;
      } | null;
    }>(
      `query userProgressQuestionList($filters: UserProgressQuestionListInput) {
         userProgressQuestionList(filters: $filters) {
           totalNum
           questions {
             frontendId title titleSlug difficulty lastSubmittedAt numSubmitted
             topicTags { name slug }
           }
         }
       }`,
      { filters: { questionStatus: "SOLVED", skip: 0, limit: 1000 } },
      { ...opts, cookies },
    );
    const questions = data.userProgressQuestionList?.questions;
    if (!questions?.length) return null;
    return questions
      .filter((q) => q.titleSlug)
      .map((q) => ({
        titleSlug: q.titleSlug as string,
        frontendId: String(q.frontendId ?? ""),
        title: q.title ?? (q.titleSlug as string),
        difficulty: q.difficulty ?? "Medium",
        lastSubmittedAt: q.lastSubmittedAt ?? null,
        numSubmitted: q.numSubmitted ?? null,
        topicTags: (q.topicTags ?? [])
          .filter((t) => t.name && t.slug)
          .map((t) => ({ name: t.name as string, slug: t.slug as string })),
      }));
  } catch {
    return null;
  }
}

export function problemUrl(titleSlug: string): string {
  return `https://leetcode.com/problems/${titleSlug}/`;
}
