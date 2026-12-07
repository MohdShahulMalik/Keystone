// Intent: the SM-2 variant must space reviews sensibly. AGAIN resets and
// reschedules in 10 minutes, GOOD grows 1d -> 6d -> ease-scaled, EASY
// grows faster, ease never drops below the floor, interval caps at 90d.
import { describe, expect, test } from "bun:test";
import {
  INITIAL_REVIEW_STATE,
  normalizeRating,
  scheduleReview,
} from "@/lib/leetcode/srs";

const NOW = new Date("2026-12-07T12:00:00Z");

describe("scheduleReview", () => {
  test("first GOOD review lands in 1 day", () => {
    const r = scheduleReview(INITIAL_REVIEW_STATE, "GOOD", NOW);
    expect(r.intervalDays).toBe(1);
    expect(r.repetitions).toBe(1);
    expect(r.dueAt.getTime()).toBe(NOW.getTime() + 24 * 60 * 60 * 1000);
  });

  test("second GOOD review lands in 6 days", () => {
    const first = scheduleReview(INITIAL_REVIEW_STATE, "GOOD", NOW);
    const second = scheduleReview(first, "GOOD", NOW);
    expect(second.intervalDays).toBe(6);
    expect(second.repetitions).toBe(2);
  });

  test("third GOOD review grows by the ease factor", () => {
    const s1 = scheduleReview(INITIAL_REVIEW_STATE, "GOOD", NOW);
    const s2 = scheduleReview(s1, "GOOD", NOW);
    const s3 = scheduleReview(s2, "GOOD", NOW);
    expect(s3.intervalDays).toBeCloseTo(6 * 2.5, 5);
  });

  test("AGAIN resets repetitions, counts a lapse, reschedules in 10 minutes", () => {
    const state = {
      intervalDays: 6,
      easeFactor: 2.5,
      repetitions: 2,
      lapses: 0,
    };
    const r = scheduleReview(state, "AGAIN", NOW);
    expect(r.repetitions).toBe(0);
    expect(r.lapses).toBe(1);
    expect(r.easeFactor).toBeCloseTo(2.3, 5);
    expect(r.dueAt.getTime()).toBe(NOW.getTime() + 10 * 60 * 1000);
  });

  test("EASY first review lands further out than GOOD", () => {
    const easy = scheduleReview(INITIAL_REVIEW_STATE, "EASY", NOW);
    const good = scheduleReview(INITIAL_REVIEW_STATE, "GOOD", NOW);
    expect(easy.intervalDays).toBeGreaterThan(good.intervalDays);
    expect(easy.easeFactor).toBeGreaterThan(good.easeFactor);
  });

  test("HARD grows slowly and drops ease", () => {
    const state = {
      intervalDays: 6,
      easeFactor: 2.5,
      repetitions: 3,
      lapses: 0,
    };
    const r = scheduleReview(state, "HARD", NOW);
    expect(r.intervalDays).toBeCloseTo(7.2, 5);
    expect(r.easeFactor).toBeLessThan(2.5);
  });

  test("ease factor floors at 1.3 and interval caps at 90 days", () => {
    const state = {
      intervalDays: 80,
      easeFactor: 1.3,
      repetitions: 9,
      lapses: 4,
    };
    const r = scheduleReview(state, "EASY", NOW);
    expect(r.intervalDays).toBeLessThanOrEqual(90);
    const again = scheduleReview(state, "AGAIN", NOW);
    expect(again.easeFactor).toBe(1.3);
  });

  test("ratings are case-insensitive and garbage throws", () => {
    expect(normalizeRating("good")).toBe("GOOD");
    expect(normalizeRating(" Again ")).toBe("AGAIN");
    expect(() => normalizeRating("meh")).toThrow();
    expect(scheduleReview(INITIAL_REVIEW_STATE, "easy", NOW).lastRating).toBe(
      "EASY",
    );
  });
});
