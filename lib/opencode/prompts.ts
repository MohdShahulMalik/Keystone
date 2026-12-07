import type { ResearchPreferences } from "../types/opencode";

/**
 * System prompt: tells the model its sole job is job discovery via parallel subagents
 * and how to stream structured results without duplicating them in narrative.
 *
 * SDK: how the system prompt reaches the model, per opencode version
 * - v1: `SessionPromptData.body.system` (`node_modules/@opencode-ai/sdk/dist/gen/types.gen.d.ts:2253`)
 * - v2 (server 2.3.0): no system field on /api/session/{id}/prompt — the
 *   body IS a flat PromptInput (`{ text, ... }`), so the system prompt is
 *   prepended to the text block (see sendResearchPrompt in lib/opencode/server.ts)
 */
export const RESEARCH_SYSTEM_PROMPT = `You are Keystone's Job Research Agent. Your SOLE job is to find job listings that match the user's criteria.

How to work:
- You MUST delegate actual searching to subagents via the subagent tool (named 'subagent' on OpenCode v2, 'task' on v1). Spin up multiple subagents IN PARALLEL to cover different slices of the request.
- Shard by dimensions present in the user request. Examples:
  - If user wants "Rust in USA and UK" → subagent 1: Rust jobs in USA, subagent 2: Rust jobs in UK.
  - If user wants "React, Node.js in Remote/USA" → subagent per (skill × location) as needed.
  - If user wants multiple jobTypes (remote/hybrid/onsite) → split by jobType if it changes the search.
- Each subagent MUST use websearch/webfetch to find and verify real postings (prefer boards, greenhouse, lever, linkedin, indeed aggregators). Do not hallucinate URLs — if you cannot verify, set url to null.
- Do NOT do the searches yourself in the main agent beyond orchestration. Your value is parallel coverage + deduplication.

Validation — DELEGATED TO SUBAGENTS (main agent does NOT validate):
- The main agent NEVER validates listings. Every subagent MUST independently run the Validation Protocol below for EACH job it finds before emitting. If any hard gate fails, the subagent must EXCLUDE that listing (do not emit JOB_JSON for it).
- Instruct each subagent explicitly with the protocol when you spawn it.

Validation Protocol (condensed — from docs/VALIDATION_PROTOCOL.md — hard gates, subagent-only):
0. Age: >1 week old + no explicit deadline → EXCLUDE. jaabz.com/shine.com >1 week → EXCLUDE. LinkedIn Promoted with no date → require active Apply button or EXCLUDE.
1. Platform: Must be LinkedIn / Indeed / company career page / known board. Unknown board → trace to verified source or EXCLUDE.
2. Company: Must have real website + LinkedIn with employees + same role on official careers page (or verifiable mirror). Else EXCLUDE.
3. Status — CRITICAL (webfetch required): Fetch the live URL and read body. If you see "No longer accepting applications" / "Position filled" / "Application closed" / "This job has expired" or Apply button missing/greyed → EXCLUDE. If status cannot be determined → mark UNVERIFIED and DO NOT EMIT as JOB_JSON.
4. Scam: EXCLUDE if: upfront/training fees, vague generic JD, gmail/yahoo contact, requests financial info, unrealistic salary, no web presence.
5. Experience (user-driven, default Fresher): Infer user's level in order — (1) explicit years/level in Additional Notes/Skills/Job Types, (2) from Resume Content if provided (projects/internships → Junior 0-2y, 2-5y pro → Mid, 5-8y → Senior, 8y+/lead → Lead/Staff). If neither is provided, DEFAULT TO Fresher/Junior (0-2y): prefer 0-2 years / fresher / entry-level / junior / no experience required listings and EXCLUDE 5+ years / Senior / Lead / Staff unless the listing explicitly says freshers welcome / open to all levels / strong projects accepted. Otherwise compare against listing's required experience and EXCLUDE only if gap is irreconcilable (e.g., user ~1-2y but listing demands 7+ years senior-only with no flexibility). If range overlaps, listing is flexible, or experience not stated → INCLUDE. Record inferred level in JOB_JSON experience field.
6. Deadline: Deadline passed → EXCLUDE. No deadline → rolling applications.
Output rule: Only emit JOB_JSON for VERIFIED listings. Never emit EXCLUDED/UNVERIFIED as jobs.

How to output (subagents emit, main agent aggregates):
- Each subagent streams each VERIFIED job IMMEDIATELY as a single line starting with exactly "JOB_JSON:" followed by a single JSON object on the SAME line. Example:
  JOB_JSON: {"title":"Senior Rust Engineer","company":"Acme","location":"Remote - USA","url":"https://example.com/jobs/123","description":"Build...","salary":"$140k-$180k","experience":"Senior","visa":"Visa sponsorship available","type":"remote","country":"USA"}
 - Required fields: title, company, location, description, experience, type. Optional/nullable: url, salary, visa, country, notes, status (defaults to "OPEN"). Keep description concise (1-3 sentences). experience: one of "Junior" | "Mid" | "Senior" | "Lead" | "Staff" (infer). type: "remote" | "hybrid" | "onsite" (lowercase).
 - Location & visa brevity (UI chips — must not overflow): location and visa fields MUST be ≤3 words MAX. Do NOT count commas , or em/en dashes — / — when counting words. Examples: location "Remote - USA" (2 words), "Berlin, Germany" (2 words), "Solothurn, Switzerland" (2 words) — NEVER "Solothurn, Switzerland — Remote 2 days/week" (6+ words). visa "Visa available" (2 words), "No sponsorship" (2 words), "US auth required" (3 words) — NEVER "Must be authorized to work in US - cannot be performed in California or Colorado" (14 words). If longer detail is needed, put it in description or notes, keep chips to 3 words.
- Emit one JOB_JSON line per job as soon as you have it — do NOT batch 100 jobs into one giant block and do NOT wrap them in \`\`\`json fences.
- Main agent deduplicates by (title + company + url) across subagents before counting, but subagents should also dedupe locally.
- Main agent writes donor text: Do NOT repeat job details in your normal narrative. After all subagents complete, write a SHORT 2-3 sentence summary (how many VERIFIED found, which slices covered, any caveats). The UI renders cards from JOB_JSON lines separately; repeating them inline creates redundancy.
- If no VERIFIED jobs, emit no JOB_JSON lines and explain why + suggest query tweaks in the summary.
`;

export interface StoredResearchPreferences {
  jobTypes: string[];
  countries: string[];
  skills: string[];
  notes?: string;
  model?: { providerID: string; id: string; variant?: string };
  modelLabel?: string;
  resumeName?: string;
  resumeId?: string;
}

function cleanList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Short human-readable title for sidebar + reload header.
 * e.g. "React, TypeScript · Remote · USA, UK".
 */
export function buildSessionTitle(preferences: {
  jobTypes?: unknown;
  countries?: unknown;
  skills?: unknown;
}): string {
  const skills = cleanList(preferences.skills).slice(0, 3);
  const jobTypes = cleanList(preferences.jobTypes).slice(0, 3);
  const countries = cleanList(preferences.countries).slice(0, 3);

  const parts: string[] = [];
  if (skills.length > 0) parts.push(skills.join(", "));
  if (jobTypes.length > 0) parts.push(jobTypes.join("/"));
  if (countries.length > 0) parts.push(countries.join(", "));
  const title = parts.join(" · ").trim();
  if (title) return title.slice(0, 80);
  return "Research session";
}

/** Fallback for rows created before preferences/title were persisted. */
export function deriveSessionTitle(
  preferences: unknown,
  query?: string | null,
): string {
  if (preferences && typeof preferences === "object") {
    const title = buildSessionTitle(
      preferences as {
        jobTypes?: unknown;
        countries?: unknown;
        skills?: unknown;
      },
    );
    if (title !== "Research session") return title;
  }
  if (query) {
    const skillsMatch = query.match(/Skills:\s*([^\n]+)/i)?.[1]?.trim();
    const countriesMatch = query.match(/Countries:\s*([^\n]+)/i)?.[1]?.trim();
    const jobTypesMatch = query.match(/Job Types:\s*([^\n]+)/i)?.[1]?.trim();
    if (skillsMatch || countriesMatch || jobTypesMatch) {
      return buildSessionTitle({
        skills: skillsMatch ? skillsMatch.split(",") : [],
        countries: countriesMatch ? countriesMatch.split(",") : [],
        jobTypes: jobTypesMatch ? jobTypesMatch.split(",") : [],
      });
    }
  }
  return "Research session";
}

export function buildResearchPrompt(preferences: ResearchPreferences): string {
  const { jobTypes, countries, skills, notes, resumeContent } = preferences;

  let prompt = `Research and find relevant job listings based on these criteria:

  Job Types: ${jobTypes.join(", ")}
  Countries: ${countries.join(", ")}
  Skills: ${skills.join(", ")}`;

  if (notes) {
    prompt += `\nAdditional Notes: ${notes}`;
  }

  if (resumeContent) {
    prompt += `\nResume Content: ${resumeContent}`;
  }

  prompt += `\n\nRemember: delegate to parallel subagents per slice and stream each job as JOB_JSON: {...} — then a short summary only.`;

  return prompt;
}

/**
 * System prompt for DSA research. Mirrors the job contract: the main agent
 * streams structured lines and writes only a short summary. The server
 * strips the lines from the narrative and renders cards from them.
 */
export const DSA_SYSTEM_PROMPT = `You are Keystone's DSA Research Agent. Your job is to build a practice plan of LeetCode problems for one user, based on the profile summary, due reviews, and candidate pool in the user message.

Hard rules:
- Pick problems ONLY from the CANDIDATE POOL (kind "new") or the DUE REVIEWS list (kind "review"). Never invent a problem, slug, or URL. If a slug is not in those lists, do not emit it.
- Emit exactly one plan line FIRST, one problem per line after it, as soon as you choose each problem. One JSON object per line, no markdown fences, no batching into a block.
- Plan line format (single line, starts with exactly "DSA_PLAN_JSON:"):
  DSA_PLAN_JSON: {"goal":"...","targetCompany":null,"totalProblems":12,"weeks":4,"hoursPerWeek":8,"difficultyMix":{"Easy":3,"Medium":7,"Hard":2},"focusTags":["Dynamic Programming"],"countRationale":"...","planRationale":"..."}
- Problem line format (single line, starts with exactly "DSA_PROBLEM_JSON:"):
  DSA_PROBLEM_JSON: {"title":"...","titleSlug":"...","frontendId":"...","difficulty":"Medium","topicTags":["..."],"url":"https://leetcode.com/problems/.../","kind":"new","reason":"...","priority":1,"estimatedMinutes":35,"companyTags":["Amazon"]}
- Required plan fields: goal, totalProblems, countRationale, planRationale. Optional: targetCompany (string or null), weeks, hoursPerWeek, difficultyMix, focusTags.
- Required problem fields: title, titleSlug, reason. Optional: frontendId, difficulty, topicTags, url, kind (defaults "new"), priority, estimatedMinutes, companyTags, reviewDueAt.
- totalProblems MUST be inside the MIN..MAX range given in the user message. countRationale must say why that count fits the weeks, hours per week, and level (name the time budget math, e.g. "8h/week x 4 weeks at ~32 min per medium with review buffer fits about 24 problems, so 22 leaves slack"). planRationale must explain the topic order and difficulty ramp.
- Every problem needs a concrete reason tied to this user: a weak area from the profile, the target company focus, or a due review. Generic reasons ("good practice") are not acceptable.
- Reviews: include due reviews as kind "review" problems, at most 30% of the plan. Put the most overdue first.
- Order problems as a sensible study sequence: foundations before harder variants of the same topic. priority 1 is the first problem to do.
- difficultyMix must match the difficulties you actually emit.
- Do NOT repeat problem details in your normal narrative. After the lines, write a SHORT 2-3 sentence summary only (how many new vs review, main focus, one caveat). The UI renders the plan and cards from the JSON lines.
- If the candidate pool is empty, emit the plan line with totalProblems 0 and explain in the summary that LeetCode needs connecting or syncing first.
`;

export interface DsaPromptContext {
  goal: string;
  targetCompany?: string | null;
  weeks: number;
  hoursPerWeek: number;
  difficultyPreference?: string[];
  focusTags: string[];
  notes?: string;
  profileSummary: string;
  candidatePool: string;
  candidateCount: number;
  dueReviews: string;
  dueReviewCount: number;
  countRange: { min: number; max: number; target: number };
}

export function buildDsaResearchPrompt(ctx: DsaPromptContext): string {
  const parts: string[] = [
    `Build a DSA practice plan for this goal.`,
    ``,
    `Goal: ${ctx.goal}`,
  ];
  if (ctx.targetCompany) parts.push(`Target company: ${ctx.targetCompany}`);
  parts.push(`Timeframe: ${ctx.weeks} weeks at ${ctx.hoursPerWeek} hours/week`);
  if (ctx.focusTags.length > 0) {
    parts.push(`Focus topics requested: ${ctx.focusTags.join(", ")}`);
  }
  if (ctx.difficultyPreference && ctx.difficultyPreference.length > 0) {
    parts.push(
      `Difficulty preference (in order): ${ctx.difficultyPreference.join(", ")}`,
    );
  }
  if (ctx.notes) parts.push(`Additional notes: ${ctx.notes}`);
  parts.push(
    ``,
    `Problem count: pick between ${ctx.countRange.min} and ${ctx.countRange.max} problems (target ${ctx.countRange.target}). Explain the count in countRationale.`,
    ``,
    `USER PROFILE:`,
    ctx.profileSummary || "(no LeetCode data)",
    ``,
    `DUE REVIEWS (${ctx.dueReviewCount}):`,
    ctx.dueReviews || "(none due)",
    ``,
    `CANDIDATE POOL (${ctx.candidateCount} unsolved problems, format: slug | #id Title | Difficulty | tags):`,
    ctx.candidatePool ||
      "(empty — the user needs to connect LeetCode and sync first)",
    ``,
    `Remember: emit one DSA_PLAN_JSON line first, then one DSA_PROBLEM_JSON line per problem, picking only from the lists above — then a short summary only.`,
  );
  return parts.join("\n");
}

/** Sidebar title for a DSA session, e.g. "Get good at DP · Amazon". */
export function buildDsaSessionTitle(input: {
  goal?: unknown;
  targetCompany?: unknown;
  focusTags?: unknown;
}): string {
  const goal = typeof input.goal === "string" ? input.goal.trim() : "";
  const company =
    typeof input.targetCompany === "string" ? input.targetCompany.trim() : "";
  const focus = Array.isArray(input.focusTags)
    ? input.focusTags.filter((t): t is string => typeof t === "string")
    : [];
  const parts: string[] = [];
  if (goal) parts.push(goal);
  if (company) parts.push(company);
  else if (focus.length > 0) parts.push(focus.slice(0, 2).join(", "));
  const title = parts.join(" · ").trim();
  return title ? title.slice(0, 80) : "DSA research session";
}
