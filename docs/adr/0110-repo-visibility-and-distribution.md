# ADR-110: Repo visibility and distribution: no private-repo copy in the distributed app

**Status:** Proposed
**Date:** 2026-12-02

## Context

Flisk Code is shipped as a Node SEA binary for macOS and Linux (M4, plan section 10). The repo that holds its source may be private. The plan (section 11) says that private-repo code is not copied into a distributed app. The plan's section 13 lists the repo visibility and distribution question as owner decision 2, marked "Blocks M4". The milestone table lists ADR-110 as an M0 dependency, and M0 exit requires owner items 1, 2 and 10 to be recorded. The plan does not say which repo is public, which is private, or what the release repo is. Review item R0.5 ("release under-specified; second repo; packaging unnamed") is deferred to M4 and the owner decides the workflow.

The constraint that matters is code leakage: a distributed binary must not embed source, fixtures or secrets from a private repo. Ported code is copied once with a header naming the source commit (section 11), so the same rule applies to ported code.

## Decision

- Code in a private repo is not copied, vendored or bundled into the distributed app. This applies to source, test fixtures, prompts, and configuration.
- Ported code from elsewhere is copied once, with a header naming the source repo and commit. It is never re-synced automatically.
- The release artifact is built only from the public-facing app tree (`packages/core` and `app`). The release step fails if the artifact contains a file that is not in the allow-list of that tree.
- Until the owner decides (section 13, item 2), the default is: the source repo is kept as it is, and the release workflow runs from the same repo. The second-repo option is not chosen by this ADR.

## Consequences

- M4 is blocked until the owner records the visibility choice and the release repo. This ADR moves to Accepted only after that record.
- M0 exit requires the decision to be recorded (milestone table, owner items 1, 2 and 10). The M0 gate itself does not change.
- The M4 release step needs an allow-list check of the packaged tree. This check is added in M4 and is part of the "fresh-machine install" gate.
- Residual risk 1: the allow-list check only catches files the tree lists. A secret pasted into an allowed file is not caught here; secret scanning is outside this ADR.
- Residual risk 2: if the repo is later made public, history (not only HEAD) may already contain private material. This ADR does not cover a history rewrite.
- Residual risk 3: the release workflow decision (section 13, item 8; cap change needed for a second workflow) is still open. R2.8 ("release path conflicts with CI cap") is deferred to M4.

## Alternatives considered

- **Publish the whole repo as public.** Simplest for distribution and review. Rejected as a default because the owner has not decided visibility, and the plan's rule (section 11) forbids copying private code into the app.
- **Separate public distribution repo, synced by script.** Clean boundary, but adds a second repo, a sync path and a cap change for the release workflow. Not chosen here; it stays open as the owner's option under item 8.
- **Vendor private code into the app at build time.** Rejected. It breaks the no-vendored-copies rule (section 11) and makes private code part of every release.

## Open questions

- Owner item 2: is the source repo public or private, and what is the release repo?
- Owner item 8: does the release use a second workflow, and what is the signing identity?
- Is the M0 exit requirement (item 2 recorded before M0 exit) or the M4 block the controlling date? The plan lists both; this ADR assumes the earlier date.

## Implementation

Checked 2026-12-02 by reading the tree (no git run).

**Status: not yet implemented (M4), and the owner decision is not recorded.**
- No release workflow: `.github/workflows/` holds only `ci.yml`.
- No allow-list check on the packaged tree: no `bin/`, no SEA config and no release script exist. The M4 check has not been started.
- No record of owner item 2 (source repo public or private, and the release repo) in the tree. The M0 exit requires it.
- The default in this ADR (same repo, no vendored private code) is consistent with the tree, which has no vendored or copied code from another repo.

**Blocking items:** owner items 2 and 8 (plan section 13); the allow-list step in M4; the cap change needed for a second release workflow (ADR-102).
