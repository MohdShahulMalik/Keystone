import { expect, test } from "bun:test";
import { auditFailures, compare, medians } from "../../benchmarks/budgets.mjs";

test("medians tolerate outliers but reject missing measurements", () => {
  expect(medians([{ ready: 9000 }, { ready: 100 }, { ready: 120 }])).toEqual({
    ready: 120,
  });
  expect(() => medians([{ ready: 100 }, {}])).toThrow("missing ready");
});

test("budgets and baseline checks enforce both directions and noise floors", () => {
  const report = (metrics) => ({
    version: 2,
    browser: "chromium",
    runs: 3,
    routes: { "/": metrics },
    samples: { "/": [metrics, metrics, metrics] },
  });
  const baseline = report({ ready: 1000, score: 96, INP: 16, CLS: 0 });
  expect(
    compare(report({ ready: 1100, score: 93, INP: 32, CLS: 0.01 }), baseline),
  ).toEqual([]);
  expect(
    compare(report({ ready: 1300, score: 90, INP: 32, CLS: 0.04 }), baseline),
  ).toHaveLength(3);
  expect(compare(report({ ready: 3001 }))).toHaveLength(1);
  const noisy = report({ ready: 1400 });
  noisy.samples["/"][0] = { ready: 900 };
  expect(compare(noisy, report({ ready: 1000 }))).toEqual([]);
  expect(() => compare(report({ ready: 1000 }), baseline)).toThrow(
    "Missing baseline",
  );
  expect(() => compare({ ...baseline, runs: 1 }, baseline)).toThrow("Baseline");
});

test("Lighthouse CI fails slow majorities, not one slow navigation", () => {
  const result = (lcp) => ({
    finalUrl: "http://localhost/",
    categories: { performance: { score: 0.95 } },
    audits: {
      "largest-contentful-paint": { numericValue: lcp, score: 0.8 },
      "cumulative-layout-shift": { numericValue: 0, score: 1 },
      "total-blocking-time": { numericValue: 0, score: 1 },
    },
  });
  expect(auditFailures([result(1000), result(1200), result(3500)])).toEqual([]);
  expect(
    auditFailures([result(1000), result(3100), result(3500)])[0],
  ).toContain("largest-contentful-paint");
});
