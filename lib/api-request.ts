import type { NextRequest } from "next/server";

function webOrigin(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

const localHosts = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "0.0.0.0",
  "[::]",
]);

// Validate in the route so Next.js Proxy doesn't buffer and truncate large uploads.
export function validateApiRequest(req: NextRequest): Response | null {
  const allowedOrigins = new Set<string>();
  const appOrigin = webOrigin(process.env.NEXT_PUBLIC_APP_URL);
  const deployment = process.env.VERCEL_URL;
  const deploymentOrigin = deployment && webOrigin(`https://${deployment}`);
  if (appOrigin) allowedOrigins.add(appOrigin);
  if (deploymentOrigin) allowedOrigins.add(deploymentOrigin);
  const local = localHosts.has(req.nextUrl.hostname);
  if (local || !allowedOrigins.size) allowedOrigins.add(req.nextUrl.origin);

  // Next.js may normalize a loopback request URL to localhost. Preserve the
  // actual browser-facing host so requests from 127.0.0.1 remain same-origin.
  const host = req.headers.get("host");
  if (host !== null) {
    const origin = webOrigin(`${req.nextUrl.protocol}//${host}`);
    if (!origin || /[\\/@?#,\s]/.test(host)) {
      return Response.json({ error: "Invalid Host header" }, { status: 400 });
    }
    const alias = new URL(origin);
    if (
      local &&
      localHosts.has(alias.hostname) &&
      alias.port === req.nextUrl.port
    ) {
      allowedOrigins.add(origin);
    }
  }

  const source =
    req.headers.get("origin") ?? webOrigin(req.headers.get("referer"));
  if (!source || !allowedOrigins.has(source)) {
    return Response.json(
      { error: "Forbidden - invalid Origin/Referer" },
      { status: 403 },
    );
  }

  if (req.method === "POST") {
    const mediaType = req.headers
      .get("content-type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    if (mediaType !== "application/json") {
      return Response.json(
        { error: "Unsupported Media Type" },
        { status: 415 },
      );
    }
  }

  return null;
}
