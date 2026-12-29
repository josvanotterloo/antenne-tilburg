import type { NextAuthConfig } from "next-auth";
import type { AdminLocale } from "@prisma/client";

import { ADMIN_LOCALES } from "@/lib/user-input";

// Same admin-page pattern proxy.ts checks explicitly before redirecting
// (see proxy.ts — it calls next-auth/jwt's getToken() directly rather than
// relying on an `authorized` callback; empirically, wrapping `auth` with a
// custom middleware function does NOT auto-apply `authorized`'s redirect,
// confirmed by a live test that let an unauthenticated request straight
// through to /admin/catalog, so that mechanism isn't used here).
//   isProtectedAdminPath("/admin/catalog") → true
//   isProtectedAdminPath("/admin/login") → false
//   isProtectedAdminPath("/admin/login-audit") → true
//     (edge case: starts with "login" but isn't the login page — the exact
//     bug ec64f81 fixed; see lib/auth.config.test.ts's property tests)
//   isProtectedAdminPath("/api/catalog") → false
//     (no failure case exists — a plain string check, never throws; this
//     is simply "not under /admin at all")
// Asserted in lib/auth.config.test.ts's "isProtectedAdminPath" describe block.
export function isProtectedAdminPath(pathname: string): boolean {
  if (pathname === "/admin") return true;
  if (!pathname.startsWith("/admin/")) return false;
  const rest = pathname.slice("/admin/".length);
  return rest !== "login" && !rest.startsWith("login/");
}

// Browsers key cookies by host, not port — localhost:3000 (a real dev
// server), localhost:3100/3101 (throwaway e2e/browser-check servers
// Claude Code starts, each with its own freshly generated
// NEXTAUTH_SECRET) all read and write the SAME "authjs.session-token"
// cookie by default. A login on one of the throwaway servers overwrites
// that cookie with a JWT signed by a secret the dev server doesn't know,
// silently logging the real session out next time it's checked (getToken
// just can't decrypt it, same as no cookie at all). AUTH_COOKIE_PREFIX,
// set only for those throwaway servers (see
// docs/features/e2e-smoke-test.md), renames every NextAuth cookie so
// they can never collide with the dev server's unprefixed ones.
//
// Reads the env var fresh on every call rather than caching it at module
// scope, so a test can exercise both branches via vi.stubEnv without
// vi.resetModules() — same convention as lib/sentry-init-options.ts.
// Exported so proxy.ts's getToken() call stays in sync with whatever name
// NextAuth itself is configured to write.
//
// Returns undefined when AUTH_COOKIE_PREFIX is unset — NextAuth's own
// default cookie name is NOT just "authjs.session-token": verified
// empirically (encoding/decoding real tokens against the real
// next-auth/jwt + @auth/core handler) that it also prepends __Secure- when
// NEXTAUTH_URL/AUTH_URL's protocol is https — and getToken()'s own
// `cookieName` default only ever resolves to the plain, non-secure name
// (its internal default is `secureCookie ?? false`, independent of any
// env var). So returning a hardcoded name here for the unset case would
// silently break production over HTTPS: proxy.ts would ask getToken() to
// look for the wrong cookie. Instead, proxy.ts passes nothing for
// `cookieName` and passes `secureCookie: isSecureSessionCookie()`
// instead, letting getToken() derive the exact same name NextAuth itself
// would use.
export function sessionCookieName(): string | undefined {
  const prefix = process.env.AUTH_COOKIE_PREFIX;
  return prefix ? `${prefix}authjs.session-token` : undefined;
}

// NextAuth/Auth.js decides whether to write __Secure-/__Host--prefixed
// cookies from NEXTAUTH_URL's (or AUTH_URL's) protocol alone — confirmed
// empirically that it does NOT look at the actual incoming request's own
// protocol, and defaults to false when neither env var is set. Mirrored
// here so proxy.ts's getToken() call agrees with NextAuth's own choice.
export function isSecureSessionCookie(): boolean {
  const url = process.env.NEXTAUTH_URL || process.env.AUTH_URL || "";
  return url.startsWith("https://");
}

function cookieOverrides() {
  const prefix = process.env.AUTH_COOKIE_PREFIX;
  if (!prefix) return {};
  return {
    cookies: {
      sessionToken: { name: sessionCookieName() },
      callbackUrl: { name: `${prefix}authjs.callback-url` },
      csrfToken: { name: `${prefix}authjs.csrf-token` },
    },
  };
}

// Edge-safe base config: no database and no db-backed providers, so the middleware
// can validate the JWT session without pulling Prisma into the Edge runtime. The
// Credentials provider (which hits the DB) is added in lib/auth.ts (Node runtime).
export const authConfig = {
  pages: { signIn: "/admin/login" },
  session: { strategy: "jwt" },
  secret: process.env.NEXTAUTH_SECRET,
  trustHost: true,
  providers: [],
  ...cookieOverrides(),
  callbacks: {
    jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.locale = user.locale;
      }
      if (
        trigger === "update" &&
        ADMIN_LOCALES.includes(session?.user?.locale as AdminLocale)
      ) {
        token.locale = session!.user!.locale as AdminLocale;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id as string;
        session.user.locale = token.locale as AdminLocale;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
