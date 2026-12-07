# ADR-128: Connectors reach every model through one gateway, behind approval cards

**Status:** Proposed (the shorter Linear path below is built; the gateway is not)
**Date:** 2026-12-06

## Context

The owner wants every connector in flisk-sh/connectors wired into Flisk Code automatically. Today Claude (this computer) starts with `--strict-mcp-config` and refuses a run that loaded any MCP server (ADR-125).

Read in flisk-sh/connectors on 2026-12-06:

- connectors.flisk.si has one MCP endpoint, `POST /mcp`, with three tools: `list_connections`, `describe`, `call` (its ADR 0003). Wiring it wires the whole catalog, 21 files today.
- `write` and `spend` calls do not run: the gateway returns a pending id that a person approves (its ADR 0005).
- A call needs an `fa1` app token signed with a per-app secret held on a server (its ADR 0006). `code` is a known app name. Without a token the endpoint answers 401.
- Its README lists the Linear, Notion, Slack and Google Drive provider apps as not registered, so nobody can connect those through the gateway yet.

## Decision

1. Every model gets the same three gateway tools. Models in Flisk Code's own loop (Flisk inference, OpenCode Go, any compatible endpoint) get them as entries in its tool catalog, gated like its other tools. Claude (this computer) gets the gateway as its one MCP server: `--strict-mcp-config` stays and the run check allows that name only.
2. Every `call` goes through a Flisk approval card unless the gateway's catalog marks the action `read`. The card shows connector, action and arguments. Connector results count as untrusted input (ADR-115 taint).
3. The signing secret never ships to a person's computer: whoever holds it can act as any user. Flisk Code gets short-lived per-user tokens from a server after the person signs in.
4. A connector appears when the gateway lists it for that person. Nothing is listed by hand in this repo.

## Blocked on, outside this repo

- A way for a local app to get an `fa1` token for its signed-in user (flisk-sh/connectors or flisk-sh/login). It does not exist; ADR 0006 there assumes an app server.
- Registering the provider apps for Linear, Notion, Slack and Google Drive.

## Shorter path for Linear alone (Claude only), built

The person already added `linear-server` to their own Claude Code. Flisk Code could pass that one server, named by the person at launch (`--mcp linear-server`, Co-pilot mode only), with a card for every call because Flisk cannot tell its reads from its writes. It needs no gateway, token or provider app. It lets a third party's tool list into the session. Only an https server without stored headers is accepted.

## Consequences

- Three tools in the model's context however many connectors there are.
- Claude in Flisk Code can reach accounts, so a prompt injection in a project file has more to aim at. The cards are the control.

## Alternatives considered

- **Merge each provider's MCP server.** Rejected: one config and one trust decision per provider, and the tool list changes without review.
- **Put the `code` app secret in the local app.** Rejected (decision 3).
- **Load all of the person's own MCP servers.** Rejected: unreviewed tools and automatic access.
