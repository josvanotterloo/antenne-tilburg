# Go-live checklist

The single list for what gates launch. Supersedes any go-live item
numbering in `docs/qa/` (see `go-live-persistence-note.md`, now outdated).

## Infrastructure
1. [ ] Hetzner VPS, Ubuntu 24.04, ~€8/month, automatic backups.
2. [ ] Cloudflare zone for `antenne-tilburg.nl` + nameserver switch. Do not
       point the A record at the VPS until the chain check passes.
3. [ ] Termius and Tailscale on laptop and phone.
4. [ ] Lock down the VPS: SSH keys only, port 443 from Cloudflare IPs only,
       no public SSH.
5. [ ] Backups — set up before anything else on the server: nightly,
       covering the database dump, `data/`, and the uploads directory.
       Destination must be private, never the public repo.
6. [ ] Caddy with the Cloudflare DNS plugin.
7. [ ] tmux and Claude Code on the VPS. Decide on
       `permissions.denyInsteadOfPrompting` vs. `--permission-prompts none`
       for unattended sessions, after reading the two unread settings
       sections. Not for laptop sessions.
8. [ ] Handover CLAUDE.md on the server.

## Uploads
- [ ] Decide where uploads live before deploy. Default: a persistent
      directory outside the release folder, served by Caddy, with the app
      writing to it. Object Storage stays on the backlog. Depends on the
      result of the read-only check of runtime files in `public/`.

## Security scan
- [ ] Run Strix remotely, after the VPS, Caddy, and a first deploy exist —
      with its own scratch database and throwaway admins. Never against
      production data. Open: which server, and where the model comes from.

## Application
- [ ] Production env vars: `RESEND_API_KEY`,
      `NEWSLETTER_FROM=newsletter@antenne-tilburg.nl`,
      `EMAIL_ENCRYPTION_KEY`, `SENTRY_DSN` (set at build time),
      `SENTRY_AUTH_TOKEN`. `AUTH_COOKIE_PREFIX` must NOT be set in
      production — it exists only for throwaway e2e/browser-check servers
      (see `docs/features/e2e-smoke-test.md`); setting it here would make
      every real admin session cookie carry that prefix for no reason.
- [ ] Deploy, migrate, seed — with real admin passwords.
- [ ] Verify the Cloudflare → Caddy → app chain.

## Data
- [ ] `db:seed` must have run on the fresh production database before
      anything below — it runs via `tsx` now, not `ts-node` (see
      `tasks/lessons.md`, 2026-12-05), so confirm that's actually what
      ran if seeding was set up any other way.
- [ ] Legacy migration against the production database.
- [ ] Apply the `add_supplier_active` migration
      (`ALTER TABLE "Supplier" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT
      true;` — see `docs/features/supplier-active-status.md`) to the
      production database. Applied so far only to the scratch databases;
      Jos applies this one himself.
- [ ] Post-import verification (never apply on the strength of this
      checklist alone): right after the legacy import, run
      `scripts/uppercase-names.ts` as a **read-only dry run** (no
      `--apply`) against the production database and expect `0 to
      update` everywhere and `0` collisions — the import path already
      routes every name through `forceCapitals` before insert (see
      `docs/features/legacy-migration.md`), so a clean import needs no
      further capitalization; this step just confirms that held. **If
      it reports anything else, read the full output and decide what to
      do before applying anything** — the script will not guess, and
      neither should this checklist. Only if it does report work: take
      a fresh `pg_dump` backup first, then run
      `scripts/uppercase-names.ts --apply --confirm-db=<production
      database name>`, then run the dry run a **second time** and
      confirm it now reports 0 everywhere. See
      `docs/features/uppercase-names.md` for the exact steps and
      `docs/sessions/2026-12-07.md` for how this played out on the dev
      database. Re-run this whole verification after any fresh legacy
      import (see "Fresh legacy dump + a rerun at cutover" below) — a
      re-import brings in rows through the same import path, which is
      already uppercase for Artist names, but a re-run is still the way
      to resync `Product.primaryArtistName` and catch anything the
      import's own dedup missed. **The conversion script's write path
      is only ever exercised at all when the target database still
      holds mixed-case data** — on a clean import, this is a
      verification step, not a write.
- [ ] Subscriber email encryption backfill.
- [ ] Copy blog images into the uploads directory.
- [ ] `customer-orders.md` stays a file for launch — revisit moving it into
      the database if an edit is ever lost.
- [ ] Optional cleanup, not blocking: 366 Various Artists products have an
      empty `contents` field (old-shop import) — they appear on no
      artist's admin catalog page until someone fills it in. See
      `docs/features/admin-artist-page.md`.

## Verify and hand over
- [ ] Confirm a newsletter send works end to end.
- [ ] Tell DJ DMDN the support path (text or call Jos).

## Operations
- [ ] Check the latest master CI run after every deploy-related push.

## Proposed, not yet decided
- [ ] DYMO print mode from the VPS — the print route calls
      `localhost:41951`; DYMO Connect runs on the shop computer. Open:
      paper ID 99012, and the GET-trigger question.
- [ ] Fresh legacy dump + a rerun at cutover.
- [ ] SEO pass + 301 redirects from the old URLs.
- [ ] Custom 404 page before launch.
