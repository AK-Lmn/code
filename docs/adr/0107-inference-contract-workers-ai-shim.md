# ADR-107: Inference contract: Workers AI shim, asks PR1-PR6, no prompt caching

**Status:** Proposed
**Date:** 2026-12-02

## Context

Flisk Code calls one provider, flisk-inference, over its `/v1/messages` API (plan sections 5 and 17). Facts were read from flisk-sh/flisk-inference main at 0c07b84. They are code reads, not tests:

- `/v1/messages` is served by Workers AI (Mistral Small 3.1 24B). On any exception, `agentUpstream` falls back to OpenRouter and resends the full prompt to third-party models.
- Streaming is a shim. A complete completion is converted to SSE. There is no `cache_control` and no streamed tool-input deltas. Tool calls arrive as complete blocks.
- Agent calls record 0 neurons and skip the shared day totals. The DAILY_NEURONS pre-check is not applied on `/v1/messages`. A test is pending (PR1).
- `AGENT_DAILY_LIMIT` is one global value, so it cannot be lowered for one key without code changes.
- The per-minute limiter is an in-memory Map per isolate.
- Issue flisk-sh/flisk-inference#33 (open): every `/v1` request loads all users, keys and 30 days of usage from D1.

The plan's G1 spike (M0) measures time-to-first-token, inter-chunk gaps and the `max_tokens` truncation behaviour. It cannot test real streaming, because the server does not stream.

## Decision

1. The client treats the provider as a whole-reply SSE shim. The UI shows a reply when it is complete. Token-level streaming is not claimed in MVP.
2. No prompt caching. The client sends no `cache_control` blocks.
3. Client-side limits are UX guardrails only: explicit `max_tokens` between 1 and 1024, at most the newest 4 images, `count_tokens` pre-flight, and a local self-cap of 300 requests per day. They are not cost control.
4. A `stop_reason` of `max_tokens` marks the reply as truncated. Tool calls in a truncated reply are rejected, not run.
5. M0 gate G1 runs 10 scripted tasks through `/v1/messages` against owner-set thresholds. If G1 fails, M0 stops and re-plans. The fallback model name is an owner item (plan section 13, item 6).
6. M1 exit requires PR1 and PR2 live in flisk-inference. Dogfood is limited to 5 named keys. PR3 to PR4 are required before any use beyond that. PR5 is optional and owner-decided. PR6 is needed before the client can detect fallback.
7. The per-key token cap (I2) is deferred. It needs a per-key column and a migration.

## Consequences

- **Gate dependency.** M0 exit depends on this ADR's G1 result (plan section 5, gate G1). M1 exit depends on PR1 and PR2 being live. This ADR can be Accepted only after G1 passes and PR1 and PR2 are live.
- **Residual risk 1, silent fallback.** Until PR6 lands, the client cannot tell whether a reply came from Workers AI or OpenRouter. Unsetting `OPENROUTER_API_KEY` is global and owner-held (plan section 13, item 9). Plan section 6 and ADR-120 cover the disclosure.
- **Residual risk 2, unrecorded spend.** Agent calls spend the shared Workers AI allowance until PR1 lands. Dogfood beyond the owner is blocked until then.
- **Residual risk 3, shared limits.** `AGENT_DAILY_LIMIT` is global. The effective ceiling is users x 10 keys x 2000 requests per day. A per-key sub-budget (PR5) is optional.
- **Residual risk 4, latency and load.** Issue #33 makes every `/v1` request slow. It must land before more reads and before dogfood beyond the owner.
- **Residual risk 5, truncation.** Whole-reply shims with a 1024 output cap can truncate long answers. The card shows "truncated" and the user must re-ask.
- **Open questions.** (a) G1 threshold values are owner items (section 13, item 11). (b) The fallback model name (section 13, item 6). (c) Whether PR5 is wanted (section 13, item 9). (d) Hosted versus BYO billing and the neuron pool unit (section 13, item 5). None are decided here.
- Asks PR1 to PR6 are not yet filed. Filing them is an owner action before M1.

## Alternatives considered

- **Wait for real streaming in flisk-inference.** Rejected for MVP. It would block M0 and M1 on a server change that is not scheduled. G1 measures thresholds on the shim instead, and the gap is recorded as R3.4 (deferred).
- **Call OpenRouter or another provider directly.** Rejected. It sends code and prompts to third-party routers without disclosure, and the plan has one provider (section 2).
- **Enable prompt caching.** Rejected. The shim has no `cache_control` support, so caching would add client complexity with no server effect.
- **Lower `AGENT_DAILY_LIMIT` per key.** Rejected. The value is global and lowering it cuts all users (plan section 16).
- **Ship a client-side token ledger as cost control.** Rejected. A local ledger is not reliable across devices, so it is labelled a UX guardrail instead.
