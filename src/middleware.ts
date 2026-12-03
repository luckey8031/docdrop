import { NextResponse, type NextRequest } from "next/server";

/**
 * Global Pre-Deploy Security Middleware (Controls #02, #03, #07, #16)
 * - #02: Strict CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy
 * - #03: Cross-origin CSRF Origin validation on mutating requests (exempting HMAC-signed webhooks)
 * - #07: Sliding-window rate limiter on /api/auth/session returning HTTP 429 + Retry-After
 * - #16: Explicit ALLOWED_ORIGINS CORS allowlist (never wildcard '*' with credentials) + HSTS
 */

const authRateMap = new Map<string, number[]>();

function isOriginAllowed(origin: string, reqHost: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.host === reqHost) return true;
    const allowlist = (process.env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return allowlist.includes(origin);
  } catch {
    return false;
  }
}

function applySecurityHeaders(res: NextResponse, origin: string | null, reqHost: string) {
  res.headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' ws: wss: https://platform-api.wisprflow.ai https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ")
  );
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set(
    "Permissions-Policy",
    "camera=(), geolocation=(), payment=(), microphone=(self)"
  );

  if (process.env.NODE_ENV === "production") {
    res.headers.set(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains; preload"
    );
  }

  if (origin && isOriginAllowed(origin, reqHost)) {
    res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Access-Control-Allow-Credentials", "true");
    res.headers.set("Vary", "Origin");
  }
  return res;
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();
  const origin = req.headers.get("origin");
  const reqHost = req.headers.get("host") || "localhost:3000";

  // #03 CSRF Origin check on mutating API routes (signed webhooks verified by HMAC #17)
  if (
    pathname.startsWith("/api/") &&
    !pathname.startsWith("/api/webhooks/") &&
    ["POST", "PUT", "PATCH", "DELETE"].includes(method) &&
    origin &&
    !isOriginAllowed(origin, reqHost)
  ) {
    return applySecurityHeaders(
      NextResponse.json(
        { ok: false, error: "CSRF check failed: untrusted Origin header." },
        { status: 403 }
      ),
      origin,
      reqHost
    );
  }

  // #07 Rate limit sensitive auth endpoint (15 req/min per IP)
  if (pathname === "/api/auth/session" && method === "POST") {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "local";
    const now = Date.now();
    const windowMs = 60_000;
    const recent = (authRateMap.get(ip) || []).filter((t) => t > now - windowMs);
    if (recent.length >= 15) {
      const retryAfter = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      const res = NextResponse.json(
        { ok: false, error: "Too many authentication attempts. Try again shortly." },
        { status: 429 }
      );
      res.headers.set("Retry-After", String(retryAfter));
      return applySecurityHeaders(res, origin, reqHost);
    }
    recent.push(now);
    authRateMap.set(ip, recent);
  }

  const res = NextResponse.next();
  return applySecurityHeaders(res, origin, reqHost);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
