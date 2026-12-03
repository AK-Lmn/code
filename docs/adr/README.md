# ADR index: ADR-101 to ADR-122

Index of the Flisk Code decision records. Status, implementation and test columns are derived from the ADR files and the code in this repo. Pass counts come from `bun test <file>` run on 2026-12-02. The ADR files themselves are not edited by this index.

Legend:
- **Status**: as written in each ADR file. All 22 are `Proposed`.
- **Implemented by**: source files that carry the decision. `none` means docs or deferred work only.
- **Tests**: test files that cover the decision, with pass / fail counts. `none` means no test yet.
- **Owner decision needed**: `yes` when the ADR lists an owner question or sign-off. The item names the open question. Plan section 13 item numbers are given where the ADR cites them.

| ADR | Title | Status | Implemented by | Tests (pass / fail) | Owner decision needed |
|---|---|---|---|---|---|
| 101 | Local web app and CLI on 127.0.0.1, no Electron or Tauri | Proposed | `app/server/index.ts`, `app/server/guard.ts` (`bin/flisk-code.ts` not yet in repo) | `app/server/guard.test.ts` 12/0, `app/server/hostile.test.ts` 11/0 (2 todo) | yes: accept the decision (plan s17); desktop wrapper after M4 needs a new ADR |
| 102 | Budgets in budget.json, with maintainer-gated growth | Proposed | `budget/budget.json`, `scripts/check-budget.mjs`, `.github/workflows/ci.yml` | `scripts/check-budget.test.mjs` (not run here) | yes: named CODEOWNERS and who may apply `budget-increase` (s13 item 7); web bundle cap value |
| 103 | Two tool classes (R and W) with a pure gate | Proposed | `packages/core/src/gate.ts`, `packages/core/src/tools/registry.ts`, `packages/core/src/loop.ts` | `packages/core/src/tools/registry.test.ts` 6/0, `packages/core/src/matrix.test.ts` 7/0, `packages/core/src/loop.test.ts` 12/0 | yes: O-3, whether Autonomous auto-writes (T3, T4) are allowed (s13) |
| 104 | Plan mode sends the model a read-only tool schema | Proposed | `packages/core/src/tools/schema.ts`, `packages/core/src/modes.ts` | `packages/core/src/modes.test.ts` 12/0, `packages/core/src/matrix.test.ts` 7/0 | yes: Q1, whether the 60-case corpus includes Plan cases; Q2, a turn limit for repeated W denials |
| 105 | Approval UI on a second loopback origin with its own secret | Proposed | `app/server/approval.ts` (minter test asserts it is the only minter; `minter.ts` not in repo) | `app/server/approval.test.ts` 17/0, `packages/core/src/minter.test.ts` 3/0 | yes: accept the residual (s13 item 4); move minter to a separate process (deferred to ADR-119); port2 selection (fixed or random) |
| 106 | Paste-key stored in a 0600 file under the app data dir | Proposed | `packages/core/src/keystore.ts`, `app/server/index.ts` | `app/server/sentinel.test.ts` 2/1 fail, `app/server/routes.test.ts` 2/3 fail | yes: accept the residual (s13 item 4); key rotation and revocation UX; warn on missing or wrong-mode key file |
| 107 | Inference contract: Workers AI shim, asks PR1-PR6, no prompt caching | Proposed | `packages/core/src/provider.ts` (rejects truncated tool calls); PR1-PR6 are upstream asks | `packages/core/src/provider.test.ts` 7/0 | yes: file PR1-PR6 before M1; G1 thresholds (s13 item 11); fallback model name (item 6); whether PR5 is wanted (item 9) |
| 108 | Connectors deferred to M5; no app-held connector tokens in MVP | Proposed | none (deferred to M5) | none | yes: is a flisk-inference connector proxy in scope for M5, or do connectors hold tokens in the app (s13 item 5) |
| 109 | M5 approval and login model, recording live gaps | Proposed (not MVP) | none (M5) | none | yes: enumerate the live gaps; device flow or PKCE; token storage; drop or keep GET pending |
| 110 | Repo visibility and distribution: no private-repo copy in the distributed app | Proposed | none (docs decision; `scripts/m0-gates.mjs` lists it as a gate) | `scripts/m0-gates.test.mjs` (not run here) | yes: owner item 2 (source repo public or private, release repo) and item 8 (second workflow, signing identity); blocks M4 |
| 111 | Node LTS runtime, Vitest test runner, no Bun in the app | Proposed (conflicts with code) | Contradicted: `package.json` runs `bun test` and `dev` uses `bun`; no Vitest | `packages/core/src/*.test.ts` run under `bun test` | yes: pin the Node LTS line, or migrate to Node LTS and Vitest, or amend this ADR to Bun |
| 112 | No skills in MVP | Proposed | none (deferred to M5) | none | yes: what "skills" means; whether network or registry content is allowed; fate of `flisk-skills` |
| 113 | web_fetch is a carded W tool with pinned DNS and fixed deny ranges | Proposed | `packages/core/src/net.ts` | `packages/core/src/net.test.ts` 78/0 | yes: whether web_fetch is allowed in Autonomous (depends on ADR-115); proxy env vars; IPv4-mapped IPv6 coverage |
| 114 | run_command as carded argv execution, no PTY | Proposed | `packages/core/src/command.ts`, `packages/core/src/env.ts` | `packages/core/src/command.test.ts` 70/0 | yes: owner confirms the final interpreter denial list before M2 |
| 115 | Autonomous auto writes and the task taint model (T1-T5) | Proposed | `packages/core/src/modes.ts` (taint rules; Autonomous not wired in MVP) | `packages/core/src/modes.test.ts` 12/0, `packages/core/src/matrix.test.ts` 7/0 | yes: whether Autonomous ships in v1 at all (s13 item 3); whether a directory listing counts as taint |
| 116 | Git helper runs through one wrapper with a config refusal list and G4 write denial | Proposed | `packages/core/src/git.ts` | `packages/core/src/git.test.ts` 19/0 | yes: Q1 env allowlist contents (s13 item 11); Q3 global gitattributes; check-then-run race on `.git/config` |
| 117 | Secrets: path deny list, best-effort redaction, accepted residual | Proposed | `packages/core/src/paths.ts`, `packages/core/src/redact.ts` | `packages/core/src/paths.test.ts` 15/0, `packages/core/src/redact.test.ts` 13/0 | yes: owner sign-off on the residual; whether the deny list covers web_fetch results and `.git/config`; owner for key-shape review |
| 118 | Decision log and journal: location, sole writer, contents | Proposed | `packages/core/src/journal.ts`, `packages/core/src/tasks.ts` | `packages/core/src/journal.test.ts` 15/0, `packages/core/src/tasks.test.ts` 10/0 | yes: log rotation or size cap; UI exposure; hash chain for tamper evidence (M3); final field schema |
| 119 | Approved run_command reaches same-user secrets and app data until an OS sandbox | Proposed (residual, not fixed) | none (child env kept minimal in `packages/core/src/env.ts`) | none for the residual | yes: written acceptance, or fund an OS sandbox, at M3 exit (s13 item 4); spike sandbox-exec and bubblewrap |
| 120 | Egress and model routing: no silent fallback, first-run disclosure, backend header | Proposed | `packages/core/src/policy.ts` (guardrails); disclosure and PR6 header not yet in code | `packages/core/src/policy.test.ts` 34/0 | yes: Q1 unset `OPENAI_API_KEY` for chat users; Q2 fallback model name; accept the cost of unsetting global keys (s13 item 9) |
| 121 | Host, Origin and cookie exchange for the local server | Proposed | `app/server/guard.ts` (Host, Origin, Fetch-Metadata, per-launch token); cookie exchange missing | `app/server/guard.test.ts` 12/0, `app/server/hostile.test.ts` 11/0 (2 todo: 2b redirect, 11b SSE cookie) | yes: canonical host `127.0.0.1` or `localhost` before M0 exit; cookie name; token lifetime |
| 122 | Optional Playwright as a named browser driver for the image-egress test | Proposed | none (Vitest-only path not yet in repo) | none | yes: accept the Playwright exception, or keep Vitest only (s13 item 12) |
| 124 | Hosted code.flisk.si on login.flisk.si, workspaces on fleet pods (supersedes ADR-101 for the hosted product, if accepted) | Proposed (draft, owner decisions open) | none (not implemented) | none | yes: sign-in scope; provider and public URL; fleet tenant binding; per-user keys; ADR-108 token storage; token handoff (POST or URL); hosted origin rules; session lifecycle |

## Notes

- ADR-111 conflicts with the code: the repo runs Bun for tests and dev, while the ADR decides Node LTS and Vitest. The ADR text itself flags this for M0 exit.
- ADR-106 is implemented, but its G3 sentinel and route tests fail in the current run (5 failing tests across `sentinel.test.ts` and `routes.test.ts`).
- ADR-121 cookie exchange and the SSE route are not implemented; `hostile.test.ts` marks those cases `test.todo`.
- ADR-101 and ADR-105 name `bin/flisk-code.ts` and `minter.ts`; neither file exists in the current tree.
- Every ADR is `Proposed` and carries an owner question, so the `Owner decision needed` column is `yes` for all 22.
