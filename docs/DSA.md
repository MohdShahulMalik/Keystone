# DSA research and practice

LeetCode-backed DSA planning inside Keystone. The research agent builds a
practice plan from the user's real LeetCode history, streams it into cards
the same way job research streams `JOB_JSON`, and spaced repetition brings
problems back at the right time.

## How a user gets connected

LeetCode has no OAuth and no official API. Reading a full solved list
requires the user's own browser session cookies (`LEETCODE_SESSION` +
`csrftoken`, sometimes `cf_clearance`). Connect flow lives on `/dsa`:

1. User pastes the Cookie header (or a devtools "Copy as cURL") from any
   leetcode.com request, or just their username.
2. Server validates with `userStatus`, encrypts cookies with AES-256-GCM
   (`LEETCODE_ENCRYPTION_KEY`, falling back to `BETTER_AUTH_SECRET`), and
   stores them on `LeetCodeAccount`. Cookies are never logged, returned to
   clients, or passed to the agent.
3. A background sync pulls profile stats and tag counts
   (`userProfileUserQuestionProgressV2`, `skillStats`), the solved list
   (paginated `problemsetQuestionList` with `filters.status = "AC"`, plus
   Premium `userProgressQuestionList` timestamps when available), seeds the
   global problem catalog (`DsaProblem`, ~4.1k rows) and company mappings
   (`DsaCompanyProblem`, curated slugs validated against the catalog).
4. Username-only connections get public stats plus recent accepted
   submissions (partial solved history, flagged `partial`).

Expired cookies set `syncStatus = "expired"` and the dashboard asks for a
reconnect. Disconnect deletes the row (and its cookies).

## Research flow

`/research/dsa` collects goal, target company, weeks, hours/week,
difficulty preference, and focus topics. `startResearch` (mode `dsa`)
builds a context server-side (`lib/leetcode/context.ts`):

- solved counts by difficulty, estimated level, weakest tags
- due reviews (from `DsaReview`)
- a candidate pool of unsolved catalog problems ranked by company mapping,
  focus-tag overlap, and difficulty fit (`lib/leetcode/candidates.ts`),
  capped at 200
- a problem-count range from the time budget
  (`weeks × hoursPerWeek × 60 × 0.8 ÷ avg-minutes-per-problem`, clamped)

The agent (`DSA_SYSTEM_PROMPT` in `lib/opencode/prompts.ts`) may only pick
from that pool. It streams one `DSA_PLAN_JSON:` line (goal, mix, and the
count/plan rationales) then one `DSA_PROBLEM_JSON:` line per problem.
`lib/research/stream.ts` strips both prefixes (mode-aware, same chunk
reassembly as `JOB_JSON`), validates with
`lib/research/dsa-schema.ts`, emits `dsa.plan` / `dsa.problem` SSE events,
and persists via `lib/research/persist-dsa.ts` (unknown slugs are dropped,
never stored). Reload history rebuilds the identical panel and cards from
`SearchResult` rows (`kind = DSA_PLAN | DSA_PROBLEM`).

## Practice and spaced repetition

Cards carry an "Add to practice" button (`DsaUserProblem` +
`DsaReview` due now). Every recommendation from every plan also lives in
the problems library at `/dsa/problems` (the DSA analogue of `/listings`),
with status chips, kind filter, and search across title, topic, company,
and plan goal. On `/dsa`, due reviews are rated Again/Hard/Good/Easy;
`logDsaAttempt` writes a `DsaAttempt`, updates solved state, and advances
the SM-2 variant in `lib/leetcode/srs.ts` (10 min / 1d / growing by ease,
floor 1.3, cap 90d). Snooze pushes a review out by days. The dashboard also
shows solved counts, topic mastery vs catalog totals, streak, recent
plans, and pending recommendations.

## Key files

| Area | Files |
|---|---|
| LeetCode API | `lib/leetcode/client.ts`, `crypto.ts`, `sync.ts`, `queries.ts`, `context.ts`, `candidates.ts`, `company-data.ts`, `srs.ts` |
| Agent contract | `DSA_SYSTEM_PROMPT`, `buildDsaResearchPrompt` in `lib/opencode/prompts.ts`; `lib/research/dsa-schema.ts` |
| Streaming/persist | `lib/research/stream.ts`, `persist-dsa.ts`, `event-hub.ts`; `hooks/useResearchStream.ts` |
| Actions/UI | `app/actions/leetcode.ts`, `app/(protected)/dsa/`, `components/cards/dsa.tsx`, DSA branch in `ResearchForm`/`ResearchClient` |
| Schema | `prisma/models/dsa.prisma`, migration `20261207120000_add_dsa_tracking` |

## Verified behavior

- Unit: cookie crypto, SRS transitions, schemas, candidate ranking, prompt
  contents, stream strip/reassemble/dedupe.
- Integration: DSA `startResearch` prompt + hub registration, practice
  actions, cookie connect + sync with stubbed LeetCode responses.
- Live: public profile/recent submissions, anonymous catalog sync
  (4,137 problems), bogus-cookie rejection, username sync.
- Browser: `/dsa` connect card and stats, username connect, a real agent
  run producing a 25-problem plan with rationales, reload from history,
  add-to-practice, and rating a due review. All against a throwaway
  account, cleaned up afterwards.
