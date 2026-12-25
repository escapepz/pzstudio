---
name: wf-bugfix
description: Use when one pzstudio bug is to be fixed - a failing test, a wrong result, a crash, a regression, in the CLI (pzstudio-cli) or in the bundled VS Code extension. Not for a feature, a refactor or a documentation edit (wf-change), and not for several findings from a plan (wf-batch).
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-bugfix - fix one bug

One bug, one run, test-first, with the smallest diff that removes the root cause. The
CLI and the bundled extension share the engine, so a fix on one side is a change on
both: the blast radius is stated before the fix. A product fix lands on `42.22.0-dev`.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Orient. Run the session start of the common file; where there is no common
   file, append the start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`)
   to `.agents/wf-data/workflow-runs.ndjson`, which the first run creates. Read
   the report that named the bug when there is one (an audit report, an e2e
   owner report). Search the memory for earlier decisions
   (`hindsight_search_pages`). Create the worktree per the common file
   (`using-git-worktrees`).
2. Reproduce the bug with a failing test, and watch it fail. Find the root cause
   (`systematic-debugging`, or `investigate-first` when the cause is unclear).
3. A short plan in chat: the root cause, the blast radius across the CLI and the
   bundled extension, the files.
4. Fix test-first with the smallest diff (`test-driven-development`, `surgical-patch`).
   Run the targeted tests, then the verification matrix of the common file.
5. Review the diff (`ponytail-review`). Fix what it finds inside this bug's scope, or
   record the rest for the owner.
6. Handoff: the root cause, the fix, the test that pins it, what was left open.
7. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `bugfix`; schema in `.agents/skills/wf-evolve/SKILL.md`). Then deliver the handoff and
   stop.

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- Not reproduced after a bounded number of attempts (three by default): report the
  evidence gathered and ask.
- The fix needs a frozen contract changed (the project.json contract, the
  `pzstudio-cli/api` surface, a published command, flag or output format).
- The bug lives in another repository (a template repository, the testkit): report
  it with the evidence for that repository; nothing is changed there.
- The request is not one bug: it is a behavior change or a feature (`wf-change`), or
  several findings (`wf-batch`).

## Mandatory gates

- No fix before the root cause is known. A workaround, a retry or a longer timeout is
  not a fix.
- No fix before a failing test reproduces the bug, and that test stays in the suite.
- Product code is written test-first.
- The surrounding behavior is preserved: the existing tests stay green, the new tests
  are about this bug, and nothing else is refactored.
- The fix is one commit, so it can be reverted alone.
- The targeted tests pass, then the verification matrix is green, before the handoff.
- GUI-dependent proof runs in the VM only, never on the host.
- The diff is reviewed with `ponytail-review` before the handoff.
- The end line is written on every exit, a stop included.
<!-- /GUARDRAIL -->
