# Known limits

This page lists what flisk-code does not do yet, compared with Claude Code, and the real gaps found while writing the quickstart. Each gap is also a line starting with `GAP:` in the task report. Nothing here is a promise of a date.

## Gaps that block a first run

### Launch link

The launcher prints a one-time link, `http://127.0.0.1:<port>/index.html#<token>`, to the terminal only. It works once, because the page exchanges the token for an HttpOnly cookie through `POST /session`. The bare `/` URL and `/api/*` routes return `403` without a session, by design. If the link is used or lost, restart the launcher.

### No project directory argument

The launcher uses the working directory as the project root unless you pass one optional `[dir]`. A second word is an error (`unexpected argument`, exit 2), and so is a path that is not a folder (`not a project folder`, exit 2). `cd <project>` first, or pass the folder.

### Smoke script needs a person for the write

`bun bin/smoke.ts --mock` exists. It runs one Ask-mode task against the mock provider on a temp project. The task writes a file, so the run stops at the `write_file` approval card, which the smoke never decides. It fails after 120 seconds with `FAIL agent idle` and exits 1. It is not an unattended green check. The unattended readiness checks are `bun test`, `node scripts/check-budget.mjs`, `bun bin/flisk-code.ts doctor` and `node scripts/m0-gates.mjs`.

### `version` exits 1

`package.json` has no `version` field, so `bun bin/flisk-code.ts version` exits 1 with `no version field`.

### Inference key by environment variable

`FLISK_INFERENCE_KEY` is not read by the app. It only changes the report of `scripts/m0-gates.mjs`. The key is pasted in the UI or stored in `~/.flisk-code/key` (mode 0600).

### Claude (this computer) is chat only

The `claude-local` provider sends your messages to the local AI bridge from flisk-inference (`bridge/ai-bridge.mjs`, `http://127.0.0.1:17821`), which runs your own signed-in `claude` with every tool off. So with this provider the agent cannot read or edit files, run commands or browse; it only answers in text, and every call tells the model so. Use another provider for work that changes the project.

- The bridge token is read from `~/.flisk-ai-bridge/token` by the server only. It is never shown in the page and cannot be pasted in Settings. The bridge URL must be exactly `http://127.0.0.1:<port>`.
- Start the bridge first. If it is not running, not signed in, busy, or past its hourly limit, the turn fails with a sentence that says which.
- Models are `sonnet`, `opus` and `haiku`. Replies are not streamed. The newest 40 messages (200,000 characters) are sent; older turns are dropped.
- Start the bridge with `--allow-origin http://127.0.0.1:<this app's port>` (use `--port` on Flisk Code so the address is stable). The bridge accepts that origin only when asked; its default is inference's page alone (inference ADR 0003). The Origin check guards against web pages, not against another program run by you: the 0600 token file is the real gate. Flisk Code sends the token to whatever listens on the configured loopback port, so start the bridge before anything else can take port 17821.
- Anthropic's terms for driving the Claude program from another app are not settled; see inference ADR 0002. Nothing is stored or sent to a Flisk server.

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
