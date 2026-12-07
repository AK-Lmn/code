# Thread UI plan

One library: Astryx Chat (MIT), already in the app. No second thread library. Other agents are pattern references only.

Done: neighbouring tool calls fold into one row on Astryx `Collapsible` (`ChatToolCalls` is not used; a group with a failure starts open); each row opens to a terminal block or, for a changed file, the task's diff of it, and links to the Terminal or Files panel, which links back. The Mode, Effort and + menu rows and the skill and model rails are still plain buttons with our CSS. The session start line is a muted system message. Finished steps are one summary line; subagents are one card that opens Parallel execution; a message carries Copy, Fork, Pin, Read aloud and its time. `--terminal` adds your own shell ([ADR-127](../adr/0127-person-terminal-in-panel.md)). Not done: a preview inside the Browser panel (needs a CSP change), iOS Simulator.

Next, one PR each, in this order:

1. **Output from every provider.** Only Claude (this computer) sends command output today.
2. **Structured messages.** Send `{tool, target, status, added, removed}` and a notice role from the server, and drop the text parsing in `app/web/model.js`. Do this with step 1.
3. **Approve in the thread.** An approval card above the composer: once, for this session, or no with a reason. Today the person must open another page. This changes the security model, so it needs an ADR first. Reference: Codex approval overlay.
4. **One turn per prompt.** Live status on the running step, and a new prompt scrolls to the top (assistant-ui pattern).
5. **Reasoning and diffs.** `ChatReasoning` and `DiffViewer` are in `@astryxdesign/lab`, canary only as of 2026-12-06. Wait for a stable release or pin on purpose.
6. **Upgrade** `@astryxdesign/core` from 0.7.17 to 0.7.19.

Sources: [Astryx Chat](https://github.com/meta/astryx/tree/main/packages/core/src/Chat), [ai-chat template](https://astryx.atmeta.com/templates/ai-chat), [Codex TUI](https://github.com/openai/codex/tree/main/codex-rs/tui/src), [assistant-ui](https://github.com/assistant-ui/assistant-ui), [AI Elements](https://github.com/vercel/ai-elements), [OpenHands](https://github.com/OpenHands/OpenHands).
