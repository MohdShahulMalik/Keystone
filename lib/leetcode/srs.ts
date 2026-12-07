/**
 * Minimal SM-2 style spaced repetition scheduler.
 *
 * Pure functions only — the caller persists the returned state onto a
 * DsaReview row. Ratings: AGAIN (failed), HARD, GOOD, EASY.
 */

export type ReviewRating = "AGAIN" | "HARD" | "GOOD" | "EASY";

export interface ReviewState {
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
  lapses: number;
}

export const INITIAL_REVIEW_STATE: ReviewState = {
  intervalDays: 0,
  easeFactor: 2.5,
  repetitions: 0,
  lapses: 0,
};

const MIN_EASE = 1.3;
const MAX_INTERVAL_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isReviewRating(value: unknown): value is ReviewRating {
  return (
    value === "AGAIN" ||
    value === "HARD" ||
    value === "Good" ||
    value === "GOOD" ||
    value === "EASY" ||
    value === "Hard" ||
    value === "Easy" ||
    value === "Again"
  );
}

export function normalizeRating(value: unknown): ReviewRating {
  const upper = String(value ?? "")
    .trim()
    .toUpperCase();
  if (
    upper === "AGAIN" ||
    upper === "HARD" ||
    upper === "GOOD" ||
    upper === "EASY"
  ) {
    return upper;
  }
  throw new Error(`Unknown review rating: ${String(value)}`);
}

export interface ScheduleResult extends ReviewState {
  dueAt: Date;
  lastRating: ReviewRating;
}

/**
 * Advance the review state for one rating.
 *
 * First successful review (GOOD) lands in 1 day, then 6 days, then grows by
 * the ease factor. AGAIN resets repetitions, drops ease, and reschedules in
 * 10 minutes (intervalDays stays 0 with a dueAt override handled by caller
 * through the returned dueAt). HARD grows the interval slowly, EASY fast.
 */
export function scheduleReview(
  state: ReviewState,
  ratingInput: ReviewRating | unknown,
  now: Date = new Date(),
): ScheduleResult {
  const rating = normalizeRating(ratingInput);
  const ease = Math.max(MIN_EASE, state.easeFactor || 2.5);

  if (rating === "AGAIN") {
    const nextEase = Math.max(MIN_EASE, ease - 0.2);
    return {
      intervalDays: 0,
      easeFactor: nextEase,
      repetitions: 0,
      lapses: state.lapses + 1,
      dueAt: new Date(now.getTime() + 10 * 60 * 1000),
      lastRating: rating,
    };
  }

  let nextEase = ease;
  let intervalDays: number;
  const repetitions = state.repetitions + 1;

  if (state.repetitions === 0) {
    intervalDays = rating === "EASY" ? 4 : 1;
  } else if (state.repetitions === 1) {
    intervalDays = rating === "EASY" ? 7 : 6;
  } else {
    const multiplier =
      rating === "EASY" ? ease * 1.3 : rating === "HARD" ? 1.2 : ease;
    intervalDays = Math.max(1, (state.intervalDays || 6) * multiplier);
  }

  if (rating === "HARD") nextEase = Math.max(MIN_EASE, ease - 0.15);
  if (rating === "EASY") nextEase = ease + 0.15;
  intervalDays = Math.min(
    MAX_INTERVAL_DAYS,
    Math.round(intervalDays * 10) / 10,
  );

  return {
    intervalDays,
    easeFactor: Math.round(nextEase * 100) / 100,
    repetitions,
    lapses: state.lapses,
    dueAt: new Date(now.getTime() + intervalDays * DAY_MS),
    lastRating: rating,
  };
}

/** Due date for a brand new card the moment it enters practice. */
export function initialDueDate(now: Date = new Date()): Date {
  return new Date(now);
}
