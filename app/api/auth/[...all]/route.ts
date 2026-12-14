import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

const handlers = toNextJsHandler(auth);
export const POST = handlers.POST;

export async function GET(request: Request) {
  if (process.env.BENCHMARK_TIMING !== "1") return handlers.GET(request);
  const start = performance.now();
  const response = await handlers.GET(request);
  response.headers.append(
    "Server-Timing",
    `auth;dur=${(performance.now() - start).toFixed(2)}`,
  );
  return response;
}
