import { getAllAssertionResults } from "@lhci/utils/src/assertions.js";

export const assertions = {
  "categories:performance": ["error", { minScore: 0.85 }],
  "largest-contentful-paint": ["error", { maxNumericValue: 2500 }],
  "cumulative-layout-shift": ["error", { maxNumericValue: 0.1 }],
  "total-blocking-time": ["error", { maxNumericValue: 200 }],
};

export function auditFailures(reports) {
  const results = getAllAssertionResults(
    { assertions, aggregationMethod: "median", includePassedAssertions: true },
    reports,
  );
  if (results.length !== Object.keys(assertions).length)
    throw Error("Incomplete Lighthouse CI assertions");
  return results
    .filter((r) => !r.passed)
    .map((r) => `${r.auditId} ${r.actual} failed ${r.name} ${r.expected}`);
}

const limits = {
  ttfb: 800,
  LCP: 2500,
  CLS: 0.1,
  INP: 200,
  ready: 3000,
  api: 800,
  auth: 500,
  longestQuery: 400,
};

export function medians(samples) {
  if (!samples.length) throw Error("Missing samples");
  const keys = new Set(samples.flatMap(Object.keys));
  return Object.fromEntries(
    Array.from(keys, (key) => {
      const values = samples.map((s) => s[key]).sort((a, b) => a - b);
      if (!values.every((v) => Number.isFinite(v) && v >= 0))
        throw Error(`Invalid or missing ${key}`);
      const mid = Math.floor(values.length / 2);
      const median = (values[mid] + values[values.length - 1 - mid]) / 2;
      return [key, Number(median.toFixed(4))];
    }),
  );
}

// Compare the faster quartile of the candidate with the slower quartile
// of the baseline. With three runs this requires complete separation.
function bounds(report, path, metric) {
  const samples = report.samples?.[path];
  if (!Array.isArray(samples) || samples.length !== report.runs)
    throw Error(`Missing samples for ${path}`);
  const values = samples.map((s) => s[metric]).sort((a, b) => a - b);
  if (!values.every((v) => Number.isFinite(v) && v >= 0))
    throw Error(`Invalid samples for ${path} ${metric}`);
  const offset = Math.floor(values.length / 4);
  return [values[offset], values[values.length - 1 - offset]];
}

export function compare(current, baseline) {
  const failures = [];
  if (
    baseline &&
    (baseline.version !== current.version ||
      baseline.browser !== current.browser ||
      baseline.runs !== current.runs ||
      JSON.stringify(Object.keys(baseline.routes).sort()) !==
        JSON.stringify(Object.keys(current.routes).sort()))
  )
    throw Error("Baseline must use the same version, browser, runs and routes");
  for (const [path, metrics] of Object.entries(current.routes)) {
    const prior = baseline?.routes[path];
    if (prior && Object.keys(prior).some((k) => !(k in metrics)))
      throw Error(`Missing baseline metrics on ${path}`);
    for (const [metric, value] of Object.entries(metrics)) {
      const label = `${path} ${metric}`;
      if (value > limits[metric])
        failures.push(`${label}: ${value} > ${limits[metric]}`);
      if (!baseline) continue;
      const before = prior[metric];
      if (!Number.isFinite(before) || before < 0)
        throw Error(`Invalid baseline ${label}`);
      const [low, high] = bounds(current, path, metric);
      const [priorLow, priorHigh] = bounds(baseline, path, metric);
      if (metric === "score") {
        if (before - value > 5 && priorLow > high)
          failures.push(`${label}: ${before} → ${value}`);
        continue;
      }
      const noise = metric.endsWith("CLS")
        ? 0.02
        : metric === "queries"
          ? 1
          : 75;
      if (low > priorHigh && value - before > Math.max(noise, before * 0.2))
        failures.push(`${label}: ${before} → ${value}`);
    }
  }
  return failures;
}
