# Project Instructions

Project-specific docs take precedence over global rules in
`~/.claude/rules/common/` where they conflict.

Antenne Tilburg — website for Antenne Recordshop (electronic-music vinyl & tapes,
inside Sam-Sam vintage, Tilburg). Public site + admin for products, blog, events,
notices, opening hours, newsletter and want-list. Full spec:
`docs/antenne-tilburg-website-plan.md`.

Stack: Next.js 16 (App Router, TypeScript) · React 19 · Prisma + PostgreSQL ·
next-auth v5 (credentials, JWT) · Tailwind CSS.

## Setup
`npm install`, then `npm run dev` to start the dev server on http://localhost:3000.
Copy `.env.example` to `.env` and set `DATABASE_URL` / `NEXTAUTH_SECRET` first.
Seeding also requires `SEED_ADMIN_SHOP_PASSWORD` / `SEED_ADMIN_DEV_PASSWORD` (min 8
chars) — admin passwords are never hardcoded; see `docs/instructions/admin-credentials.md`.
Subscriber emails are encrypted at rest: set `EMAIL_ENCRYPTION_KEY`
(`openssl rand -hex 32`); see `docs/features/email-encryption-at-rest.md`.
Run `npm run prisma:migrate` and `npm run db:seed` to create and seed the database.

## Current Tasks
See `tasks/todo.md` — active work, backlog, and done items. It runs 600+ lines
(tens of thousands of tokens) — never read it whole. Search it or read a
specific line range instead.

## Permanent Lessons
See `tasks/lessons.md` — mistake memory. After any correction from the user, add a
row to `tasks/lessons.md` immediately with the date, mistake, and rule.

## Instructions
- Authorization boundaries (every admin route checks its own session/role): see `docs/instructions/authorization-boundaries.md`
- Branching rules: see `docs/instructions/branching.md`
- Generate a new module/route: see `docs/instructions/generate-route.md`
- Interrogate before generating: see `docs/instructions/interrogate.md`
- Testing philosophy: see `docs/instructions/testing.md`
- Documentation (examples over prose): see `docs/instructions/documentation.md`
- Session log template: see `docs/session-log-template.md`
- Always read context files in full — never use head, tail, or any
  truncation when reading CLAUDE.md, branching.md, testing.md,
  generate-route.md, interrogate.md, lessons.md, todo.md,
  prisma/schema.prisma, DESIGN.md, or PRODUCT.md. If a file requires
  multiple read calls to cover fully, make them. Truncated reads of
  context files are a process violation.

## Testing
Run tests: see `.claude/skills/run-tests/SKILL.md` — always use the run-tests skill,
never construct custom test commands.
CI runs the full suite on every push via GitHub Actions (see
`docs/instructions/ci.md`). Claude Code runs tests during TDD only, not as a
pre-merge verification step.

## Code Discipline
Binding for all work in this repo.

- **Read every file you will touch before touching it** — read, not skim.
- **State your assumptions before writing code**; flag tradeoffs explicitly.
- **Write the minimum code that solves the current problem** — not the future
  one.
- **Your diff should be as small as the task allows** — do not touch what you
  were not asked to touch.
- **When fixing a bug: write the failing test first, watch it fail, then
  fix.** This proves you found the cause, not the symptom.
- **Specs are acceptance criteria**: "reject X, return 400, test both cases" —
  not "add validation".
- **If you find yourself restructuring code you were not asked to change,
  stop and ask.**
- **Any list or checklist that a prompt refers to by item number must exist
  in the repo. Do not refer to items in a list you have not read from a
  file.**

## Testing Philosophy
Binding for all work in this repo. Full version: `docs/instructions/testing.md`.

- Test **behavior, not implementation**: "call X with Y → expect Z", never "this
  element has class `mb-8`".
- **Never** assert CSS classes, Tailwind utilities, or visual styling. A
  styling-only change adds **no** tests.
- Component tests assert what the user sees and does — text, links, form
  submission, error messages, enabled/disabled state — not how it looks.
- Tests must accompany all new lib/ functions and API routes. Tests must be
  behavioral not tautological (never assert output against itself or re-run
  the same logic to produce expected values). The quality gate is mutation
  score ≥ 80% on lib/, not the order in which tests were written. Writing
  tests before implementation is encouraged for complex logic where
  specifying behavior first aids design — but it is not a hard requirement
  and never a theater step where the agent writes both test and
  implementation in the same cognitive moment.
- API routes: test the **contract** — status codes and response shape — not
  internals.
- **Never** change an existing passing test to make new code pass. If an
  existing test breaks, the new code is wrong.

## Test Contract
Binding for all work in this repo. Full version: `docs/instructions/testing.md`
(§ Test Contract).

- **Tests define the interface contract** — code serves the tests, never the
  other way around.
- **Never change an existing passing test to make new code pass** — if it
  breaks, the new code is wrong.
- **The only valid reason to change a test** is when the interface itself has
  deliberately changed.
- **Interface changes are architectural decisions** — always flag them
  explicitly and wait for user approval before proceeding.
- **Test behavior, not implementation** — "when I do X, I expect Y", never
  CSS classes or internal function calls.
- **If you cannot test something behaviorally**, that is a signal the design
  needs rethinking.
- **A shrinking test suite is a warning sign** — removing tests requires
  explicit justification and user approval.

## Autonomy
Long-running-task discipline (commit cadence, never leave uncommitted work) is
in the global CLAUDE.md — applies here too.

### Pushing
Always push to origin after committing to master unless explicitly told
otherwise. Committing to master implies pushing. Never hold back a push
waiting to be asked.

## Session Management
- For any task touching more than 3 files: use Plan Mode (/plan) before writing any code — get approval on the approach before implementation starts
- When errors increase in a long session or Claude makes repeated wrong assumptions: use /rewind rather than manually undoing changes
- Use /context to inspect the context window if Claude makes unexpected assumptions about the codebase
- Update tasks/lessons.md immediately when a new pitfall is discovered — do not wait until close-out
- Do not block the main thread: while Claude Code is running a long task, use the time to plan the next one, review docs, or make decisions that will be needed later
- Context degrades in long sessions — if a session has been running for more than 2 hours or 10+ feature commits, start a fresh session with a clean handoff prompt rather than continuing in a degraded context window
- Context window discipline: start a fresh Claude Code session when either (a) the session has run for more than 10 feature commits, or (b) the context meter reaches 70% or above. Before starting the fresh session, write a handoff summary to docs/superpowers/plans/ covering: what was built, what is in progress, what comes next, and any open decisions. A degraded context produces degraded output — start fresh rather than push through.

## When to run /code-review

Run /code-review:
- Any change to auth, security, encryption, or payment logic
- Any new API route or change to an existing API contract
- Any architectural decision (new lib/ module, new data model, new third-party integration)
- Any change touching more than 5 files
- Before any production deployment

Skip /code-review (rely on CI instead):
- Pure styling changes (CSS, Tailwind classes)
- Copy/content changes
- Documentation and config updates
- Test-only changes with no production code touched
- Minor bug fixes to a single, well-tested function

CI handles security scanning (semgrep + npm audit) and test verification
automatically on every push. /code-review is reserved for architectural
judgment that automated tools cannot replace.

## Model Routing
Use the right model for the task. Wrong model selection wastes tokens and degrades output quality.

**Use Opus or Mythos for:**
- Architecture decisions (new data models, new lib/ modules, system design)
- Security audits and OWASP reviews
- Full codebase analysis (process audits, compliance checks)
- Complex multi-file refactors touching more than 10 files
- Any task where correctness is more important than speed

**Use Sonnet for:**
- Implementation (writing code from an approved plan)
- Tests
- Documentation and session logs
- Bug fixes with a clear diagnosis
- Routine close-out tasks

**Use Haiku for:**
- Trivial, mechanical edits (renames, formatting fixes, boilerplate scaffolding)
- Single-file, low-risk changes with no design decision involved
- Set it per-subagent (`model: claude-haiku-5-5` in the agent's frontmatter), with
  `/model claude-haiku-5-5` for a live session, or for the workflow/sub-agent layer
  via `CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL=claude-haiku-5-5`.

**Default:** Sonnet. Escalate to Opus/Mythos when the task fits the criteria above;
drop to Haiku only for genuinely mechanical work. If in doubt about which model to
use, state the task type and ask.

## Prompting Tips
For complex or ambiguous tasks, prefix your prompt with `ultrathink` to trigger
high-effort reasoning before starting.
