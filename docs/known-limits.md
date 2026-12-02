# Known limits

This page lists what flisk-code does not do yet, compared with Claude Code, and the real gaps found while writing the quickstart. Each gap is also a line starting with `GAP:` in the task report. Nothing here is a promise of a date.

## Gaps that block a first run

### Launch link

`bun bin/flisk-code.ts` prints `open http://127.0.0.1:<port>/ in your browser`. That URL returns `403`, and so does every `/api/*` route, because the page has no session.

- `/` is deliberately not served without a token (`app/server/static.ts`).
- The page at `/index.html` loads, but it needs a one-time token in the URL fragment (`/index.html#<token>`). It exchanges the token once for an HttpOnly cookie through `POST /session`.
- The launcher never prints that token. `app/server/index.ts` exposes it only as `session.launchToken` to in-process callers.

Result: a person who follows the printed link cannot use the UI. Fix: print the one-time link from `bin/flisk-code.ts` and keep the token out of logs and the query string. Until then, do not promise a working browser session.

### Approval page

Approvals are decided on a second loopback origin with its own secret (ADR-105). The launcher prints only the main URL. `start()` returns the approval URL in `approval.url`, but nothing prints it, so a person cannot reach the approval page from the CLI output.

### No project directory argument

The launcher uses the working directory as the project root. `bun bin/flisk-code.ts <dir>` is an error (`unexpected argument`). Run `cd <project>` first.

### No smoke script

`bin/smoke.ts` and `bin/smoke.ts --mock` do not exist. Readiness checks are `bun test`, `node scripts/check-budget.mjs`, `bun bin/flisk-code.ts doctor` and `node scripts/m0-gates.mjs`.

### `version` exits 1

`package.json` has no `version` field, so `bun bin/flisk-code.ts version` exits 1 with `no version field`.

### Inference key by environment variable

`FLISK_INFERENCE_KEY` is not read by the app. It only changes the report of `scripts/m0-gates.mjs`. The key is pasted in the UI or stored in `~/.flisk-code/key` (mode 0600).

## Compared with Claude Code

### Streaming UI

Replies are not streamed. The provider call returns the whole reply (`packages/core/src/provider.ts`), with a 60 second timeout and up to 3 attempts. A long answer appears only when it is finished.

### Long context

There is no compaction or summarising. The loop drops the oldest message units to fit a fixed budget (`packages/core/src/loop.ts`). Earlier context can silently leave the model's view. Start a new task for unrelated work.

### Turn length

A turn stops after 6 model steps by default (`app/server/agent-runtime.ts`, `maxSteps`), where each step is one model call that may request tools, and reports `max_steps`. Long, multi-step refactors need several turns.

### Output size

Tool output is truncated to a byte cap. `run_command` keeps up to 1 MB per stream. `web_fetch` defaults to 512 KB.

### Skills, MCP, subagents, hooks

Not supported. ADR-112 excludes skills from the MVP. There is no MCP client, no subagent runner, and no user-facing hook or custom slash-command system. Connectors are deferred to M5 (ADR-108), and the app holds no connector tokens.

### Modes

Only Plan and Ask are offered. Plan (the default) denies writes and shell calls. Ask cards each one. Autonomous auto-writes are not offered until ADR-115 is decided.

### Model and provider

One provider, flisk-inference, and one default model, `flisk-wolf-chat`. There is no silent fallback to another model (ADR-120). Replies may be capped at 8192 output tokens (`MAX_TOKENS_CAP`).

### Undo scope

Undo covers file writes that the journal recorded for a task. It does not reverse shell commands, web fetches, or changes made outside the agent. It refuses with `409` when it cannot restore cleanly.

### Git

The Git panel is read-only. `git_read` is read-only too. `git_write` (commit, branch, checkout) is a write, so Ask mode cards it. Refused flags and repo-config execution keys are refused (ADR-116).

### Platform

`--open` works on macOS and Linux only. Elsewhere the launcher prints the URL.

## Sandboxing and security notes

- **`run_command` is not a sandbox.** It takes an argv array, runs with `shell: false`, a fixed working directory under the project root, an environment allowlist, and a process-group kill on cancel (ADR-114). A validator denies shells, wrapper programs and interpreters by name. The approval card is the control on what runs.
- **Approved commands can read same-user secrets.** Until an OS sandbox exists, an approved command runs as you and can reach files your account can read (ADR-119).
- **Secret-path deny list is best effort.** File access checks the resolved path against the deny list, and output redaction is best effort (ADR-117).
- **Approval residuals.** The second-origin approval and the 0600 key file carry accepted residuals (ADR-105, ADR-106).
- **`web_fetch`** resolves once, denies private and reserved ranges, pins the IP, and re-checks each redirect (ADR-113).
- **Reporting.** [SECURITY.md](../SECURITY.md) asks reporters not to open a public issue. Its private reporting channel is still an owner placeholder.
