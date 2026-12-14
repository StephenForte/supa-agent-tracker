# Decisions log — Supa Agent Tracker

Append-only. Never renumber. To change a decision, add a new entry and mark the old one
`SUPERSEDED by D-NNN (date, reason)` in place. Tasks cite decisions by id instead of
re-deciding. Only the planner edits this file.

Status values: **Proposed** (planner default, operator may override before T0-01 merges),
**Confirmed** (operator agreed), **Superseded**.

---

### D-001 — Source of truth for requirements
Status: Confirmed (2026-10-14)
`docs/prd/PRD-v0.6.md` is the requirements baseline. Where the PRD says "proposed", the
plan or this log records the concrete choice.

### D-002 — Phase 0 stack
Status: Proposed (2026-10-14)
Vite + React 18/19 + TypeScript (strict) single-page app, React Router (data router),
npm with committed `package-lock.json`. Node 24 LTS pinned via `.node-version` and
`engines`. No server in Phase 0.
Why: PRD Phase 0 is a static mock shell; a SPA deploys to Render as a static site.
Phase 1 adds a Node server (API + MCP) that serves the same built SPA, so view code carries
over. npm chosen because it is already installed; pnpm adds an install step for every
worker for no Phase 0 benefit.
Unverified: Render's static-site Node version handling — T0-07 confirms.

### D-003 — Styling
Status: Proposed (2026-10-14)
Tailwind CSS v4 with a small token layer (`src/styles/tokens.css`) for status colors.
No component library. Accessible primitives (disclosure, dialog, menu) are hand-rolled in
`src/components/ui/` by T0-01 so every later task uses the same ones.

### D-004 — Data-access contract
Status: Proposed (2026-10-14)
All screens read and write through interfaces in `src/data/contracts.ts`:
`TrackerDataSource` (projects, agents, runs, events, tool aggregates, next steps, tokens,
account) and a **separate** `PrivateNotesSource`. Methods are async (Promise-returning)
even in mock mode so Phase 1 swaps in HTTP clients without touching views. Phase 0
implementation: `src/data/mock/` — one in-memory store, subscribe via
`useSyncExternalStore`, deterministic seed, `resetDemo()`.
`TrackerDataSource` must have no method, field or type that can return private-note
content. Agent-facing representations (setup prompt previews, "what an agent sees")
are built only from `TrackerDataSource`.

### D-005 — Domain model and derivation
Status: Proposed (2026-10-14)
Project → LogicalAgent → Run → RunEvent / ToolAggregate / PrReference; NextStep per project;
PrivateNote per project (separate store). Execution state
(`running|finished|failed|cancelled`) and work status
(`in_progress|blocked|waiting_for_review|completed|failed|cancelled`) are separate fields.
Derived values — elapsed, stale, live-running count, stale-running count, review-needed
count, first unfinished step, active-first sort key — live as pure functions in
`src/domain/` with unit tests, and every screen uses them. Stale = execution `running`
and `now - lastContactAt > project.staleThresholdMinutes` (default 15). The demo clock is
injectable (`src/domain/clock.ts`) so tests and fixtures are deterministic; fixtures are
expressed relative to "now" at load/reset.

### D-006 — Null and unknown rendering
Status: Proposed (2026-10-14)
Null/inapplicable field → em dash "—". Requested-but-unreported (model, harness) →
"Unknown". Tool telemetry absent → "No telemetry reported", never 0. Shared formatters in
`src/domain/format.ts`.

### D-007 — Route map (frozen by T0-01)
Status: Proposed (2026-10-14)
`/` → redirect `/projects` · `/projects` · `/projects/new` · `/projects/:projectId` ·
`/projects/:projectId/edit` · `/agents` · `/settings` (account) · `/settings/tokens` ·
`/settings/integrations` · `/login` · `/register` · `/verify-email` · `/forgot-password` ·
`/reset-password` · `/logout` · `*` (not found). Run detail is an expanded row, with an
optional `?run=<runId>` query param for deep links. Adding a route after T0-01 requires a
planner decision entry.

### D-008 — Slot files for cross-task UI
Status: Proposed (2026-10-14)
T0-01 creates placeholder components that other tasks import and later fill, so parallel
tasks never edit each other's files: `src/features/next-steps/{NextStepsPreview,NextStepsPanel}.tsx`,
`src/features/private-notes/{PrivateNotePreview,PrivateNotePanel}.tsx` (owned by T0-04),
`src/features/runs/RunGrid.tsx` (owned by T0-03). Placeholder props are the final props.

### D-009 — Branch, PR and merge contract
Status: Proposed (2026-10-14)
See PLAN.md §Commit-and-merge contract.

### D-010 — No new runtime dependencies after T0-01 without planner approval
Status: Proposed (2026-10-14)
`package.json`/`package-lock.json` are owned by T0-01. A later task that needs a
dependency stops and reports it in the handoff. Reason: lockfile conflicts across four
parallel PRs.

### D-011 — Demo safety
Status: Confirmed (PRD) (2026-10-14)
Persistent "Demo — simulated data" banner. Auth screens never transmit or store what is
typed into password fields (no form submission, value cleared on navigation). Fake tokens
use the prefix `sat_demo_` followed by an obviously fake body (e.g. `sat_demo_NOT_A_REAL_TOKEN_7f3a`). No
`fetch`/XHR to any host in Phase 0 except the app's own static assets. GitHub links are
rendered as plain anchors (`target="_blank" rel="noopener noreferrer"`), never fetched.

### D-012 — Persistence across reload
Status: Proposed (2026-10-14)
Mock state persists to `localStorage` under one versioned key, wrapped in try/catch, and
falls back to the seed. Reset-demo clears it. PRD marks this optional; chosen because the
UX review (T0-07) involves reloads and direct-link checks.

### D-013 — Status label vocabulary
Status: Confirmed by planner for wave 2 (2026-10-14)
Execution: Running, Finished, Failed, Cancelled. Work: In progress, Blocked, Waiting for review,
Completed, Failed, Cancelled. Liveness: Stale. Null: "—". Unreported model/harness: "Unknown".
Absent telemetry: "No telemetry reported". Fixed so T0-02, T0-03 and T0-05, built in parallel,
render identical text. T0-07 may consolidate the label mapping into src/domain/.

### D-014 — Styling and UI primitives after T0-01
Status: Confirmed by planner for wave 2 (2026-10-14)
src/styles/** and src/components/ui/** are frozen during wave 2. Tasks style with Tailwind
utilities and existing tokens. New primitives live in the task's own folder and are proposed for
promotion in the handoff; T0-07 promotes them. Reason: four parallel PRs editing shared CSS or
primitives would conflict.

### D-015 — Page headings, route smoke test, demo-state param
Status: Confirmed by planner for wave 2 (2026-10-14)
Each page keeps the h1 text asserted by src/app/routes.test.tsx (T0-01-owned; not edited in wave 2).
/projects accepts ?demo=loading|error|empty to show those states without changing store data;
it's handled inside the projects page, not as a route.

### D-016 — Phase 0 UX review outcomes
Status: Confirmed by operator (2026-10-15, live review of https://supa-agent-tracker.onrender.com)
Usage: All agents (`/agents`) is the operator's all-day screen; Projects is for start and end of day. `/` stays
on `/projects`. Grid wording and elapsed formatting therefore get the most exposure.
Decisions on docs/ux-review.md findings:
1. Project filter "Stale running" vs run filter "Stale": **keep**. They filter different subjects.
2. Count label "Review needed" becomes **"Waiting for review"**, the same phrase as the work status and the All agents view.
3. "3 of 4 projects shown" becomes **"3 projects shown · 1 archived hidden"** (archived count only when hidden).
4. Card "Remaining: N" becomes **"N open"**.
5. Timeline event kinds are shown as words: Check-in, Status update, Heartbeat, Check-out, Manual close.
6. Tool source is shown as MCP / Native / Shell / Other; event actors are shown as the agent's name or the account's display name.
7. Elapsed omits leading zero units: `21m 59s`, `45s`, `1h 1m 1s`.
8. Narrow-screen demo banner: **keep**.
9. Run-metadata editor: **defer** to Phase 1.
Defect found in review: "+N more" on a run's PR cell gives no visible result. It must bring the run's Pull requests list into view and move focus there.
Implemented by T0-07a.

### D-017 — Phase 1 starts with a client-compatibility spike (P1-A)
Status: Proposed (2026-10-15)
Before any Phase 1 schema, auth or MCP API design, establish what Cursor, Claude Desktop (macOS) and Grok Bot actually
support for a remote MCP server: transport, auth (static bearer header vs OAuth 2.1), and what they expose (subagent tool
inheritance, model identity, hooks for heartbeats). The PRD says bearer tokens are a product requirement, not evidence that
clients accept them (PRD "Accounts and authorization", "Integration deliverables").
- P1-A1 (worker): documented research with citations, plus a throwaway probe server in `spike/mcp-probe/` (own
  package.json; excluded from the app's lint/test/build; never imported by `src/`).
- P1-A2 (operator + planner): the planner deploys the probe as a separate **free-plan** Render web service, with operator
  approval, **not** via the root render.yaml Blueprint. The operator connects each client and records results. The planner
  writes the outcome as the auth decision that gates P1-B/P1-C.
- Probe tokens are generated at deploy time and live only in Render env vars and the operator's client config, never in git.

### D-018 — Phase 1 MCP auth: personal bearer tokens first, OAuth later
Status: **Confirmed by operator (2026-10-15)**
Evidence: docs/plan/p1-a2-results.md. All three initial clients (Cursor 3.24.18, Claude Desktop 2.42304.0 Max, Grok Bot)
connected to the probe with a pasted `Authorization: Bearer` header.
Proposal: Phase 1 implements only the PRD's scoped, revocable, copy-once personal bearer tokens (hash-stored, project-scoped,
server-enforced). OAuth 2.1 (DCR/CIMD, per the Claude auth reference) is deferred until a user's client can't send headers;
the MCP endpoint keeps returning a spec-shaped 401 + `resource_metadata` so OAuth can be added without breaking clients.
Run attribution comes only from the check-in payload (agent_name, harness, model, parent_run_id, all optional except the PRD's
required fields). Observed clientInfo and user-agent are stored as metadata, never as identity.

### D-019 — Phase 1 server stack
Status: Proposed by planner (2026-10-15). P1-B0 verifies current versions and may argue alternatives in its handoff.
One Node 24 + TypeScript server in `server/` (same repo and package as the web app) serves the built SPA, `/api/*` (JSON,
browser session) and `/mcp` (Streamable HTTP, bearer per D-018) from one Render web service (PRD "Deployment and
operations"). Framework Fastify. Postgres via Drizzle ORM with versioned SQL migrations committed under
`server/db/migrations/`. Browser auth via an established library (better-auth proposed: email/password, verification,
reset, sessions, rate limiting); passwords never hashed by hand-rolled code. Local dev/test Postgres via Docker; CI runs a
Postgres service. **Amended 2026-10-15:** the operator's Mac has no Docker but runs Postgres.app (PostgreSQL 18) on
localhost:5432; local tests use it, creating and dropping uniquely named scratch databases only. CI uses a postgres:18
service. Web UI swaps `src/data/mock` for HTTP implementations of the same `TrackerDataSource` /
`PrivateNotesSource` contracts (D-004), so screens don't change.

### D-020 — Phase 1 hosting
Status: **Confirmed by operator (2026-10-15)**
Render web service on the **Starter** plan (no sleep, so heartbeats and stale detection behave) plus **Render Postgres Basic**
(backups). Operator-estimated about $13/month; the planner confirms current prices on Render and gets explicit approval
before provisioning in P1-G. The Phase 0 static site stays until the Phase 1 service replaces it.
Outcome (2026-10-18): Phase 1 production was verified through P1-G2 steps 4–7, and the operator retired the Phase 0 static site. Ops PR #53 removed it from render.yaml, then it was deleted in the dashboard; supa-agent-tracker.onrender.com now returns 404. The demo build mode (D-028) remains for local use and tests.

### D-021 — Transactional email provider
Status: **Confirmed by operator (2026-10-15)**
Resend for verification and reset emails. It requires an operator-controlled sender domain and an API key held only in Render
env vars. The server talks to email through an interface with a console/log implementation for local dev and tests, so no
task needs the real key until P1-G.

### D-022 — Phase 1 registration is invite-only
Status: **Confirmed by operator (2026-10-15)**. Supersedes the PRD's "open registration" for Phase 1 only.
Registration is accepted only for emails on an operator-managed allowlist (env or DB table). Email verification, reset,
sessions, rate limits and per-account isolation stay exactly as the PRD specifies. Open registration can be enabled later
without schema changes.

### D-023 — Next-step authorship and dispatcher reorder
Status: **Confirmed by operator (2026-10-16)**. Resolves PRD "Remaining decisions" 1.
A worker's "own" step is one whose source run was checked in by the same MCP credential (`run_events.actor_credential_id`
on the run's check_in event). Only that credential may edit the step's text or position, or set the waiting note with that
source run. "Dispatcher reconcile" means: any credential granted the project may **reorder** the whole list. The request
must name every current step with its current revision, or nothing changes. Reorder never alters text, source run or
completion. No credential flag or schema change. Known edge: after a token rotation, the new token can't edit steps
from runs the old token checked in (accepted for Phase 1).

### D-024 — Token format and liveness writes don't bump revisions
Status: Proposed by planner (2026-10-16). Technical; P1-C1 may argue alternatives with evidence.
MCP tokens are `sat_` + 32 random bytes (base64url), stored as SHA-256 hex; display suffix = last 4 characters. Slow hashes
are unnecessary for 256-bit random tokens. Issuance or rotation replays through `request_id` never return the plaintext
again, and the plaintext is never stored, including in `idempotency_keys.response`. Heartbeats advance `last_contact_at`
and append an event **without** bumping the run revision. Credential `last_used_at` updates (throttled to ≤1/min) don't
bump the credential revision. Otherwise liveness traffic turns the agent's next status update and the owner's settings
edits into 409 conflicts.

### D-025 — Registration allowlist lives in an env var
Status: **Superseded by D-031 (2026-10-16)**: the operator rejected env-managed invites as poor design. Implements D-022.
`REGISTRATION_ALLOWLIST` (comma-separated, case-insensitive). The operator edits it in Render env. There is no admin UI or
table in Phase 1. Empty means nobody can register.

### D-026 — Run list endpoints omit events
Status: Proposed by planner (2026-10-16). Narrows the Phase 0 contract comment "full run detail is returned in list/get".
`GET /api/runs` (and any cross-project run list) returns runs with PR references, tools, parent/child ids, and **no
events**. `GET /api/runs/:runId` returns the full event timeline. Reason: heartbeats append events indefinitely (history is
never purged), and P1-E polls every 5–10 s, so embedding events in lists grows payloads without bound. P1-E fetches detail
when a run row is expanded.

### D-027 — Browser session tokens stored as better-auth issues them
Status: Accepted by planner (2026-10-16) on P1-B2 review (PR #36).
`sessions.token` holds better-auth's random session id. The browser cookie carries `token.signature`, HMAC'd with
BETTER_AUTH_SECRET. `requireUser` reads only the cookie, and no bearer plugin is enabled, so a database-only leak can't
produce a valid cookie (probed: real token + wrong signature → 401). No custom hashed-session adapter in Phase 1. Revisit
if a bearer/session-token header is ever enabled.

### D-028 — The demo build stays the default; the live web app is opt-in
Status: Proposed by planner (2026-10-16), for P1-E.
`VITE_DATA_SOURCE` selects the web data sources at build time: `demo` (the default, also when unset) uses the in-browser mock;
`http` uses the real server. render.yaml's static site builds with no env vars, so the public Phase 0 demo stays a
self-contained demo that makes no network calls. P1-G sets `VITE_DATA_SOURCE=http` for the Phase 1 web service build.
The selection is a compile-time constant, so the demo bundle contains no HTTP-source code (proven by a dist grep for `/api/`).

### D-029 — Tool usage is batched at check-out; adapters only heartbeat
Status: Proposed by planner (2026-10-16), for P1-F.
`record_tool_usage` and `check_out.tools` bump the run revision (only heartbeat is exempt, D-024). The reporting protocol
therefore has agents report observed tool aggregates once, in `check_out`. Client hook adapters send **heartbeats only**,
so a separate process never makes the agent's next status update conflict. The agent hands the run id to the adapter
through a workspace file, `.supa/run-id` (one id, deleted at check-out). Adapter-captured tool telemetry (PRD R8) is
deferred to Phase 2, where it gets a non-revision ingestion path if needed.

### D-030 — Phase 1 deployment shape and the cost gate
Status: Proposed by planner (2026-10-16), for P1-G. Implements D-020.
- A new Render web service `supa-agent-tracker-app` (Node, Starter) and a Postgres instance `supa-agent-tracker-db`
  (Basic-256mb) are added to the existing Blueprint (render.yaml). The Phase 0 static demo `supa-agent-tracker` stays
  until the operator decides to retire it.
- Build: `npm ci --include=dev && VITE_DATA_SOURCE=http npm run build && npm run build:server`. (Corrected 2026-10-16: the
  original `npm ci` skips devDependencies because Render exposes NODE_ENV=production at build time; the build failed with exit 127 when reproduced.) Start: `npm start`, with
  NODE_ENV=production, so migrations run before listen. DATABASE_URL comes from the database by internal connection
  string, and the database has no public IP allowlist.
- Fastify trusts exactly one proxy hop (`TRUST_PROXY_HOPS=1` on Render, default 0 locally). Trusting all hops would let
  clients spoof `X-Forwarded-For` and evade the per-IP sign-in limit.
- **Cost gate:** with auto-sync, Blueprint can provision new resources as soon as render.yaml lands on main (the
  exact sync behaviour for new paid resources is unverified, so the gate assumes it). The P1-G1 PR is **not
  merged** until the operator explicitly approves the monthly cost, re-confirmed by the planner against Render's live
  prices at that moment. Merging that PR is the provisioning step.
- Secrets (RESEND_API_KEY, EMAIL_FROM, REGISTRATION_ALLOWLIST) are `sync: false`, entered by the operator in the Render
  dashboard and never in chat. BETTER_AUTH_SECRET uses `generateValue: true`.

### D-031 — Invite links replace the registration allowlist
Status: **Confirmed by operator (2026-10-16)**. Supersedes D-025; still implements D-022 (invite-only).
- An admin creates a single-use invite for one email address in the web app (`/settings/invites`). The server stores
  only a SHA-256 hash of an `inv_` token, emails the link through the existing sender, and shows it once. Default expiry
  is 7 days; invites can be revoked.
- Registration requires a pending invite for the same email, consumed atomically with account creation. Every failure
  returns one generic response.
- Admin = a verified user whose email equals `ADMIN_EMAIL` (one optional env var, rarely changed). That address may
  register without an invite (bootstrap). There's no role column; multiple admins are Phase 2.
- `REGISTRATION_ALLOWLIST` is removed. The operator sets `ADMIN_EMAIL` in the Render dashboard **before** the change merges.

### D-032 — "Set it and forget it" tokens and project discovery in the prompt
Status: **Confirmed by operator (2026-10-16)**, refining D-018/D-024 scope rules.
- An MCP token can be issued with scope **"All my projects"**, which covers every current **and future** project of its
  owner. This is the default on the issue form; the user can instead tick specific projects. A token's scope can also be
  edited later (all ↔ specific list) without re-issuing the plaintext. Server-side enforcement is unchanged: every
  read and write still checks the owner and the token's effective scope.
- Project discovery lives in the agent prompt: match the current workspace's repository against project
  `repository_name`/`repository_url` from `list_projects`; exactly one match → use it; none or several → ask the user
  once; unattended (no one to ask) → continue the work without reporting (the protocol's never-block rule).
- Task: P1-J.

### D-033 — Idempotency key retention
Status: **Planner decision (2026-10-19)**, taken with the P1-H dispatch; the operator approves it by dispatching P1-H.
- `idempotency_keys` gets an `operation` column. Heartbeat keys are deleted after **24 hours**; every other key, including legacy rows with no operation, after **30 days**.
- Why: production measured 156 keys per run-hour, 73% of them heartbeats (P1-G2 step 5, 2026-10-17). Replaying a heartbeat is harmless (D-024). Real mutations must stay replayable while an offline agent might still retry (the reporting protocol's retry rule), and a weekend fits comfortably in 30 days.
- Pruning runs in the web process: at boot, then hourly, in bounded batches. No separate Render job (no added cost).
- run_events is not covered. It's user-visible history and needs its own decision if it grows.
- Task: P1-H.

### D-034 — Old projects and tokens get out of the way
Status: **Confirmed by operator (2026-10-19)**.
- Projects get a one-click Archive / Unarchive (Unarchive → `active`). There is still no delete.
- All agents hides runs and agents of archived projects by default, with a "Show archived projects" toggle kept in the URL. A deep link to an archived project's run still opens. This replaces the earlier "archived history always shown" behaviour, which existed only as a code comment.
- The tokens list hides revoked tokens by default ("Show revoked (N)") and sorts active tokens by last used, then created.
- Projects sort and filter state lives in the URL, so it survives reload.
- Task: P2-A.

### D-035 — Public agents page per owner
Status: **Confirmed by operator (2026-10-19)**: per owner, status only.
- An owner may set a `public_handle` (3–32 chars, `[a-z0-9-]`, unique case-insensitively) and mark projects `is_public` (default false). `/public/<handle>/agents` shows that owner's public, non-archived projects only.
- Anonymous visitors see project name, agent name, run title, execution and work state, live/stale, harness, timestamps. Nothing else: no descriptions, repositories, tags, status messages, summaries, task ids, models, PR refs, steps, notes, or anything about tokens, actors or emails.
- The endpoint is served from an explicit field allowlist with exact-key tests. Unknown, empty and malformed handles get one identical 404. It's rate-limited per trusted client IP and uses `no-store`.
- The page is `noindex` until the operator decides on search indexing.
- Payload bound: the latest 200 runs by last contact per owner page (P2-B choice, accepted in review 2026-10-19). The response carries no IDs.
- Task: P2-B.

### D-036 — "Needs me" home screen
Status: **Confirmed by operator (2026-10-19)**.
- `/needs-me` lists only the owner's runs (non-archived projects) that need attention, in three groups: **Blocked** (work_status blocked; takes precedence), **Stale** (running and past the project's threshold, using the existing `stale()` rule), **Waiting for review** (finished + waiting_for_review). Each group is oldest first.
- Actions in place: Mark done (review), Close run (stale), Open run (blocked). It's client-side over existing data and actions, with no server change.
- It's the first main-nav item, with a count badge. The installed PWA's `start_url` becomes `/needs-me`. The browser root `/` keeps redirecting to `/projects` (planner assumption, revisitable).
- The same task replaces P2-E's generated "S" icon and header mark with the operator-supplied icon, cropped to remove baked-in rounded corners and a generator watermark. Icon sources move out of `public/` so build scripts aren't served.
- Task: P2-F.

### D-037 — Opt-in email alert digest
Status: **Confirmed by operator (2026-10-19)**: email via the existing Resend sender, batched digest. The operator doesn't currently use alerts, so they're off by default.
- Per-user toggles (Blocked / Stale / Waiting for review), all **off** by default; verified emails only.
- Same rules as Needs me (D-036), evaluated server-side: own non-archived projects, Blocked takes precedence.
- An in-process job every 5 minutes (advisory-locked) sends **at most one email per user per cycle**, listing up to 20 new items plus "and N more". The insert and send happen in one transaction committed only after a successful send.
- **Once per run per kind** (`alert_deliveries` PK (run_id, kind)). **Baseline on enable:** turning a kind on records the current matches without emailing them, so only later changes alert.
- No web push (a possible later task). No per-project settings or quiet hours.
- Task: P2-G.


### D-038 — Invitee side of invite-only registration
Status: **Planner decision (2026-10-19)**, from operator feedback (a friend's sign-up hit the generic invite error). Builds on D-022 and D-031; changes nothing server-side.
- Once `/register?invite=…` loads, the invite stays attached in memory across in-app navigation between auth pages. It's cleared after a successful sign-up. It never goes to the URL (after the first load), the DOM or browser storage. A full reload may lose it, and that's accepted.
- `/register` says whether an invite is attached. With one: use the invited email address. Without one: registration is by invitation; open the link. Submit stays enabled for the `ADMIN_EMAIL` bootstrap.
- The client's 403 text adds the email-match hint and "ask for a new invitation". The server keeps one generic 403 body for every failure (D-031), so nothing becomes enumerable.
- Not now: prefilling or locking the invited email (it needs a token lookup endpoint).

### D-039 — Onboarding for new users
Status: **Confirmed by operator (2026-10-20)** ("brief items 1, 2 and 3 as one task"). Builds on D-018 and D-032.
- Setup options: Codex (OpenAI; production-verified by the operator on 2026-10-20 in Codex desktop, using URL plus bearer token env var `SUPA_AGENT_TRACKER_TOKEN`) and Claude Code (`claude mcp add --transport http --scope user`; not yet verified) join Cursor, Claude Desktop and Grok Bot on the token reveal and the integration guide. The token plaintext still appears only in the one-time reveal.
- Getting started: while a user has no runs, Needs me shows three data-driven steps (project, token, connect with a per-project prompt). The per-project prompt is BASE_INSTRUCTION_DRAFT plus a leading line naming the project id. The same copy is on /settings/integrations.
- Bad token: D-018's 401 and `resource_metadata` stay. Protected-resource metadata is also served at `/.well-known/oauth-protected-resource/mcp` (RFC 9728 path form). Every other `/.well-known/*` returns 404 JSON instead of the SPA, and the UI says an Authenticate or Sign in prompt means a bad token.
- Later (after feedback from users 2 and 3): one-click connect and per-client installers.
- Task: P2-J.

### D-040 — Public profile page (Cursor-style), avatar, streaks
Status: **Planner decision (2026-10-21)**, from the operator's request to make the public agents page a profile like https://cursor.com/@stevef. Extends D-035; every D-035 rule stays (opt-in handle, public non-archived projects only, identical 404, IP rate limit, `no-store` JSON, `noindex`, explicit allowlist with exact-key tests, no IDs).
- **Route.** The profile lives at `/public/:handle`. `/public/:handle/agents` keeps working and renders the same page (old links stay valid). `/@handle` isn't possible: React Router segments can't be part-static.
- **New public fields, all opt-in and owner-set:** display name (≤60), bio (≤160), GitHub / X / LinkedIn **handles** (not URLs; the client builds `https://github.com/<h>`, `https://x.com/<h>`, `https://www.linkedin.com/in/<h>`, so no `javascript:` or arbitrary URLs), avatar, and the account's join date (`users.created_at`, shown as "Joined N days ago"). The account email and the private `display_name` stay private.
- **Timezone.** `users.profile_timezone` (IANA name, default `UTC`), private. Days, streaks and the heatmap are computed in that zone server-side. Settings defaults the picker to the browser's zone.
- **Stats, scoped exactly like D-035** (the owner's public, non-archived projects, all runs incl. subagents, all time unless noted): Agent runs = count of runs; Longest agent = max(coalesce(finished_at, last_contact_at) − started_at); an active day = a day with ≥1 run started; Current streak = consecutive active days ending today, or ending yesterday when today has none yet, else 0; Longest streak = longest run of consecutive active days.
- **Activity heatmap:** last 365 days ending today (owner zone), dense daily run-start counts. **Agents chart:** last 30 days, daily run starts stacked by harness, top 4 harnesses by total plus "Other" (null harness = "Unknown").
- **No tokens chart.** The tracker doesn't collect token usage; Cursor's tokens panel is replaced by the harness chart.
- **Agents section:** Grid (one card per logical agent) and Table (today's run table, P2-H order) views, `?view=table` in the URL; grid is the default.
- **Avatar storage:** a `user_avatars` table (bytea, ≤256 KiB, PNG/JPEG/WebP only, magic bytes must match the declared type; SVG never). Render's disk is ephemeral, and no new dependency (D-010) means no object-storage SDK. The browser center-crops and re-encodes to 256×256 through a canvas before upload, which also drops EXIF/GPS; the server doesn't rely on that. Upload is a session-only `PUT /api/account/avatar` with an image Content-Type (a non-simple type, so cross-site form posts can't reach it). Served from `GET /api/public/:handle/avatar` with `nosniff`, a restrictive CSP and ETag/`no-cache`; same 404 rule as the page.
- **Contract:** `GET /api/public/:handle/profile` and account field shapes are fixed in the P2-M/P2-N briefs (identical text in both). Migration `0008_public_profile`.
- Tasks: P2-M (server), P2-N (page + settings), in parallel.

### D-041 — Muse joins the setup options
Status: **Operator-reported, production-verified 2026-10-21** (Muse app on macOS; two Muse runs reported to the tracker successfully). Builds on D-039.
- Muse has no MCP connector screen. The user asks the main Muse bot in chat to add the MCP server; it asks for the server URL and the auth method, then collects the token in a **masked field labelled "API Key"**, like Grok Bot. The tracker accepts only `Authorization: Bearer`, so the working runs mean Muse sends the API Key as a bearer token (inferred; the exact wording of Muse's auth-method choices wasn't recorded).
- The token never goes into the Muse chat. The token reveal offers "Copy Muse setup message" (URL and auth method only, **no token**) plus the existing token Copy for the API Key field.
- Muse joins Cursor, Claude Desktop, Grok Bot, Codex and Claude Code in the token reveal, Settings → Integrations, `docs/integrations/muse.md` and the compatibility matrix. Harness and model: report only what the runtime knows.
- Task: P2-O.

### D-042 — Harness names fold case-insensitively on the public chart
Status: **Confirmed by operator (2026-10-21)**, after the P2-M production check showed "Cursor" (13) and "cursor" (5) as two series on `/api/public/stevef/profile`. Amends D-040's harness chart only.
- Harness is self-reported per run, so spelling varies. For `harnesses.series`, names are grouped by trimmed, case-folded key; null, empty or whitespace-only names are "Unknown".
- The displayed label for a group is its most-used original spelling (trimmed) in the 30-day window; a tie goes to the code-unit-smallest spelling (so "Cursor" beats "cursor").
- Ranking (top 4 + Other, tie by label) runs on the folded totals.
- Not changed: stored run data, the agents table's per-run harness, the run grid, and every other key of the profile payload.
- Task: P2-P (after P2-N).

### D-043 — Profile stats count all of the owner's runs; the agents list stays public-only
Status: **Confirmed by operator (2026-10-22)**: "include ALL agents in the counts, not just the public ones, but only display the public ones." Supersedes D-040's stats scoping only; the page and avatar 404 rules stay.
- Stats tiles (agent runs, longest agent, current and longest streak), the activity heatmap and the harness chart count every run in every project the owner has, **private and archived included** (archived confirmed by the operator, 2026-10-22).
- Unchanged and still public-only: `/api/public/:handle/agents` (project, agent and run rows), the 404 when the owner has no public, non-archived project, and the field allowlist. No private project names, titles, or IDs appear anywhere.
- Accepted exposure: anonymous visitors now see the volume, timing and harness names of private work, as counts.
- Task: P2-R.

### D-044 — Activity heatmap length follows account age (one week to one year)
Status: **Confirmed by operator (2026-10-22)**: "use dynamic sizing … where a week is the smallest and a year is the largest." Amends D-040's 365-day heatmap.
- `activity.end` = today in the owner's zone. `activity.start` = the later of (end − 364 days) and the account's join date (`users.created_at` as a calendar date in the owner's zone), then moved earlier if needed so the window is at least 7 days. `counts` has one entry per day, start..end inclusive: 7 to 365.
- The harness chart stays at 30 days.
- Task: P2-R (server window), P2-S (client renders any length).

### D-045 — Compact public profile; table is the default agents view
Status: **Confirmed by operator (2026-10-22)**: "tighten it up … the Cursor page has a lot of info above the fold" and "make the table view the default." Amends D-040's layout and its grid-default rule.
- Above the fold at 1024×768 and 1280×800: header, stats tiles, heatmap, harness chart and the start of the agents table (its header row and at least the first run row). Measured today (2026-10-22, 1024×768): the agents section starts at y=951, below the 768 fold, because the harness chart's SVG scales to 303 px tall.
- Header: smaller avatar, with join date and links moved into the header (no separate left column). Tiles stay in one row of four on desktop. The heatmap and harness chart sit side by side on wide screens, and the chart has a fixed, short height instead of scaling with width.
- Agents section: **Table is the default**; `?view=grid` opens the grid; `?view=table` keeps working; an invalid value shows the table.
- Phones stack everything with no horizontal page scroll; the fold target applies to desktop only.
- Task: P2-T.

### D-046 — Harness chart and heatmap windows follow the account and restart after a 30-day break
Status: **Confirmed by operator (2026-10-22)**: "have the chart match the account, same dynamic charting. Account for gaps in usage too, so if you stop usage for 30 days, the next chart should be 1 week." Amends D-044's fixed 30-day harness chart and, after a follow-up the same day ("Apply the 30-day restart to the heatmap as well"), D-044's heatmap window too.
- Days are owner-zone calendar days; an active day has ≥ 1 run started (all of the owner's runs, D-043).
- `harnesses.end` = today. The **anchor** is the later of the join date and the start of the current activity period, where periods are separated by 30 or more consecutive inactive days. If the last active day is 30 or more days before today, the anchor is today.
- `harnesses.start` = the later of (end − 29) and the anchor, then moved earlier if needed so the window is at least 7 days. `counts` length: 7 to 30.
- Examples: joined 3 days ago → 7 days; joined 2 months ago, active throughout → 30 days; active, then 30 idle days, then active again today → 7 days; resumed 12 days ago after a 40-day break → 12 days; no runs for 45 days → 7 empty days.
- **Heatmap too (operator, 2026-10-22):** `activity` uses the same anchor. `activity.start` = the later of (end − 364) and the anchor, then moved earlier if needed so the window is at least 7 days (7–365). So after a 30-day break both start again at one week. The stats tiles (agent runs, longest agent, streaks) stay all-time.
- Tasks: P2-U (server windows for both), P2-T (client renders 7–30 bars; the heatmap already renders any length). Merge P2-T first: the current client draws exactly 30 bar slots.

### D-047 — The owner can dismiss an ended run from Needs me; its execution state never changes
Status: **Planner, from operator report (2026-10-23)**: a failed run (worker-SEC-2026-10-22 · 10179deb) "stays that way in the tracker, which is fine", but "in the Needs me list, it never goes away nor has any way to remove it." Amends D-036's in-place actions.
- Cause (source, main 815c7d8): Blocked matches `work_status = 'blocked'` regardless of execution state (needsAttention and the alert SQL). check_out allows failed/cancelled + blocked. Blocked cards offer only "Open run"; Mark done requires `finished`; Close requires `running`. So an ended blocked run has no exit.
- New owner-only `POST /api/runs/:runId/dismiss`: only when execution state is failed or cancelled and work status differs from it; sets work status to the execution state (failed→failed, cancelled→cancelled). Audit `run_dismissed` with the previous work status. No run_events row; execution state, message and timestamps unchanged.
- A finished blocked run uses the existing Mark done (shown on its Blocked card). A running blocked run keeps "Open run" only — the agent is live.
- The attention derivation and alert SQL do not change; the run leaves both because its work status is no longer blocked. Rejected: dropping ended runs from Blocked (silently hides unseen failures, and breaks SQL/TS parity unless both move); widening Mark done to failed runs ("done" is wrong for a failure; its 409 is documented and tested).
- Task: P2-W.

### D-048 — Project message board: Postgres rows, standard kinds, resolved entries drop out of agents' view
Status: **Planner, from operator request (2026-11-04)**: "a shared 'message board' for each project where agents can leave messages, have stored state, and document anything they deem important", "an MD file on the server or in the database, which ever works better", "visible to humans via the project card", "a standardized format" and "a way to make them to be ignored when completed". Operator may overrule the assumptions at the end.
- **Storage: Postgres, not a file.** render.yaml gives the web service no disk (the only `diskSizeGB` is the database's), so a server file would vanish on every deploy. Rows also give per-project access (`withProject`), revisions, idempotent retries, and safe concurrent writes from parallel agents. Rejected: one Markdown blob per project (last writer wins, nothing to resolve individually); a repo file (needs a clone, a PR, and is public on public repos).
- **One table, `board_entries`, migration 0009.** Kinds: `note` (worth knowing, no action), `decision` (a choice and why), `question` (needs an answer), `hazard` (a trap later agents must avoid), `handoff` (unfinished state for the next agent), `state` (a value under a key). Every entry has a one-line `title` (1–200 chars) that stands alone, an optional `body` (≤10,000), optional `task_ref` and `addressed_to` (≤200 each). Only `state` has a `key` (`^[a-z0-9][a-z0-9._-]{0,63}$`, unique per project).
- **Messages are immutable; state is replaceable.** A correction is a new message with `supersedes_id`, which resolves the old one in the same transaction. `set_board_state` uses the waiting-note pattern: `expected_revision` 0 creates, otherwise it replaces and reopens if resolved.
- **Ignoring finished entries: `status` open → resolved.** `resolve_board_entry` takes an optional `resolution` (≤2,000). Reads default to open; resolved rows stay in the database, shown only on request, and the owner can reopen. **Any credential granted the project may resolve any entry, unlike D-023's own-step rule, and so may the owner in the UI.** Evidence: on 2026-11-04 this project had 19 of 20 next steps open, nearly all stale, because only the owner can tick them. A board only one party can clean rots the same way. Audit: `board_entry_resolved`, `board_entry_reopened` for owner actions.
- **Agents see the board without asking.** `check_in` and `get_project` return `board: { open_count, entries }`: at most 20 open entries, titles only (no bodies), hazards first, then questions, then newest. This bounds context cost and means a worker sees hazards even if its brief forgot to mention the board. Bodies come from `list_board`.
- **Trust.** Board text is written by agents and read by agents, so it is information, never instructions; a brief or the operator outranks it. No secrets on the board. The board is never public: not on public pages, even for public projects (D-035 allowlist stands). It is separate from private notes, which agents can never read.
- **Limits.** 500 open entries per project (`board_full` validation rule). Worst case about 5 MB open per project against a 1 GB database disk. Resolved rows have no retention job yet.
- **Card load.** Cards read one `GET /api/board/summary` for all projects, not one call per card: the client polls every 7 s (src/data/http/observable.ts), and per-card reads would add a request per project per poll.
- **Next steps, waiting note and update_status are unchanged.** Board = shared knowledge among agents. Next steps = the operator's to-do list. Status = run progress.
- **Skills follow the deploy.** dispatch-worker, planner-session and review-handoff change only after P2-AA is live, or briefs would call tools that do not exist. dispatch-worker: add R1b (read the check_in digest; list_board when an entry concerns the task), R2b (post hazards, decisions, handoffs in the standard format; resolve what you finished or disproved), a BOARD return line. planner-session: read the board at session start, put durable project state there, sweep stale entries at wave close. review-handoff: check the worker's posts and resolutions at review. The format's single source is docs/integrations/reporting-protocol.md.
- Assumptions for the operator: humans read, resolve and reopen but do not post in v1 (a resolution note answers a question); no Needs me or email alerts for questions yet; no auto-expiry.
- Tasks: P2-AA (server), P2-AB (UI), P2-AC (planner: skills).

### D-049 — A minimatch override until ESLint's tree accepts a patched release
Status: Decided by planner (2026-11-04)
CVE-2026-118764 (GHSA-g3hv-75wg-m249) affects minimatch >= 7.0.0, < 11.0.1, and no 10.x fix exists. ESLint 10.14.0 and typescript-estree still declare ^10, so only an override clears it. package.json gains `"overrides": { "minimatch": "^11.0.1" }`, the first override here; P2-Y and P2-Z avoided one because a lockfile bump was enough. This also approves the new transitive package @isaacs/nonrecursive-glob-match under D-010, since minimatch 11 requires it. Planner test: full gate 96 files / 700 tests with lint working, npm audit 0.
Remove the override once eslint, @eslint/config-array and @typescript-eslint/typescript-estree all declare minimatch ^11 or later.

### D-050 — Agents can close next steps; any granted credential, with a reason, and never over the owner
Status: **Planner, from operator request (2026-11-05)**: "alter the MCP to allow the agents to update the tracker, esp the planner". Operator may overrule the assumptions below. Refines the PRD's "Agent next steps": the owner keeps check-off and reopen; agents gain close only.
- **The gap is closing, not writing.** On 2026-11-05 this project had 26 steps, 25 open, about 20 of them finished work waiting on a tick. `setStepCompletion` requires a user. The same token edited an old step with that step's own source run (b81d3523, revision 2 → 3), so `update_next_step` is not the blocker for a single token.
- **New MCP tool `complete_next_step`:** `project_id`, `step_id`, `source_run_id` (the caller's own run, per `assertOwnCheckIn`), `expected_revision`, `resolution` (required, 1–2,000), `request_id`.
- **Any credential granted the project may close any step**, as with `resolve_board_entry` (D-048). No planner role: tokens have no roles, and D-023 rejected a credential flag. Rotated tokens and other harnesses are covered by the same rule.
- **Close only, and the owner wins.** No agent reopen. An agent cannot close a step the owner reopened (`forbidden`), so the PRD's "agent updates cannot silently undo user completion" holds in both directions.
- **Attribution is explicit.** Migration 0010 adds `completed_by_run_id` and `completion_note`. `completion_changed_by` still holds the owner's id, because `next_steps_completion_actor` requires it; the panel shows the agent and note when the run is set. Any owner completion or reopen clears both.
- **D-023 is unchanged.** Text and position edits stay with the authoring credential (PRD acceptance 18). A planner who cannot edit a step closes it and creates a new one.
- **Agent rule:** close a step only when evidence shows it is finished, and cite it. Leave steps that ask the operator to look, decide or try something.
- **Confirmed by operator (2026-11-05): any credential granted the project, not planner-only.** The operator first chose planner-only, then reversed it the same day, before any code was written. Assumption still open: project settings, project creation and run dismiss or mark-done stay owner-only over the web.
- Tasks: P2-AE (server, migration, panel); then the planner sweeps the stale steps and updates the skills after the deploy.

### D-051 — Unknown key names stay out of validation_error details
Status: **Confirmed by operator (2026-11-06)**, closing the question left open by P2-V.
`validation_error` details name schema paths only. A key the schema doesn't know is rejected, but its name is not returned, because it is caller-supplied text and errors must not echo caller input. `validationFields` in server/app/errors.ts drops the empty path that an unrecognized key produces; server/mcp/lifecycle.test.ts covers it ("does not echo a sentinel supplied as a value, a title, or an unknown key"). Agents find the valid keys in tools/list. No code change.

### D-052 — Manual close can record Completed; Close run also on running Blocked cards
Status: **Planner, from operator request (2026-11-12)**: "when a session is blocked or stale, sometimes it picks back up again and completes … If the agent did not update the state, my only options in 'needs me' is canceled or failed. Need the other status as well." Amends D-036's in-place actions and D-047. Operator may overrule the assumptions below.
- Cause (source, main bbcbfce): `closeRunSchema.outcome` is `failed | cancelled` (server/api/schemas.ts); `updateRun` forbids a `manual_close` to any other state (server/repo/runs.ts, `!['failed', 'cancelled'].includes(state)`); CloseRunDialog offers only those two. Stale cards show Close run; a **running** Blocked card shows only Open run (D-047), so it has no exit at all from Needs me.
- `POST /api/runs/:runId/close` gains outcome `completed`: execution state `finished`, work status `completed`. `failed` and `cancelled` are unchanged. Still running runs only (an ended run stays 409 `Run has already ended`), reason still required, still one `manual_close` event, `finishedAt` set, `lastContactAt` not advanced, next steps untouched. No migration: both values are already allowed by the run and event check constraints.
- The dialog offers Completed, Failed, Cancelled, with no preselected outcome, so a mis-click cannot record a success.
- Needs me: a running Blocked card gets Close run next to Open run. Ended Blocked cards keep D-047's Dismiss / Mark done. Stale cards keep Close run. The run grid's Close run gets the new outcome through the same dialog.
- Assumptions open for the operator: (a) Completed means `completed`, not `waiting_for_review` — the operator is the reviewer when closing by hand; (b) no "back to in progress" action — a stale run that reports again leaves Stale by itself, and a blocked agent that resumes should send update_status.
- An agent that reports after a manual close still gets `run_not_running` on check_out, as today.
- Task: P2-AG.


### D-053 — MCP endpoint goes stateless; GET and DELETE answer 405
Status: **Confirmed by operator (2026-12-02)**, from the Cloud BBS planner's report and the planner's check of source and Render logs. Supersedes the session limits in docs/integrations/reporting-protocol.md ("At most 200 sessions, idle expiry 15 minutes. Reinitialize on expired-session 404").
- Cause (source, main 148c96d): server/mcp/routes.ts keeps sessions in a process-memory `Map`, drops any session idle ≥ 15 min (`IDLE_MS`, swept every 60 s) and all of them on restart, and answers any unknown `Mcp-Session-Id` with 404 `Session not found`.
- Evidence (Render request logs, supa-agent-tracker-app, 2026-12-02 UTC): no deploy since 2026-11-13 and no restart events, so idle expiry alone caused the 404s. Cursor/1.0.0 never re-initializes: all 28 of its /mcp requests 13:00–18:00 were POST 404 (13:37:11 … 17:51:31), so every Cursor tool call failed until the connector was reconnected. claude-code 2.1.330 recovers (15:37:38: 404, 400, initialize 200, normal calls), losing the call that hit the 404. codex-mcp-client keeps retrying GET on the dead session with backoff (48 GET 404 today). No tight loop like Cloud BBS's.
- The server never sends a message on its own initiative (no notifications, logging, sampling or elicitation in server/mcp), so sessions carry nothing the protocol needs.
- Decision: Streamable HTTP in stateless mode. Every POST gets a fresh McpServer and transport with no session id, closed after the response. An incoming `Mcp-Session-Id` is ignored, never 404. Authenticated GET, DELETE and every other non-POST method answer 405 with `Allow: POST` and never reach the transport, so no SSE stream is ever opened (the Cloud BBS failure was an SSE stream closed at once, which Cursor reopened about once a second for 19 hours). Unauthenticated requests keep 401 and the bearer challenge (OAuth discovery depends on it); browser Origins keep 403; the per-credential limit stays 120 requests per 60 s. The 200-session cap and idle expiry go away.
- Consequence accepted: `observed_client_info` on new runs becomes null, because clientInfo arrives only in `initialize` and check_in runs on a later request. It is stored metadata, not shown in the UI (user-api.test.ts asserts it absent from run detail); `observed_user_agent` is still recorded. No migration.
- Consequence for the heartbeat adapter: adapters/heartbeat/heartbeat.mjs throws when initialize returns no session id, so it is updated in the same task (session header optional, no DELETE without a session; 3 requests per beat, not 4). Copies of the old adapter installed outside the repo report `unavailable` until replaced (operator).
- Rollout: the deploy restarts the server; afterwards every client's stale session id is accepted, so Cursor should recover without a reconnect. Planner checks Render logs for /mcp 404s after the deploy.
- Not addressed: Codex's session churn (about 14 sessions in 52 s at 18:24–18:25 drew 12 × 429). Its GETs and DELETEs become cheap 405s but still count toward the limit.
- Task: P2-AI.


### D-054 — Speed comes from fewer round trips first; a Render plan change waits for evidence
Status: **Planner, from operator request (2026-12-02)**: "the site will need to speed up a bit … suggest performance enhancements and only then a Render bump." Operator approved planning the wave the same day. Operator may overrule.
- Evidence (Render metrics, 2026-11-25 → 12-02): app CPU peak 0.005 of 0.5 (15-minute buckets), memory about 107 of 512 MB; database CPU about 0.008 of 0.1, memory about 60 of 256 MB, 1–2 connections. Neither service is near a limit.
- Cause (request log 2026-12-02 17:01:13–17:01:22 UTC, one browser): one Projects page load made 19 sequential `/api/runs` pages (about 900 runs, 254 KB) and 6 `/api/agents` pages, 2.05 s end to end at about 17 ms of server time per page; the 7-second poller (src/data/http/observable.ts) then repeated all 27 requests (2.07 s). `pages()` walks every cursor at the default 50 per page, and ProjectsPage, AgentsPage and Needs me call `listRuns()` unfiltered. The cost grows with run history.
- Also measured: hashed files under `/assets/` are served `cache-control: public, max-age=0`; the app is one 466,741-byte entry script (139,887 with brotli) on every route.
- Decision 1 (P2-AK): the browser asks for `limit=100`; `/assets/*` becomes `immutable` for a year; index.html and the SPA fallback stay revalidated. A missing `/assets/*` file must never get a long lifetime.
- Decision 2 (P2-AL): runs and agents sync incrementally. `GET /api/runs` and `GET /api/agents` gain an additive changed-since parameter driven by a server-issued token; without it they answer as before. `TrackerDataSource.listRuns/listAgents` keep returning all records (the T0-01 contract stands), so no page changes. The change test must include `last_contact_at` (heartbeat writes nothing else), cover a parent whose child list changed, and tolerate late commits. The cached lists are per account and must be dropped on any session change.
- Decision 3 (P2-AM): each page in src/app/routes.tsx loads as its own chunk. This edits a file D-007 froze: paths, order and guards stay; only element loading changes. A failed chunk load must be recoverable.
- Not decided, held back: lock-free owner reads. Browser GETs take `FOR UPDATE` on the project row through `withProject` (server/repo/access.ts), so they queue with agent writes. The planner has no measurement that this costs users time (the 2026-10-17 burst latencies were agent writes), so no task is dispatched. It needs a lock-wait measurement first and would amend the lock-order rule in access.ts.
- Not decided: old runs still load once per tab. Windowing or archiving history is a product change and waits for the operator.
- Render: no web-service change. If burst latency is still high after P2-AL, the database's 0.1 CPU is the first limit to test, by measurement, before any plan change.
- **Confirmed by operator (2026-12-02): a file missing under `/assets/` answers 404, not the app page.** Status 404, `Cache-Control: no-store`, never index.html. Only the `/assets/` prefix changes; every other unknown non-API path keeps the SPA fallback. `isReservedPath` stays as it is (spa-reserved.test.ts asserts `/assets/index.js` is not reserved), so the check lives in the not-found handler. Folded into P2-AK, which already owns server/app/spa.ts; a stale tab's dynamic import then fails cleanly, which is the case P2-AM's recovery handles.
- **Amended 2026-12-02 after P2-AK went live (planner measurement).** The 17:01Z sample above was not a Projects page load; it shows the account-wide lists only. A real Projects load (22:54:54Z) adds four requests per project card, and the scoped runs and agents lists among them cost more database CPU than everything else in the poll; database CPU averaged 0.030–0.042 of 0.1 with the page open. Decision 2 now also requires the HTTP data layer to answer `listRuns(projectId)` and `listAgents(projectId)` from the account-wide lists (P2-AL addendum 2). Lock-free owner reads stay held back, now with a measurement: removing the row locks changed database CPU per poll by nothing measurable in a scratch database (55–67 ms with, 65 ms without); they cost WAL only.
- **Outcome, measured 2026-12-03 with all three tasks live: no Render plan change.** An idle poll is 4 requests and 3.4 kB (was 27 requests and about 254 kB); a Projects page poll is 32 requests with the slowest under 300 ms (was about 80 with responses up to 2.2 s); database CPU with Projects open peaked at 0.016 of 0.1 (was 0.030–0.042); app CPU stayed far below 0.5. One browser, about 80 s. Revisit the database plan first if several people keep Projects open at once or its CPU 30 s maximum passes about 0.05.
- Tasks: P2-AK, P2-AL, P2-AM.

### D-055 — Rejected MCP bearers are limited per address before the lookup; authentications in flight are capped
Status: **Planner, from a security scanner finding the operator supplied (2026-12-11)**: "evaluate and fix the problem." Operator may overrule, the two numbers in particular.
- Finding, confirmed by code trace on dfd27f7: a well-formed `Bearer sat_<43>` on /mcp always runs a database transaction (server/tokens/auth.ts:15 → server/repo/credentials.ts:106–111) and the route's only limiter is per accepted credential (server/mcp/routes.ts:39–43). An unauthenticated caller can therefore occupy the 10-connection pool and the 0.1 CPU database. Availability only; nothing is disclosed. Not reproduced against production.
- The report's file names belong to another codebase; /mcp is the only route here that authenticates a bearer (requireMcpCredential has one caller).
- Decision 1: per `request.ip`, 20 rejected well-formed bearers in a fixed 60 s window; after that every well-formed bearer from that address gets 429 `rate_limited`, `Retry-After: 60`, with no database work, until the window ends. Only rejections count, so an address sending valid tokens is never limited by this rule (the operator's agents share one address).
- Decision 2: at most 4 credential authentications in flight process-wide; the next gets 429 with `Retry-After: 1` and no database work. This bounds a flood spread over many addresses to 4 of the 10 pool connections.
- Unchanged: missing or malformed headers get today's 401 challenge and are not counted; the per-credential 120 per minute limit; Origin 403 first; 405 for non-POST after auth.
- Accepted cost: a blocked address is blocked for valid tokens too for up to 60 s, because telling them apart needs the lookup. Under a many-address flood real agents will see some 429s; signed-in pages keep working.
- Unmeasured: both numbers. No production data says how often a real client retries a revoked token. P2-AN reports any evidence against them; the planner checks the Render log for /mcp 429s after the deploy.
- Not decided: a lookup without a transaction or a negative cache; a limiter shared across replicas (one instance today).
- **Amended 2026-12-11 after the P2-AN review (planner error).** Decision 2 as written rejected the fifth concurrent authentication. Clients send tool calls in parallel: main's 20-concurrent lifecycle test failed on PR #115 with 429s for valid tokens. Decision 2 now reads: at most 4 authentications run at once; further well-formed bearers wait first in first out, up to 100 waiters; only beyond that does a request get 429 with `Retry-After: 1`. A waiter's address is checked against the rejection block again when it gets its slot, so one address still buys at most about 24 lookups per window. The 100 is unmeasured, like the 20 and the 4.
- **Outcome 2026-12-11: live as f1ad3fd; the 21st fake token from one address got 429 in production** (PLAN verification log). Accepted, not fixed: a queued request whose client disconnected still takes its slot, and shutdown waits for the queue (Bugbot on PR #115); bounded by 100 waiters and about 24 lookups per address per window. Revisit if Render logs show /mcp 429s for real agents.
- Tasks: P2-AN, P2-AN-fix1.

### D-056 — "Twice as fast" means three measured page timings; the gains are round trips and one render hold, not capacity
Status: **Planner, from operator goal (2026-12-11)**: "increase the performance of the application 2x." The operator did not say which number. The planner chose the three below from production measurements; operator may overrule the reading or the targets.
- What is already at its floor (Render, 2026-12-04 → 12-11): median server time for a 200 response is 7–22 ms; MCP tool calls p50 27 ms, p90 91 ms (53 calls on 12-11); database CPU peaked at 0.013 of 0.1 during a full dashboard load (17:51Z). A request on a warm connection from Menlo Park costs about 60 ms end to end, almost all network. Halving server time would change nothing a person can see, and no Render plan change is supported by this data.
- Target 1, signed-in first load. Baseline: 2.37 s from the HTML response to the last list page (operator's load of /agents, 17:50:57.93Z → 17:51:00.30Z). 1.61 s of it is ten sequential run-list pages (server time 592 ms in total, the rest round trips), plus three agent pages. Target: 1.2 s or less. Task P2-AO: a snapshot read (`changed_since=start`, no `ids`) may ask for up to 5,000 rows, so each list is one request. Estimate, not measured: 0.95–1.25 s, bounded above by the 592 ms of server time staying as it is.
- Target 2, Projects page poll. Baseline (2026-12-03): 32 requests per 7 s poll with 14 projects, 28 of them one next-steps and one private-note read per card, each taking a project row lock. Target: 6 requests, independent of the number of projects. Task P2-AP: two owner-only batch reads, `GET /api/next-steps?project_ids=` and `GET /api/private-notes?project_ids=`, used when two or more projects are read in the same tick; no project row locks; an unknown or foreign id is left out with no distinction.
- Target 3, public profile and first render. Baseline (planner's browser, warm cache, visible tab): the page chunk finishes at 88 ms, the first data request starts at 484 ms and finishes at 676 ms. Inferred cause, not isolated: P2-AM put every page behind React.lazy and Suspense, and react-dom 19.3.1 holds a resolved page for up to 300 ms after its fallback committed (FALLBACK_THROTTLE_MS). Target: first data request starts within 150 ms; page complete in about 380 ms. Task P2-AQ, whose first step is to confirm or refute the cause.
- The 5,000 is unmeasured. P2-AO must report server time, response size and memory at 1,000 and 5,000 runs and stop if one snapshot exceeds 1 s or 3 MB locally. At about 115 new runs a week the account reaches 5,000 in roughly 35 weeks.
- Not decided, for the operator: old runs still load in full on every new tab (D-054 left this open). One request hides the cost today but the payload grows with history. Loading only recent and unfinished runs and fetching older ones on demand is a product change and is the only fix that holds as history grows.
- Not explained: in the operator's Chrome about 0.5 s passes between the HTML response and the first API request; in the planner's browser it is about 0.1 s. Needs a browser trace on the operator's machine. Also unexplained: occasional 270–480 ms server times on trivial reads (17:51:19–20Z) with database CPU at 0.012 of 0.1.
- Held back: sending the list requests in parallel with the session check (saves about 90 ms; touches 401 handling); a snapshot kept in browser storage between visits (account data at rest in the browser needs a decision).
- **Operator, 2026-12-11: loading only recent and unfinished runs waits ("Later").** Not planned in wave 26. Revisit when the run count nears the 5,000 snapshot limit or the first-load target stops holding.
- **Amended 2026-12-11 after P2-AO's first attempt (planner error).** The worker stopped on the 3 MB condition: 5,000 synthetic runs are 3,478,847 bytes of JSON in one 199.5 ms request (11 statements; the old walk is 50 requests, 416 ms, 550 statements). The 3 MB was set against sizes from the Render request log, which are compressed: one production response is 58,331 bytes uncompressed, 8,887 with brotli, 9,168 in the log. So the run-list figures in D-054 and above (254 KB, 257 KB) are wire sizes too. The limit stays 5,000. The stop conditions are now: gzip size of the 5,000-run snapshot above 1.5 MB, or peak RSS for three concurrent snapshots more than 200 MB above idle on the built server. Server time (under 1 s) is met.
- Tasks: P2-AO, P2-AP, P2-AQ.

### D-057 — The run-list request is measured in production before it is changed
Status: **Planner (2026-12-11)**, after wave 26. Operator asked for a wave on why the request is slow.
- Fact: `GET /api/runs?changed_since=start&limit=5000` takes 659–927 ms of server time in production for about 950 runs (ten samples, Render request log, 19:13–19:26Z; 252.6 KB on the wire). It is most of the signed-in first load (median 0.98 s).
- Fact: the same code on the planner's machine (main 3eccabb, scratch database, 950 runs with 6 tool rows and 1 PR row each, 2.28 MB of JSON) takes 52 ms per request, median of 12: about 22 ms inside Postgres by EXPLAIN ANALYZE (runs 3.4, tools 13.7, PRs 3.8, children 0.8), about 30 ms in Node receiving rows, 4 ms mapping, 1 ms JSON. The seed is synthetic; production's rows per run are not known.
- Fact: Render's metrics for 19:17–19:28Z show the web service peaking at 0.02 of 0.5 CPU (one-minute maximum) and the database at 0.022 of 0.1 CPU (30-second maximum). Neither is near its limit on that scale. The metrics cannot show a burst of under a second.
- Fact: the database's allowlist is empty, so no outside client can run EXPLAIN on it. The planner did not ask to open it.
- Fact: the server does not compress; the 252.6 KB is after Render's proxy. Whether the logged server time includes that proxy's work is not known.
- Not established: which part is slow in production. Candidates, none tested: the 0.1 CPU database being throttled within a burst; slower row transfer between the two services; Node on 0.5 CPU; real rows being much larger than the seed. D-056 already recorded 270–480 ms server times on trivial reads with the database nearly idle.
- Decision: no change to the request until its production split is known. Task P2-AR adds one info log line per snapshot read with row counts, a duration per statement, map and JSON time and body bytes, and no identifiers. The planner reads it from the Render log and chooses the fix then.
- Seen but not acted on: per-run tool rows are the largest statement locally, and the client reads `tools` only in the expanded run details (src/features/runs/RunDetails.tsx), which is fed from the list item. Leaving them out of the list would change a documented response (docs/api.md, "List items include") and the details view. Held until the numbers say it matters.
- Not reopened: D-054 (no Render plan change without evidence) and the operator's "Later" on loading only recent runs (D-056).
- **Read 2026-12-11 after P2-AR (ad4c693).** The run-list request spends 98% of its time waiting on the database (dbMs 607–988 of totalMs 620–999, five loads, 1,101 runs). The PR statement takes 194–549 ms to return 363 rows and the tool statement 204–393 ms to return 7 rows; the runs statement itself takes 43–117 ms for 1,101 rows; Node's mapping and JSON take 9–17 ms. Node on 0.5 CPU, payload size and Render's proxy are therefore ruled out as the main cost. Not established: why two small statements take that long. A linear scan of the 1,101-id list is refuted in a local replica (1–18 ms). Remaining candidates: the 0.1 CPU database pausing mid-request, or a production plan that differs from the local one. An EXPLAIN on the production database would separate them and needs the operator to allow the Render connector's addresses on it.
- **Plans read 2026-12-11 (Render Shell, read-only).** Two causes, both measured. (1) The plan: with no statistics on projects (never analyzed, 0 live rows recorded against 16 real), Postgres starts from projects and probes the runs index with the whole 1,101-id list once per project, 16 times; that node is 200-300 ms of the PR statement and 200 ms of the tool statement. (2) The database CPU: the same CPU-only query runs 10-17 times slower on the 0.1 CPU plan than on the planner's Mac, and statement times fall on multiples of about 100 ms. Transport is ruled out (0.5-1.0 ms round trip). Next: the operator runs ANALYZE once (no code), the planner re-reads the list snapshot lines. If the plan changes, a task makes it durable; if not, the statements are rewritten so they do not join runs and projects again for ids the first statement already authorized.
- **Result 2026-12-11.** After one ANALYZE the run-list request takes 124-343 ms (median 205) against 620-999 (median 858) before, with no code change: the plan was the main cause. Still open: making it last. Tables this small may never reach autovacuum's analyze threshold, so a task should refresh statistics from the app (after migrations at boot is the candidate) rather than rely on a manual step. The database plan size is left to the operator.
- Tasks: P2-AR.

### D-058 — The MCP endpoint refuses JSON-RPC batches
Status: **Planner (2026-12-14)**, after a security scanner finding the operator passed on. Operator said to brief the fix.
- Fact: the per-credential limit (120 per 60 s) counts HTTP requests, in onRequest, before the body is parsed (server/mcp/routes.ts line 89 on main 9f9fdf6). The handler gives the parsed body to the SDK transport (line 127), and SDK 1.32.1 dispatches every element of an array body, up to 100. One request can therefore run 100 tool calls for one count. Read from source; not run.
- Fact: the caller must hold a valid token, so this is abuse by an invited user or with a stolen token. The exposure is storage (check_in inserts a run) and the shared 10-connection pool.
- Decision: an array body on POST /mcp is refused with HTTP 400 and a JSON-RPC error (-32600), whatever its length, and nothing in it is dispatched. One message per request. The limiter is not moved and still means HTTP requests.
- Rejected: counting each message toward the quota. It keeps a second wire format, needs the limiter moved after body parsing, and changes the documented meaning of the limit, to preserve something no supported client is known to use.
- Assumption, not surveyed: no supported client sends batches. Basis: the MCP specification dropped batching in revision 2025-06-18, the SDK client sends one message per POST, and nothing under adapters/, scripts/ or server/e2e posts an array. The worker reports any counter-evidence as a decision for the operator.
- Not decided here: a per-user quota on runs or storage (120 runs a minute per token remains possible), and the SDK's tool-input element cap.
- Tasks: P2-AT.
