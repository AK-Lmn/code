# Test matrix

For agents: pick unticked boxes you can really run, run them, then tick. Do not tick from reading code.

- `[x]` run for real in the app with that model (add the date)
- `[~]` automated test or stand-in model only
- `[ ]` not tested
- `n/a` not built

## Thread and right panel

| Check | Flisk inference | OpenCode Go | Claude (this computer) |
|---|---|---|---|
| A reply shows in the thread | `[~]` | `[ ]` | `[x]` owner, 2026-12-06 |
| Tool calls fold into one group with a status per row | `[~]` | `[ ]` | `[~]` |
| A command row opens to its output | `[~]` | `[ ]` | `[~]` |
| "Open in Terminal" jumps to the panel | `[~]` | `[ ]` | `[ ]` |
| "Open in Files" selects the file | `[~]` | `[ ]` | `[ ]` |
| "Paste into terminal", then Enter runs it | `[~]` | `[ ]` | `[x]` owner, 2026-12-06 |
| The finished command's output lands in the chat box | `[~]` | `[ ]` | `[ ]` |
| A write or command waits for an approval card | `[~]` | `[ ]` | `[~]` |
| Finished steps are one summary line; a failed or refused one stays in view | `[ ]` | `[ ]` | `[~]` |
| Copy, Fork and Pin under a message; a pin is there after a restart | `[ ]` | `[ ]` | `[~]` |
| "Read aloud" starts and stops | `[ ]` | `[ ]` | `[~]` |
| The parallel agents card opens Parallel execution on its run | n/a | n/a | `[~]` |
| With the server gone, another thread shows none of the last one's rows | `[ ]` | `[ ]` | `[~]` |

## Terminal, any model

| Check | Chrome | Safari | Mac app |
|---|---|---|---|
| Panel connects (link opened, or pasted in the panel) | `[~]` | `[ ]` | n/a |
| Hiding the panel keeps the shell | `[~]` | `[ ]` | n/a |

## Connectors (ADR-128, not built)

| Connector group | Flisk inference | OpenCode Go | Claude (this computer) |
|---|---|---|---|
| No sign-in (weather, maps, web-search, ranker, citable, ocr, studio, thor-storefront) | n/a | n/a | n/a |
| Sign-in (github, linear, notion, slack, google-drive, thor) | n/a | n/a | n/a |
| Own key (host, commerce) | n/a | n/a | n/a |
| Flisk's key (fleet-computers, github-app, google-maps, voice) | n/a | n/a | n/a |
