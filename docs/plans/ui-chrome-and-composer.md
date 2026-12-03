# Spec: window chrome, header and composer controls

Status: proposed. Built on Astryx (`app/astryx/App.tsx`, `shell.css`). Reference: the ten screenshots attached in the session of 2026-12-03 (Claude desktop look).

## Goal

Make the window chrome, header and composer match the reference, one control at a time. Each item below is its own small PR with a before/after screenshot from the Mac app.

## 1. Sidebar footer (gear)

- Gear sits alone, centred in a 28×28 hit area, icon 18px, colour `--color-text-secondary`, no border, no background until hover (hover: `--color-background-surface`, 8px radius).
- The main panel next to it has square corners (done in #31). No rounded corner may show at the bottom-left of the main panel.

**Done when:** the reference crop of the footer matches the app crop at 2× zoom.

## 2. Traffic-light pill (Mac app)

- One rounded pill (radius 22px, 1px `--color-border`, background `--color-background-surface` at ~60%) holds: the three traffic lights, a 1px vertical divider, the sidebar-toggle icon, Back `‹` and Forward `›`.
- Height 44px, 8px from the window's top and left edges. Traffic lights 14px, 12px apart.
- `mac/FliskCode.swift` `placeTrafficLights()` must place the native buttons inside the pill; the web header draws the pill and the other three icons.
- Forward is dimmed when there is no history.

**Done when:** the native buttons sit centred in the pill at every window size, and clicking toggle, back and forward works.

## 3. Header right: Report a bug / Share

- Two text buttons with icons: "Report a bug" (bug icon) and "Share" (link icon), 13px, `--color-text-secondary`.
- Hover/active: `--color-background-surface`, 8px radius, 6×10 padding.
- Report a bug opens a prefilled GitHub issue for flisk-sh/code (new tab, no data sent without the user clicking submit there).

## 4. Panel toggle

- Right-panel toggle is a 28×28 button, icon 16px, 8px radius, surface background when the panel is open.

## 5. Composer "+" menu

Popover above the "+" button, 12px radius, 1px border, dark background. Groups split by dividers:

1. Attach files
2. Skills, Plan, Loop, Plugin
3. Save draft…, Send later… (disabled until built), Insert snippet

Each row: 16px line icon + 14px label, 36px tall. Disabled rows use `--color-text-disabled`. Escape and an outside click close it.

**Scope note:** only Attach files and Plan have a backend today. Others ship disabled with a tooltip "Coming soon", never as dead clicks.

## 6. Model picker

- Composer button shows the provider mark + model name (e.g. `flisk-wolf-chat`).
- Popover: a row of provider tabs at the top (one per entry in `/api/status` `providers`, plus "+" to add one in Settings), then a "Search models" field, then a scrolling list. Each row: model name + context size tag (e.g. `1M`) when known. Selected row has surface background.
- Picking a model saves it through the existing provider settings (`provider.json`), same path as the Settings dialog.
- The Settings dialog's Model field becomes the same compact select (second reference crop): 1 field, no duplicate text input above it.

## 7. Effort picker

- Composer button shows the effort label ("Medium").
- Popover titled "Effort": Low, Medium, High, Extra High, Max; check mark on the current one. Divider, then "Cycle ⌥T" with the shortcut in a key chip.
- ⌥T cycles up, ⌥⇧T cycles down. Next to the label, small ˅ ˄ buttons lower or raise it; their tooltips read "Lower effort (⌥⇧T)" and "Raise effort (⌥T)" (lime tooltip in the reference; use the app's accent tooltip).
- The value is sent with each run (today the server takes `Medium` only: map each level to the agent's step budget, documented in `docs/architecture.md`).

## 8. Mic button

- 32×32 rounded (8px) button left of Send, mic icon 16px, surface background.
- Phase 1: shows, disabled with tooltip "Voice input coming soon". Phase 2 (separate spec): Web Speech API dictation into the composer.

## Order

1 → 4 → 3 → 2 → 7 → 6 → 5 → 8. Chrome first (cheap, visible), then pickers that already have data, then menus that need backends.

## Checks for every item

- `bun test` green except known failures; `node scripts/check-budget.mjs` passes.
- Rebuild `bun scripts/build-astryx.mjs`, restart the installed app (quit the `mac/build` copy too), screenshot the control next to the reference crop.
- Keyboard: every popover opens with Enter/Space, closes with Escape, arrows move between rows.
