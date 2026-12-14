import type { NextConfig } from "next";

/**
 * Baseline security headers for an auth-cookie app. Enforcing a strict CSP is
 * a follow-up: Next.js needs nonce-based inline scripts wired through the
 * server first. Until then we ship a Report-Only baseline so violations are
 * visible without breaking the app.
 */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  // Report-Only baseline: tighten and enforce once real violation reports
  // come in. 'unsafe-inline' is required for Next's inline bootstrap
  // scripts/styles; removing it belongs to the enforce-mode follow-up.
  {
    key: "Content-Security-Policy-Report-Only",
    value:
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  },
];

const nextConfig: NextConfig = {
  reactCompiler: true,
  poweredByHeader: false,
  // Traced minimal server (.next/standalone) for the Docker runner image.
  output: "standalone",
  // pdf-parse resolves its pdf.js worker via a runtime-relative path
  // ("./pdf.worker.mjs"); bundling it into the server chunks breaks that
  // resolution (prod: "Setting up fake worker failed: Cannot find module").
  // Keep it external so it runs from real node_modules.
  // ws probes optional native modules. Bundling those probes can substitute
  // empty modules and break Neon connections on the first masked frame.
  serverExternalPackages: ["pdf-parse", "ws"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
