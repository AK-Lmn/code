# ADR-124: Hosted code.flisk.si, signed in through login.flisk.si, workspaces on fleet pods

**Status:** Proposed (draft, owner decisions open)
**Date:** 2026-12-03
**Supersedes:** ADR-101 for the hosted product only, if accepted. ADR-101 keeps governing the local build until then. Accepting this ADR must also change ADR-101's status.

## Context

`flisk-sh/code` is a local coding agent. It binds to `127.0.0.1` (`app/server/index.ts`, `app/server/approval.ts`), accepts Host and Origin headers for localhost only (ADR-121), and stores one provider key in a 0600 file (ADR-106). Plan v0.4 section 14 lists "Remote dev: Dropped (localhost only)", and ADR-101 rejects a hosted web app because file access would leave the user's machine. Plan section 13 item 5 still lists "Hosted vs BYO" as an owner blocker.

The owner wants a hosted editor at `code.flisk.si`. Users sign in with their flisk.si account, and each workspace runs on a remote sandbox. Eight flisk-sh repos were read to find reusable pieces:

- **Sign-in (`flisk-sh/login`, used by `flisk-sh/chat`).** Any `*.flisk.si` host (not `pages.flisk.si`), and `flisk.sh`, can send users to `https://login.flisk.si/start?return=<url>` with no registration. The site receives a 60-second Ed25519 token `{login, id, aud, iat, exp}`, and `/key` serves the public key. Chat's `src/login-token.js` checks the signature, `aud` and `exp`, given a public key from its caller. The token has no single-use or revocation mechanism. Account's own session cookie cannot be verified by other sites, so this ADR does not use it.
- **Compute (`flisk-sh/fleet`, used by `flisk-sh/chat`).** Fleet exposes `POST /v1/pods`, `POST /v1/pods/:id/run` (one-shot command), `GET`/`PUT /v1/pods/:id/files`, `DELETE /v1/pods/:id`, plus `GET /v1/pods`, `POST /v1/pods/:id/public` and history. It has no git API and no terminal or PTY route in its public routes. Public URLs come from providers that implement a `publicUrl` call: blaxel, daytona, e2b, freestyle, morph, paperpod, railway, tensorlake, upstash and vercel. Fleet's provider files date a real-account check for blaxel, daytona, upstash and vercel (2026-11-12), freestyle, tensorlake and e2b (2026-11-13), and getrollouts (2026-12-01). Paperpod and railway have no date. Freestyle's file gives a 2026-11-13 working date, but its header says it was never run on a real account, so treat that date as unconfirmed. For e2b, the 2026-11-13 check covered start, run, files, timeout and stop; it did not cover public URLs or pause and resume.

**Spike, 2026-12-04, one e2b pod (direct E2B API, mirroring fleet's adapter):** create returned 201 with `autoPause` and public traffic accepted. A backgrounded server answered 200 through its public URL after the run call returned. The pod was `paused` after its 120-second timeout, and a visit returned 200 at once. Stop returned 204, and the URL then returned 502. What the spike did not show: whether the server process survived the pause or was restarted on resume, and whether fleet's own code path behaves the same, since fleet's real-check needs a fleet account key. The public URL answered with no key, so it is open to anyone who has the link. Fleet's provider files mark other providers as working, but each still needs a check before use. Fleet's e2b facts list a 3,600-second free-tier session (`src/providers/e2b.js`, `facts.session`). Chat's `src/fleet.js` sends one service secret and `X-On-Behalf-Of` on every fleet call; this was read from chat's code, not measured.
- **Models (`flisk-sh/flisk-inference`).** `POST /v1/messages` (Anthropic format, `x-api-key`) allows 2,000 requests a day (`AGENT_DAILY_LIMIT` in wrangler.toml). Per-key scoping is reported but not confirmed in the code. The OpenAI-compatible `/v1/chat/completions` has a 100-request-a-day shared free cap. Overflow past that cap goes to a separate operator-paid cap (OpenAI or an OmniRoute gateway, default 100 a day), and that path drops tool calls.
- **Not a fit.** `flisk-sh/host` has no editor or terminal support, and its free tiers sleep when idle. `flisk-sh/run-my-agents` is local-only.

## Decision (proposed, pending owner sign-off)

1. **Hosted mode is a separate deployment.** `code.flisk.si` runs as its own service with its own origin. It does not reuse the loopback server. The local CLI keeps its ADR-101 behaviour.
2. **Sign-in uses login.flisk.si tokens only.** The service verifies `aud === 'https://code.flisk.si'` and `exp`, then sets its own HttpOnly, Secure, SameSite=Strict session cookie. Account's session cookie is never accepted. **Conflict with ADR-121:** login's README says plain sign-in redirects with `?flisk_token=...`, and ADR-121 rejects tokens in query strings (its own D3 uses the URL fragment, which the same rule also covers). For `connect=github-read`, login's README says the site receives `flisk_token` by POST. The hosted service must not accept a token in a URL, so it should use the POST handoff, but whether plain sign-in can use POST too is not confirmed. This is open.
3. **Each workspace runs in one fleet pod**, if the owner chooses this design (open decision 2). The pod holds the checkout and any editor server. The service reaches the pod through fleet's files and run routes, or through a public URL where the provider supports one.
4. **Model access uses `/v1/messages` on flisk-inference** (2,000 a day per key). Agent traffic must not use the `/v1/chat/completions` overflow path, which drops tool calls. Whether each user gets their own key, and the key limits, are open decision 5. Nothing is decided here.
5. **GitHub read access is not decided.** ADR-108 forbids app-held connector tokens until a follow-up ADR defines their storage. If the owner chooses `connect=github-read` (open decision 1), that follow-up ADR must land first. Until then, no GitHub token is stored or used.
6. **Approvals and command execution.** The local two-origin model of ADR-105 (`127.0.0.1` with a launch-URL secret) does not transfer as written. A hosted version needs its own origin rules, stated in the accepted ADR. `run_command` needs an OS sandbox before it runs untrusted repos (ADR-119).

## Required controls before any launch

These are not optional. None is implemented.

- **Tenant isolation.** Each pod is bound to one login id, and the service checks ownership on every fleet call. A shared fleet service secret with `X-On-Behalf-Of` is not enough on its own. Fleet's ability to bind a pod to a login id is not verified; open decision 4 covers it, and the design cannot ship without it.
- **Session and token lifecycle.** Open. A logout and session revocation path is not designed. No decision yet on single-use or nonce handling for login tokens, or on whether replay within 60 seconds is acceptable.
- **Hosted origin rules.** Open. Host and Origin allowlists for `code.flisk.si`, cookie flags, and CSRF protection for state-changing routes are not designed. ADR-121 covers only localhost.
- **Containment for untrusted code.** An OS sandbox or a named, verified provider isolation for running commands (ADR-119). No provider has been verified for this yet, so until one is named, the hosted product cannot be presented as safe for untrusted repositories.
- **Abuse limits.** Per-user caps on pods, CPU, RAM, lifetime and spend, set before launch.

## Consequences

- Login, fleet and flisk-inference are reused as they are. login.flisk.si needs no change for `code.flisk.si`.
- Pods auto-stop, so the editor must recover a stopped workspace from its files. Pod state is not authoritative.
- The trust boundary moves: user code runs on a provider, not the user's machine. Data retention, deletion and provider terms are owner decisions.
- Cost is paid to each sandbox provider. Fleet charges nothing itself.

## Open decisions (owner)

1. **Sign-in scope.** Sign-in only, or also `connect=github-read` so users can open private repos?
2. **Provider and public URL.** Which provider, and does the editor server run inside the pod and get reached by its public URL? Or should the editor run on the service and reach the pod only for commands and files?
3. **Write this ADR first?** Or first decide the other items here, then write it?
4. **Fleet service secret.** Who issues the secret for `code.flisk.si`, and can fleet bind pods to a login id?
5. **Per-user key isolation and limits.** Caps on pod lifetime and spend.
6. **Data retention and deletion** of workspace files on the provider.
7. **Plan change.** Plan section 14 and section 13 item 5 must change if this is accepted.

## Alternatives considered

- **Keep local only.** Rejected here because it is the owner's request. ADR-101 stays in force for the local build.
- **Use account's session cookie.** Rejected. Other sites cannot verify it, and it cannot be revoked.
- **Run workspaces on host.** Rejected. Host's free tiers sleep, and host has no editor support.
- **Use run-my-agents.** Rejected. It is local-only.

## Implementation

Not implemented. The tree has no hosted code. `app/server/index.ts` still binds `127.0.0.1`, and the plan still lists remote dev as dropped.
