# Production benchmarks

Use Node 22.19+ and Bun. Run from the project root with the same database,
model service and compute resources for both measurements. Use a dedicated
test account with representative listings, sessions and DSA data.

```sh
bun install --frozen-lockfile
bun run playwright install chromium --only-shell
bun run build
bun run benchmark --public --out public.json
```

For full coverage, supply `BENCHMARK_EMAIL` and `BENCHMARK_PASSWORD` via
your shell or CI secret store. Sign-in uses the normal email login endpoint.
The runner keeps cookies in memory. It does not create accounts or submit
research, but loading research pages can start the configured model service.

```sh
bun run benchmark --out before.json
# Rebuild the candidate with the same settings, then:
bun run benchmark --baseline before.json --out after.json
```

By default the runner starts and stops the production server on
`http://127.0.0.1:5421`. Configure Better Auth to accept that origin.
Use `--url https://staging.example.com` for an existing deployment.
Use `--runs 1` for smoke checks; the default is three samples per route.
Reports are created exclusively: choose a new output name for each run.
The default output is `benchmark-<timestamp>.json`. Comparisons include
`changes` (candidate minus baseline, in the original units).

## Reading the results

- Playwright measures navigation TTFB, LCP, CLS and one scripted keyboard
  interaction (lab INP) in fresh desktop browser contexts. Section times are
  milliseconds from navigation until a rendering frame sees visible markup.
  `ready` covers all required selectors; it does not imply hydration of
  every component. See `benchmarks/browser.mjs` for the route checklist.
- Lighthouse runs simulated mobile performance audits of `/`, `/login`
  and `/signup`. Lighthouse CI checks median performance ≥85, LCP ≤2500 ms,
  CLS ≤0.1 and total blocking time ≤200 ms.
- The authenticated session API is measured end to end. `BENCHMARK_TIMING=1`
  enables auth handler `Server-Timing` and numeric Prisma query logs. The
  managed server sets this automatically. Query counts and longest durations
  include all queries during each sample, including prefetches. Use an idle,
  isolated server. External URL runs omit query logs.
- `benchmarks/budgets.mjs` sets the absolute thresholds. Baseline checks
  flag increases over both 20% and 75 ms (0.02 for CLS, one query for query
  counts), or a score drop over five points. To filter noise, the middle
  ranges of the samples must also be separated (discard the outer quarter
  on each side, rounded down; with three runs, all three must be slower).
  Absolute budgets always apply. Match browser, run count,
  route coverage and timing settings. A nonzero exit fails CI. Budget
  failures are included in the JSON; incomplete runs abort without a report.

Run the gate tests with `bun test tests/unit/benchmark.test.mjs`.

## GitHub Actions

`docs/benchmark-actions.yml` measures an **already deployed staging site**.
Deploy the revision you want to measure first. The checkout supplies the
benchmark code; it does not deploy the application.

1. In **Settings → Secrets and variables → Actions**, set repository
   variable `BENCHMARK_URL` to the HTTPS origin (no path). Add repository
   secrets `BENCHMARK_EMAIL` and `BENCHMARK_PASSWORD` for a staging user.
2. Copy the template to `.github/workflows/benchmark.yml`, commit it and
   push `performance/benchmarking`. The workflow runs on that initial push.
   Manual **Run workflow** is available after it reaches the default branch.
3. Open **Actions → Keystone benchmarks**. The `keystone-benchmarks`
   artifact contains the JSON, including failures when budgets are exceeded.
   Reports expire after seven days. Each job has a 15-minute limit.

To let a local agent review private results, grant a fine-grained GitHub
token access to this repository only, with **Actions: Read-only**. Set it
as `GH_TOKEN` in the agent process environment and provide the repository
and run ID. Alternatively, download the artifact and share just its JSON.
