import type { NextRequest } from "next/server";

const getEnvAllowedOrigins = (): Set<string> => {
  const allowed = new Set<string>();

  if (process.env.NEXT_PUBLIC_APP_URL) {
    allowed.add(process.env.NEXT_PUBLIC_APP_URL);
  }

  if (process.env.VERCEL_URL) {
    allowed.add(`https://${process.env.VERCEL_URL}`);
  }

  return allowed;
};

const ALLOWED_FROM_ENV = getEnvAllowedOrigins();

const isAllowedReferer = (
  referer: string | null,
  allowedOrigins: Set<string>,
) => {
  if (!referer) return false;

  try {
    const refererUrl = new URL(referer);
    return allowedOrigins.has(`${refererUrl.protocol}//${refererUrl.host}`);
  } catch {
    return false;
  }
};

// Validate in the route so Next.js Proxy doesn't buffer and truncate large uploads.
export function validateApiRequest(req: NextRequest): Response | null {
  const allowedOrigins = new Set(ALLOWED_FROM_ENV);
  allowedOrigins.add(req.nextUrl.origin);
  // Next.js may normalize a loopback request URL to localhost. Preserve the
  // actual browser-facing host so requests from 127.0.0.1 remain same-origin.
  const host = req.headers.get("host");
  if (host) {
    try {
      allowedOrigins.add(new URL(`${req.nextUrl.protocol}//${host}`).origin);
    } catch {
      return Response.json({ error: "Invalid Host header" }, { status: 400 });
    }
  }

  const incomingOrigin = req.headers.get("origin");
  const isAllowedOrigin =
    incomingOrigin !== null && allowedOrigins.has(incomingOrigin);
  const isRefererAllowed = isAllowedReferer(
    req.headers.get("referer"),
    allowedOrigins,
  );

  if (!isAllowedOrigin && !isRefererAllowed) {
    return Response.json(
      { error: "Forbidden - invalid Origin/Referer" },
      { status: 403 },
    );
  }

  if (req.method === "POST") {
    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      return Response.json(
        { error: "Unsupported Media Type" },
        { status: 415 },
      );
    }
  }

  return null;
}
