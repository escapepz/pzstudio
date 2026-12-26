---
name: wf-release-prep
description: Use when the owner asks to prepare a pzstudio release - a `-next.<timestamp>` staging build on the dev line, or a graduation of that line to stable. The agent prepares, packs, smokes and hands over the exact commands; the push, the tag, the pull request and every publish stay with the owner. Not for the e2e sweep that gates a release (wf-e2e-sweep) and not for a change to the product.
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-release-prep - prepare a release

A router. The rulebook is `docs/releases/RELEASE.md`: the exact steps, commands and
checks for a CLI release with the matching extension release, and for the graduation to
stable. This file names it and adds only the agent-side gates. Where the two disagree on
a step, the rulebook wins; the gates and stop rules in this file always win.

Releases are prepared on the dev line, in its worktree
`../pzstudio.worktrees/42.22.0-dev`. Every release publishes a pre-release first;
graduating to stable is a separate, deliberate step behind the owner's manual test of
the pre-release: a run prepares one of the two, never both.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Gate check. The e2e result stands under the sweep-count policy (the owner decides
   how many sweeps), and the verification matrix of the common file is green. Run the
   session start of the common file; where there is no common file, append the
   start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`) to
   `.agents/wf-data/workflow-runs.ndjson`, which the first run creates.
2. The release delta as a short plan (`writing-plans`): staging, with a
   `-next.<timestamp>` publish version on the dev line, or graduation, with one pull
   request `42.22.0-dev` to `main` that the owner merges with a merge commit.
3. Version stamp and changelogs per the rulebook; pack, smoke 38/38, golden check,
   restore. The pack follows the green CI of the line the owner pushed: a graduation
   hands the bump commit over for the push first and packs in a second run (Graduation
   run, steps 1-3).
4. Handoff prepared: the exact push, tag, pull request and publish commands, each with
   the artifact paths it needs (`verify-and-stop`, `verification-before-completion`).
5. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `release-prep`; schema in `.agents/skills/wf-evolve/SKILL.md`). Then deliver the handoff
   and stop.

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- The e2e result is missing, or the product changed after the sweep that produced it.
- The owner has not said how many sweeps this release needs.
- The verification matrix is not green, and the fix is not part of the preparation.
- A smoke or the golden check fails and the fix changes the product: show the owner
  the defect before it is fixed.
- A graduation is requested and the owner's manual test of the pre-release has not
  happened.
- Both the pre-release and the graduation are requested in one pass: they are separate
  runs with separate handoffs.
- A version name is already taken on the registry or on the marketplace.

## Mandatory gates

- Nothing is stamped before the gate check passes: the e2e result under the
  sweep-count policy, the verification matrix green.
- The agent never pushes, tags, acts on a pull request or publishes. It stops at the
  artifact and the exact commands.
- The registry and the marketplace are read only; nothing is published to test a
  version name.
- The temporary stamp is never committed; the working tree is clean at the end of
  the run.
- A release's fix loop is capped at three in all, across the pre-release and the
  graduation (owner rule 2026-12-26): every hand-off states the count and the next run
  continues it. Past the third loop, the findings still open are written into the
  `Known issues` section of the cycle's release note and the hand-off lists them; that
  entry takes the push, the green CI and the pack once more before the merge and is not
  a loop. The agent starts no fourth loop, and a defect it dug up on its own goes into
  that section instead of into a loop.
- The handoff lists every command the owner runs, exactly as it is to be typed.
- The end line is written on every exit, a stop included.
<!-- /GUARDRAIL -->
