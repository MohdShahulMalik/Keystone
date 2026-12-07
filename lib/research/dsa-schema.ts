import { z } from "zod";

// Streamed DSA shapes — mirror the DSA_PLAN_JSON / DSA_PROBLEM_JSON contract
// in lib/opencode/prompts.ts (DSA_SYSTEM_PROMPT). Keep in sync.

export const DIFFICULTY_VALUES = ["Easy", "Medium", "Hard"] as const;
export type DsaDifficulty = (typeof DIFFICULTY_VALUES)[number];

const httpsUrl = z
  .string()
  .url()
  .refine((value) => /^https?:\/\//i.test(value.trim().toLowerCase()), {
    message: "url must be http(s)",
  });

export const StreamedDsaPlanSchema = z.object({
  goal: z.string().min(1),
  targetCompany: z.string().nullable().optional(),
  totalProblems: z.number().int().min(0).max(200),
  weeks: z.number().int().min(1).max(52).default(4),
  hoursPerWeek: z.number().int().min(1).max(60).default(8),
  difficultyMix: z
    .object({
      Easy: z.number().int().min(0).default(0),
      Medium: z.number().int().min(0).default(0),
      Hard: z.number().int().min(0).default(0),
    })
    .partial()
    .optional(),
  focusTags: z.array(z.string()).default([]),
  countRationale: z.string().min(1),
  planRationale: z.string().min(1),
});

export type StreamedDsaPlan = z.infer<typeof StreamedDsaPlanSchema>;
export type DsaPlanPayload = StreamedDsaPlan & {
  id: string;
  sessionId: string;
  seq: number;
};

export const StreamedDsaProblemSchema = z.object({
  title: z.string().min(1),
  titleSlug: z
    .string()
    .min(1)
    .regex(/^[a-z0-9-]+$/, "titleSlug must be a leetcode slug"),
  frontendId: z.string().default(""),
  difficulty: z.enum(DIFFICULTY_VALUES).default("Medium"),
  topicTags: z.array(z.string()).default([]),
  url: httpsUrl.nullable().optional(),
  kind: z.enum(["new", "review"]).default("new"),
  reason: z.string().min(1),
  priority: z.number().int().min(1).max(999).default(1),
  estimatedMinutes: z.number().int().min(5).max(300).optional(),
  companyTags: z.array(z.string()).default([]),
  reviewDueAt: z.string().nullable().optional(),
});

export type StreamedDsaProblem = z.infer<typeof StreamedDsaProblemSchema>;
export type DsaProblemPayload = StreamedDsaProblem & {
  id: string;
  sessionId: string;
  seq: number;
};

export function dsaProblemUrl(titleSlug: string): string {
  return `https://leetcode.com/problems/${titleSlug}/`;
}
