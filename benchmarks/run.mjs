import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import lighthouse from "lighthouse";
import { chromium } from "playwright";
import { measure, protectedPages, publicPages, session } from "./browser.mjs";
import { auditFailures, compare, medians } from "./budgets.mjs";

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    public: { type: "boolean" },
    runs: { type: "string", default: "3" },
    baseline: { type: "string" },
    out: { type: "string", default: `benchmark-${Date.now()}.json` },
  },
});
const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 20)
  throw Error("--runs must be an integer between 1 and 20");
const target = new URL(values.url ?? "http://127.0.0.1:5421");
const local = ["localhost", "127.0.0.1"].includes(target.hostname);
if (
  target.href !== `${target.origin}/` ||
  !(target.protocol === "https:" || (local && target.protocol === "http:"))
)
  throw Error("Supply an HTTPS origin or local HTTP origin");
const baseline = values.baseline
  ? JSON.parse(await readFile(values.baseline, "utf8"))
  : undefined;
const queryTimes = [];
let server;
let browser;

async function start() {
  const env = { ...process.env, BENCHMARK_TIMING: "1" };
  delete env.BENCHMARK_PASSWORD;
  delete env.BENCHMARK_EMAIL;
  const cli = createRequire(import.meta.url).resolve("next/dist/bin/next");
  server = spawn(
    process.execPath,
    [cli, "start", "-H", target.hostname, "-p", target.port],
    {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  let ready = false;
  createInterface({ input: server.stdout }).on("line", (line) => {
    if (line.includes("Ready in")) ready = true;
    const match = line.match(/\[benchmark:query\] ([\d.]+)/);
    if (match) queryTimes.push(Number(match[1]));
  });
  for (let i = 0; i < 200; i++) {
    if (server.exitCode !== null) throw Error("Next failed to start");
    if (ready) return;
    await delay(100);
  }
  throw Error("Timed out starting Next");
}

async function api(storageState) {
  const context = await browser.newContext({ storageState });
  try {
    const start = performance.now();
    const res = await context.request.get(
      `${target.origin}/api/auth/get-session`,
      { maxRedirects: 0 },
    );
    if (!res.ok() || !(await res.json())?.user)
      throw Error("Session API did not return a user");
    const metrics = { api: performance.now() - start };
    const timing = res.headers()["server-timing"]?.match(/auth;dur=([\d.]+)/);
    if (timing) metrics.auth = Number(timing[1]);
    else if (server) throw Error("Missing auth Server-Timing header");
    return metrics;
  } finally {
    await context.close();
  }
}

async function sample(fn) {
  const samples = [];
  for (let i = 0; i < runs; i++) {
    queryTimes.length = 0;
    const metrics = await fn();
    if (server) {
      metrics.queries = queryTimes.length;
      metrics.longestQuery = Math.max(0, ...queryTimes);
    }
    samples.push(metrics);
  }
  return samples;
}

async function audit(url, port, failures) {
  const reports = [];
  for (let i = 0; i < runs; i++) {
    const { lhr } = await lighthouse(url.href, {
      port,
      hostname: "127.0.0.1",
      onlyCategories: ["performance"],
      logLevel: "error",
    });
    if (
      lhr.runtimeError ||
      new URL(lhr.finalDisplayedUrl).pathname !== url.pathname
    )
      throw Error(`Invalid Lighthouse navigation: ${url.pathname}`);
    reports.push(lhr);
  }
  for (const failure of auditFailures(reports))
    failures.push(`${url.pathname} ${failure}`);
  return reports.map((r) => ({
    score: r.categories.performance.score * 100,
    mobileLCP: r.audits["largest-contentful-paint"].numericValue,
    mobileCLS: r.audits["cumulative-layout-shift"].numericValue,
    mobileTBT: r.audits["total-blocking-time"].numericValue,
  }));
}

async function run() {
  if (!values.url) await start();
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  browser = await chromium.launch({
    headless: true,
    args: [`--remote-debugging-port=${port}`],
  });
  const routes = {};
  const samples = {};
  const failures = [];
  const report = {
    version: 2,
    browser: browser.version(),
    runs,
    routes,
    samples,
    failures,
  };
  if (!values.public) {
    const state = await session(
      browser,
      target.origin,
      process.env.BENCHMARK_EMAIL,
      process.env.BENCHMARK_PASSWORD,
    );
    samples["/api/auth/get-session"] = await sample(() => api(state));
    if (server && samples["/api/auth/get-session"].some((s) => !s.queries))
      throw Error("No Prisma timings recorded");
    for (const [path, selectors] of Object.entries(protectedPages)) {
      console.log("Playwright", path);
      samples[path] = await sample(() =>
        measure(browser, new URL(path, target), selectors, state),
      );
    }
  }
  for (const [path, selectors] of Object.entries(publicPages)) {
    console.log("Playwright + Lighthouse", path);
    const url = new URL(path, target);
    const desktop = await sample(() => measure(browser, url, selectors));
    const mobile = await audit(url, port, failures);
    samples[path] = desktop.map((metrics, i) => ({ ...metrics, ...mobile[i] }));
  }
  for (const [path, readings] of Object.entries(samples))
    routes[path] = medians(readings);
  failures.push(...compare(report, baseline));
  if (baseline) {
    // Absolute differences in the same units as the measurements.
    report.changes = Object.fromEntries(
      Object.entries(routes).map(([path, metrics]) => [
        path,
        Object.fromEntries(
          Object.entries(metrics).map(([key, value]) => [
            key,
            Number((value - baseline.routes[path][key]).toFixed(4)),
          ]),
        ),
      ]),
    );
  }
  await writeFile(values.out, `${JSON.stringify(report, null, 2)}\n`, {
    flag: "wx",
  });
  console.table(
    Object.fromEntries(
      Object.entries(routes).map(([path, metrics]) => [
        path,
        Object.fromEntries(
          Object.entries(metrics).filter(
            ([key]) => !key.startsWith("section:"),
          ),
        ),
      ]),
    ),
  );
  console.log(`Report: ${values.out}`);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
}

try {
  await run();
} finally {
  await browser?.close();
  server?.kill();
}
