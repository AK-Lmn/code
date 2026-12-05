# flisk-code

flisk-code is a lean, local coding agent for flisk-sh. It runs on your machine, works in one project folder (the folder you start it from), and talks to one model provider, flisk-inference. It has a task sidebar, a transcript, read tools, a read-only Git panel, and a composer with a permission mode.

Runtime: Bun and TypeScript. There are zero runtime dependencies.

Status: early milestone work (M0 to M1). The launcher, the loopback server, the permission gate, the undo journal and the budget check exist. Known gaps are listed in [docs/known-limits.md](docs/known-limits.md).

## Quick start

Requires Bun. Full steps are in [docs/quickstart.md](docs/quickstart.md).

```sh
bun test                        # run the test suite (bun:test)
node scripts/check-budget.mjs   # check the budget caps in budget/budget.json
bun bin/flisk-code.ts start     # start the local server on 127.0.0.1 (start is the default command)
bun bin/flisk-code.ts doctor    # check the budget file, the launch port and the key file permissions
bun bin/flisk-code.ts version   # print the version from package.json (exits 1 until package.json has a version field)
```

The agent works in the `[dir]` you pass, or the directory you run the launcher from. Start flags:

- `[dir]`: optional project folder.
- `--port <0-65535>`: listen port.
- `--open` / `--no-open`: open the launch link in a browser, or only print it.
- `--base-url <url>`: inference endpoint (https, or http on localhost); env `FLISK_INFERENCE_URL`.
- `--model <id>`: model id to request.
- `--key-file <path>`: inference key file (`~` is expanded; must be mode 600); env `FLISK_KEY_FILE`.

`--base-url` and `--model` only set the first-run defaults. Once you save provider settings in the app, `~/.flisk-code/provider.json` wins over these flags, so a later launch with different flags keeps the saved provider. Change it in the app's settings, or delete that file to go back to the flags.

Example, OpenRouter (run it from your project folder, with the launcher path from the quickstart): `bun /path/to/flisk-code/bin/flisk-code.ts --base-url https://openrouter.ai/api --model anthropic/claude-sonnet-4.5 --key-file ~/.flisk-code/openrouter-key`.

`FLISK_INFERENCE_KEY` is NOT read by the app. Paste the key in the UI, or write it to `~/.flisk-code/key` with mode 600.

## Switching from Claude Code

Chat works. Tools run through a `<tool>` text protocol fallback, because current flisk-wolf models ignore native `tool_calls`. Ask-mode writes are approved on a separate page whose link the launcher prints in the terminal. See [known limits](docs/known-limits.md).

## Security model

- **Loopback only.** The server binds to 127.0.0.1 and nothing else. The request guard checks the Host header, the Origin header when present, Fetch-Metadata, and a per-launch token. Source: `app/server/guard.ts`. Decisions: [ADR-101](docs/adr/0101-local-web-app-on-loopback.md), [ADR-121](docs/adr/0121-host-origin-cookie-exchange.md).
- **Permission gate.** A pure function maps the mode and the tool class (read, write, shell) to `auto`, `card` or `deny`. Plan mode never auto-runs or cards a write. Source: `packages/core/src/gate.ts`. Decisions: [ADR-103](docs/adr/0103-two-tool-classes-pure-gate.md), [ADR-104](docs/adr/0104-plan-mode-read-only-schema.md).
- **Approval card.** Anything the gate cards waits for an explicit user decision. The card shows the exact arguments (argv and cwd for commands, the URL for web fetches). Approval happens only on a second loopback origin, and each approval is single-use and expires. Source: `packages/core/src/approval-card.ts`, `app/server/approval.ts`. Decision: [ADR-105](docs/adr/0105-approval-ui-second-loopback-origin.md).
- **Secrets deny list.** File access checks every segment of the resolved path against a secret-path deny list, and output is redacted on a best-effort basis. Source: `packages/core/src/paths.ts`, `packages/core/src/redact.ts`. Decision: [ADR-117](docs/adr/0117-secrets-path-deny-list-redaction-residual.md).
- **Key file 0600.** The provider key is stored in one file, written atomically with mode 0600, and refused when its permissions are too open. The key is sent only by the provider client and is never returned by the server or shown in the UI. Source: `packages/core/src/keystore.ts`. Decision: [ADR-106](docs/adr/0106-paste-key-in-0600-file.md).
- **No tokens in logs.** The launcher never prints or logs the bearer token, and the launcher prints the one-time launch link `http://127.0.0.1:PORT/index.html#token` to the terminal only. The token sits in the URL fragment and works once. Source: `bin/flisk-code.ts`.
- **Known residual.** Approved commands can still reach same-user secrets until an OS sandbox exists. See [ADR-119](docs/adr/0119-run-command-residual-same-user-secrets.md) and [SECURITY.md](SECURITY.md).

## Documentation

- [Quickstart](docs/quickstart.md): install, launch, key, readiness checks, permission modes, approvals and undo.
- [Known limits](docs/known-limits.md): what is not supported yet compared with Claude Code, and the security residuals.
- [Plan v0.4](docs/plans/code-plan-v0.4.md): scope, budgets, milestones and open owner decisions.
- [Architecture](docs/architecture.md): module map, data flow and invariants.
- [ADR index](docs/adr/README.md): status, implementing files and tests for each decision.

Architecture decision records:

- [ADR-101](docs/adr/0101-local-web-app-on-loopback.md) Local web app and CLI on loopback
- [ADR-102](docs/adr/0102-budgets-in-budget-json.md) Budgets in budget.json
- [ADR-103](docs/adr/0103-two-tool-classes-pure-gate.md) Two tool classes and a pure gate
- [ADR-104](docs/adr/0104-plan-mode-read-only-schema.md) Plan mode read-only schema
- [ADR-105](docs/adr/0105-approval-ui-second-loopback-origin.md) Approval UI on a second origin
- [ADR-106](docs/adr/0106-paste-key-in-0600-file.md) Paste key in a 0600 file
- [ADR-107](docs/adr/0107-inference-contract-workers-ai-shim.md) Inference contract and Workers AI shim
- [ADR-108](docs/adr/0108-connectors-deferred-no-app-held-tokens.md) Connectors deferred, no app-held tokens
- [ADR-109](docs/adr/0109-m5-approval-and-login-model.md) M5 approval and login model
- [ADR-110](docs/adr/0110-repo-visibility-and-distribution.md) Repo visibility and distribution
- [ADR-111](docs/adr/0111-node-lts-vitest-no-bun.md) Node LTS, Vitest, no Bun (conflicts with current code, see the ADR index)
- [ADR-112](docs/adr/0112-no-skills-in-mvp.md) No skills in MVP
- [ADR-113](docs/adr/0113-web-fetch-pinned-dns-and-deny-ranges.md) web_fetch with pinned DNS and deny ranges
- [ADR-114](docs/adr/0114-run-command-argv-no-pty.md) run_command as argv, no PTY
- [ADR-115](docs/adr/0115-autonomous-auto-writes-and-taint-model.md) Autonomous auto-writes and taint model
- [ADR-116](docs/adr/0116-git-helper-wrapper-and-refusal-list.md) Git helper wrapper and refusal list
- [ADR-117](docs/adr/0117-secrets-path-deny-list-redaction-residual.md) Secrets path deny list and redaction
- [ADR-118](docs/adr/0118-decision-log-and-journal.md) Decision log and journal
- [ADR-119](docs/adr/0119-run-command-residual-same-user-secrets.md) run_command residual for same-user secrets
- [ADR-120](docs/adr/0120-egress-model-routing-no-silent-fallback.md) Egress and model routing, no silent fallback
- [ADR-121](docs/adr/0121-host-origin-cookie-exchange.md) Host, Origin and cookie exchange
- [ADR-122](docs/adr/0122-optional-playwright-egress-browser-driver.md) Optional Playwright egress driver
- [ADR-123](docs/adr/0123-astryx-react-ui.md) Astryx (React) UI as a pre-built bundle
- [ADR-124](docs/adr/0124-hosted-code-flisk-si.md) Hosted code.flisk.si, signed in through login.flisk.si (proposed)

## Contributing

Budgets are capped in `budget/budget.json` and enforced by `scripts/check-budget.mjs`. Caps rise only through a maintainer-gated change. Keep `bun test` green before you open a change.
