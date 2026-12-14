import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const vitals = await readFile(
  createRequire(import.meta.url).resolve("web-vitals"),
  "utf8",
);
const section = (label) => `[aria-label="${label}"]`;
const research = (label) => ({
  form: section(`${label} research configuration`),
  sessions: section("Previous research sessions"),
  models:
    'form > div:first-child > label:first-child select:enabled:has(option[value]:checked:not([value=""]))',
});

export const publicPages = {
  "/": { headline: "h1", preview: section("Pipeline dashboard preview") },
  "/login": {
    email: 'input[type="email"]',
    password: 'input[type="password"]',
  },
  "/signup": {
    email: 'input[type="email"]',
    password: 'input[type="password"]',
  },
};

export const protectedPages = {
  "/job": Object.fromEntries(
    [
      "Headline metric",
      "Conversion",
      "Pipeline stages",
      "Activity heatmap",
      "Top matches",
      "Salary spread",
      "Agent status",
    ].map((label) => [label, section(label)]),
  ),
  "/listings": {
    filters: section("Job filters"),
    results: section("Job listings"),
  },
  "/dsa": {
    account: section("LeetCode connection"),
    solved: section("Solved problems"),
    streak: section("Day streak"),
    reviews: section("Due reviews"),
  },
  "/dsa/problems": {
    heading: "h1",
    library: `${section("Search problems")}, main section a[href="/research/dsa"]`,
  },
  "/research/job": research("Job"),
  "/research/dsa": research("DSA"),
};

// Install before any streamed markup arrives. Ignore hidden Suspense fragments.
function observe(selectors) {
  window.metrics = {};
  for (const name of ["LCP", "CLS", "INP"]) {
    window.webVitals[`on${name}`](
      ({ value }) => {
        window.metrics[name] = value;
      },
      { reportAllChanges: true, durationThreshold: 16 },
    );
  }
  const pending = new Map(Object.entries(selectors));
  function frame() {
    for (const [name, selector] of pending) {
      const node = document.querySelector(selector);
      if (
        !node?.checkVisibility({
          visibilityProperty: true,
          opacityProperty: true,
        })
      )
        continue;
      window.metrics[`section:${name}`] = performance.now();
      pending.delete(name);
    }
    if (pending.size) requestAnimationFrame(frame);
    else window.metrics.ready = performance.now();
  }
  requestAnimationFrame(frame);
}

export async function session(browser, origin, email, password) {
  if (!email || !password)
    throw Error("Set BENCHMARK_EMAIL and BENCHMARK_PASSWORD or use --public");
  const context = await browser.newContext();
  try {
    const response = await context.request.post(
      `${origin}/api/auth/sign-in/email`,
      {
        data: { email, password },
        headers: { Origin: origin },
        maxRedirects: 0,
      },
    );
    if (!response.ok())
      throw Error(`Benchmark login failed (${response.status()})`);
    return await context.storageState();
  } finally {
    await context.close();
  }
}

export async function measure(browser, url, selectors, storageState) {
  const context = await browser.newContext({
    storageState,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", () => errors.push("browser exception"));
    page.on("response", (res) => {
      if (res.status() >= 400 && new URL(res.url()).origin === url.origin)
        errors.push(`HTTP ${res.status()} ${new URL(res.url()).pathname}`);
    });
    await page.addInitScript({
      content: `${vitals}\n;(${observe})(${JSON.stringify(selectors)})`,
    });
    const response = await page.goto(url.href, {
      waitUntil: "domcontentloaded",
    });
    if (!response?.ok() || new URL(page.url()).pathname !== url.pathname)
      throw Error(
        `Unexpected response for ${url.pathname}: ${response?.status()} ${new URL(page.url()).pathname}`,
      );
    if (
      await page
        .locator('script[src*="turbopack-browser-dev"], nextjs-portal')
        .count()
    )
      throw Error("Benchmark requires a production build");
    await page
      .waitForFunction(() => window.metrics?.ready, null, { timeout: 15000 })
      .catch(async () => {
        const observed = await page.evaluate(() =>
          Object.keys(window.metrics ?? {}),
        );
        throw Error(
          `${url.pathname} missing: ${Object.keys(selectors).filter((k) => !observed.includes(`section:${k}`))}`,
        );
      });
    await page.waitForLoadState("load");
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.waitForFunction(() => window.metrics.LCP !== undefined);
    // Exercise a non-mutating interaction; this is lab INP, not field data.
    const input = page
      .locator(
        'input[type="search"],input[type="email"],textarea,input[placeholder^="Search"]',
      )
      .first();
    if (await input.isVisible())
      await input.pressSequentially("test", { delay: 40 });
    else await page.keyboard.press("Tab");
    await page.waitForFunction(
      () =>
        window.metrics.INP !== undefined && window.metrics.CLS !== undefined,
      null,
      { timeout: 5000 },
    );
    const metrics = await page.evaluate(() => ({
      ...window.metrics,
      ttfb: performance.getEntriesByType("navigation")[0].responseStart,
    }));
    if (errors.length) throw Error(`${url.pathname}: ${errors.join(", ")}`);
    return metrics;
  } finally {
    await context.close();
  }
}
