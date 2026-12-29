// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth/jwt", () => ({
  getToken: vi.fn(),
}));

import { getToken } from "next-auth/jwt";
import proxy, { config } from "./proxy";
import { isProtectedAdminPath } from "@/lib/auth.config";

const mockGetToken = vi.mocked(getToken);

function request(pathname: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(`http://localhost:3000${pathname}`), {
    headers,
  });
}

describe("proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  // When AUTH_COOKIE_PREFIX is unset, proxy.ts must pass no cookieName at
  // all (undefined) and instead pass secureCookie — getToken() only ever
  // computes NextAuth's own default name (including the __Secure- prefix
  // on https) from secureCookie, once cookieName is undefined; passing a
  // hardcoded name here would be right on http and silently wrong on
  // https. See lib/auth.config.ts's sessionCookieName/isSecureSessionCookie,
  // and lib/auth.config.test.ts for the real-library proof that this
  // matches what NextAuth itself writes.
  it("passes secureCookie instead of a cookieName when AUTH_COOKIE_PREFIX is unset, on http", async () => {
    vi.stubEnv("AUTH_COOKIE_PREFIX", "");
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
    mockGetToken.mockResolvedValue({ id: "user-1" } as never);

    await proxy(request("/admin/catalog"));

    expect(mockGetToken).toHaveBeenCalledWith(
      expect.objectContaining({ cookieName: undefined, secureCookie: false }),
    );
  });

  it("passes secureCookie: true when AUTH_COOKIE_PREFIX is unset, on https", async () => {
    vi.stubEnv("AUTH_COOKIE_PREFIX", "");
    vi.stubEnv("NEXTAUTH_URL", "https://antenne-tilburg.nl");
    mockGetToken.mockResolvedValue({ id: "user-1" } as never);

    await proxy(request("/admin/catalog"));

    expect(mockGetToken).toHaveBeenCalledWith(
      expect.objectContaining({ cookieName: undefined, secureCookie: true }),
    );
  });

  // The actual fix this proves: a throwaway e2e/browser-check server set
  // up with a distinct AUTH_COOKIE_PREFIX checks its OWN prefixed cookie,
  // never the dev server's unprefixed one — see lib/auth.config.ts. An
  // explicit cookieName wins regardless of protocol, so the prefixed name
  // is the same on http and https.
  it("checks the prefixed cookie name when AUTH_COOKIE_PREFIX is set, on http", async () => {
    vi.stubEnv("AUTH_COOKIE_PREFIX", "e2e-");
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3100");
    mockGetToken.mockResolvedValue({ id: "user-1" } as never);

    await proxy(request("/admin/catalog"));

    expect(mockGetToken).toHaveBeenCalledWith(
      expect.objectContaining({ cookieName: "e2e-authjs.session-token" }),
    );
  });

  it("checks the same prefixed cookie name when AUTH_COOKIE_PREFIX is set, on https", async () => {
    vi.stubEnv("AUTH_COOKIE_PREFIX", "e2e-");
    vi.stubEnv("NEXTAUTH_URL", "https://e2e.antenne-tilburg.nl");
    mockGetToken.mockResolvedValue({ id: "user-1" } as never);

    await proxy(request("/admin/catalog"));

    expect(mockGetToken).toHaveBeenCalledWith(
      expect.objectContaining({ cookieName: "e2e-authjs.session-token" }),
    );
  });

  it("redirects an unauthenticated request for an admin page to login", async () => {
    mockGetToken.mockResolvedValue(null);

    const response = await proxy(request("/admin/catalog"));

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/admin/login");
    expect(location.searchParams.get("callbackUrl")).toContain("/admin/catalog");
  });

  it("redirects an unauthenticated request for bare /admin to login", async () => {
    mockGetToken.mockResolvedValue(null);

    const response = await proxy(request("/admin"));

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/admin/login");
  });

  it("lets an authenticated request through to an admin page", async () => {
    mockGetToken.mockResolvedValue({ id: "user-1" } as never);

    const response = await proxy(request("/admin/catalog"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("never checks a token for a non-admin path", async () => {
    const response = await proxy(request("/api/catalog"));

    expect(mockGetToken).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
  });

  it("generates a request id and sets it on the response when none was sent", async () => {
    const response = await proxy(request("/api/catalog"));

    expect(response.headers.get("x-request-id")).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });

  it("passes through a caller-supplied request id instead of generating a new one", async () => {
    const response = await proxy(
      request("/api/catalog", { "x-request-id": "caller-id-123" }),
    );

    expect(response.headers.get("x-request-id")).toBe("caller-id-123");
  });

  it("sets the request id on the redirect response too", async () => {
    mockGetToken.mockResolvedValue(null);

    const response = await proxy(
      request("/admin/catalog", { "x-request-id": "caller-id-123" }),
    );

    expect(response.headers.get("x-request-id")).toBe("caller-id-123");
  });
});

describe("proxy.ts's matcher stays in sync with isProtectedAdminPath", () => {
  // config.matcher is what Next.js uses to decide whether proxy() runs at
  // all; isProtectedAdminPath is a separate, hand-maintained check used
  // inside proxy() to decide whether to redirect. If a future edit widens
  // the matcher's "exclude /admin/login" lookahead (e.g. to exempt a new
  // public admin subpath) without updating isProtectedAdminPath to match,
  // that subpath would never reach proxy() at all — no login redirect, and
  // nothing else would catch it, since every other test here calls
  // isProtectedAdminPath/proxy() directly rather than through Next's real
  // route matcher. This re-derives the matcher's own embedded regex (not
  // isProtectedAdminPath's logic) and cross-checks the two independently.
  const adminPageMatcher = config.matcher.find((m) => m.startsWith("/admin/("));
  if (!adminPageMatcher) {
    throw new Error("admin-page matcher entry not found in config.matcher — update this test");
  }
  const parsed = /^\/admin\/\((.*)\)$/.exec(adminPageMatcher);
  if (!parsed) {
    throw new Error("admin-page matcher shape changed — update this test's parsing");
  }
  const matcherExcludesLogin = new RegExp(`^${parsed[1]}$`);

  it.each([
    "/admin",
    "/admin/login",
    "/admin/login/",
    "/admin/loginx",
    "/admin/catalog",
    "/admin/catalog/123",
  ])("agrees with the matcher's own pattern for %s", (path) => {
    const matcherSaysProtected =
      path === "/admin" || matcherExcludesLogin.test(path.slice("/admin/".length));
    expect(isProtectedAdminPath(path)).toBe(matcherSaysProtected);
  });
});
