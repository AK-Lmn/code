# ADR-102: Budgets in budget.json, with maintainer-gated growth

**Status:** Proposed
**Date:** 2026-12-02

## Context

flisk-sh/code is meant to stay lean. Plan v0.4 (section 0) sets hard budgets: at most 3 workspaces, 0 patches, and no native modules. Earlier review rounds showed that a budget that only counts items, or that the same PR can edit, is easy to game. R0.0 asked for weight, not count. R0.3 found that an author-applied label and a budget file editable in the same PR defeat the check. R2.9 found that patch and runtime budgets could be gamed.

Section 1 of the plan defines the caps in `budget/budget.json`, checked by `scripts/check-budget.mjs`. The metrics include package.json count, direct runtime dependencies, runtime and dev lockfile closures, duplicate versions, install scripts, patch count, native-code markers, production source files and LOC, test files, the test-to-production LOC ratio, generated files, core LOC over an explicit glob list, web bundle gzip size, and workflow file count.

Caps are provisional. M0 exit (gate G4) calibrates them against measured values, and rule 23 applies a ratchet after that.

## Decision

1. Every budgeted metric is a numeric cap in `budget/budget.json`. The check is read-only and is a step inside the `lint` job of `ci.yml`.
2. The caps are read from the base branch, using `git show origin/main:budget/budget.json` and `origin/main:scripts/check-budget.mjs`. A PR cannot loosen its own caps.
3. Files that define or enforce the budget (`budget/`, `scripts/check-budget.mjs`, `pnpm-lock.yaml`, `package.json`, `.github/workflows/`, `patches/`) are covered by CODEOWNERS. Maintainer approval is required.
4. Raising any cap requires the `budget-increase` label. Only a maintainer can apply it. The check verifies who applied the label from the event log, or through a separate required status. Authors cannot apply it.
5. After M0 exit, each cap is set to the measured value plus a stated headroom. Caps do not rise without the label.
6. Patch count is a hard zero (rule 7). Native code markers are capped at 2: mac/FliskCode.swift and mac/icon/render-icon.swift, approved by the owner for the macOS app (rule 8 otherwise holds). Generated files are a hard zero (rule 15).

## Consequences

- Gate G4 (budget green, caps calibrated) is an M0 exit criterion. ADR-102 is in the M0 row of section 4 and is accepted when the budget is green on the skeleton and the caps are calibrated.
- Every later milestone (M1 to M5) runs this check in CI. Any growth in dependencies, files or LOC must pass the label gate.
- Residual risk: a maintainer account could apply the label to its own PR. The plan accepts this and relies on the event-log or separate-status check and on CODEOWNERS review.
- Residual risk: the check trusts the base branch. A force-push or a bad merge to main changes the caps. Branch protection is outside this ADR.
- Residual risk: the "150 at M1" source-file cap and the 1.5 test ratio are guesses until M0 and M1 measurement. They may need to move at calibration.
- Residual risk: the file-count metric counts, not weight. It is supplemented by LOC and closure metrics, but it does not measure runtime cost directly. Idle RSS is report-only until M2 (rule 19).
- Open question (owner, section 13 item 7): the named CODEOWNERS members and who may apply `budget-increase`. Until named, the label gate has no defined approvers.
- Open question: the web bundle cap (350 KB total, 300 KB entry) is marked "set at M0". The value is not final.

## Alternatives considered

- **Counts in the PR description or a comment, no machine check.** Rejected. A human reviewer can miss a dependency or LOC increase, and R0.0 showed that counts alone do not cover weight.
- **Caps in the same PR as the change, editable by the author.** Rejected. This is the R0.3 problem: a PR could raise its own limit.
- **Author-applied label.** Rejected. The author would be the one granting the exception. Only a maintainer may apply the label.
- **A separate workflow with `pull_request_target`.** Rejected by plan rule 18. This is a privilege risk, and the plan bans it.
- **No budget, rely on review.** Rejected. Lean goals in section 0 need a number that CI can test.
- **Fixed caps with no M0 calibration.** Rejected. R0.19 found that caps set before measurement are arbitrary. Provisional caps are calibrated at M0 exit.

## Implementation

Checked 2026-12-02 by reading the tree (no git run).

**Implemented**
- Caps file: `budget/budget.json` holds caps for package.json count, patches (0), native markers (0), workflows, runtime deps, lockfile packages, source files, prod LOC, test files and the test-to-prod LOC ratio.
- Checker: `scripts/check-budget.mjs`. With `--base <ref>` it reads caps only from `<ref>:budget/budget.json` and refuses the PR copy (rule 2). Tests: `scripts/check-budget.test.mjs`.
- Current run without `--base`: all 10 metrics ok (sourceFiles 19/150, prodLoc 1165/10000, testFiles 22/60, testLocRatio 1.98/2).
- CI step: `.github/workflows/ci.yml` runs `node scripts/check-budget.mjs`.

**Partial / gaps**
- CI does not pass `--base`, so caps come from the PR's working tree. Rule 2 is not enforced in CI.
- CI has one `ci` job, not the `lint` job the plan names (plan section 9).
- Metrics missing from the checker and caps: core LOC glob, web bundle gzip size, generated files (zero), duplicate versions, install scripts, closure size (only lockfile package count), idle RSS.

**Not yet implemented**
- Rule 3: no CODEOWNERS file under `.github/`.
- Rule 4: no `budget-increase` label gate (no event-log or separate status check).
- Rule 5: caps are not calibrated at M0 exit (G4 not done).

**Blocking items:** owner names the CODEOWNERS members and who may apply `budget-increase` (plan section 13, item 7); CI must pass `--base origin/main`; M0 calibration.
