---
name: wf-evolve
description: Use when the owner asks for an audit of the pzstudio workflow run log, a score of how effective the `wf-` workflows are, or a proposal to tune one of them (a hotfix audit after a bad run, a routine tuning of one workflow, or a cross-workflow sweep). It runs only on the owner's request and writes one proposal file; it never changes a workflow in the same run. It also holds the run line schema that every `wf-` workflow writes.
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-evolve - audit the runs, propose a tuning

Strictly read-only, apart from one proposal file. The audit lives outside the
workflows on purpose: they stay thin, a normal run pays no audit tokens, and no
controller grades its own work inside the window that did the work. Every audit runs
when the owner says so, never on a timer: a weekly look at one or two runs overfits
the quirks of one task. The measures stay separate; there is no composite score.
The section "The run line" is reference material for every workflow, the schema
of the run log; it does not change that role.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there. Run the script
from the root of the main checkout.

## Triggers

The owner asks, and names one of these:

- Hotfix audit, after ONE run that ended `halted_budget` or `aborted`, had a
  guardrail near-miss, or cost more than twice the workflow's median.
- Routine tuning of one workflow, after 5 new runs under its current
  `workflow_sha`, or after one batch of at least 5 tasks (its ledger gives one
  sample per task).
- Cross-workflow sweep, about every 15 to 20 runs in total: shared cost, dead
  stages, overlapping skills.

After a hotfix trigger the controller of that run only names the trigger and
recommends the audit in its report. It does not start the audit.

## Stages

1. Run the session start of the common file; where there is no common file,
   append the start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`) to
   `.agents/wf-data/workflow-runs.ndjson`, which the first run creates. Then run
   `node .agents/skills/wf-evolve/scripts/summarize.mjs` over
   `.agents/wf-data/workflow-runs.ndjson` (the path is its only argument, and the
   default). Read the target workflow file and the change log
   `.agents/wf-data/workflow-changes.ndjson`.
2. Call `diagnosing-superpowers` only on the flagged runs, an outlier or an abort,
   never on a clean transcript. Hand it the run ids, their `transcript_ref` values
   and the measure that flagged them.
3. Write one proposal, `.agents/wf-data/proposals/<date>-<workflow>.md`, with the
   five sections below. `<workflow>` is the target's name; a sweep is named `sweep`.
4. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `evolve`; schema in the section The run line below). Deliver the proposal's path
   and the trigger, then stop. Nothing is applied.

## The five sections of a proposal

1. Target and baseline: the workflow, its `workflow_sha`, the runs analysed.
2. Evidence: the `run_id`s and the measure deltas. At least two runs, unless it is
   a hotfix.
3. A bounded diff: one or two local changes, and the file stays at 60 to 120 lines.
4. A guardrail attestation: no deletion or edit inside a fence; no stop rule or
   reviewer gate removed or made optional.
5. A falsifiable prediction: which measure should move, and which regression means
   rollback.

## What a proposal may never touch

- `.agents/wf-common.md`. It is outside every proposal.
- Inside a workflow file, everything between `<!-- GUARDRAIL: DO NOT RELAX -->` and
  `<!-- /GUARDRAIL -->`. A proposal may add a stop rule or make a gate stricter; it
  never deletes, weakens or makes one optional.
- Reviewer strictness and test gates. They are never changed in the same step as a
  workflow tuning: the ruler stays still while the thing is measured.
- An installed skill: never edited, merged or removed.

## After the proposal

- Approve. The owner approves, modifies or rejects the diff.
- Apply. A later turn, after the approval, never the audit's own run. Apply the
  diff; for a tracked workflow that is one commit on `42.22.0-dev`, for an overlay
  file a copy of the old file to `.agents/wf-data/archive/` first. Append one line
  to `.agents/wf-data/workflow-changes.ndjson`: `ts`, `workflow`, `old_sha`,
  `new_sha`, `commit`, `change_summary`, `target_measure`.
- Verify. Compare the next 3 to 5 runs under the new sha with the old baseline on
  the target measure, and check that the other four did not regress. A regression
  reverts the commit or restores the archived file, and that is logged too.

## The run line

Reference for every `wf-` workflow: the schema of the run log. Each workflow appends
two lines to `.agents/wf-data/workflow-runs.ndjson`, an append-only file with one
JSON object per line, and both lines carry the same `run_id`. The start line is
appended when the workflow begins, before any other work; where the common file
exists, its session start does that. The end line is appended by the last stage,
when the run ends. A start without an end is an `aborted` run. A stop-and-ask ends
the turn; when the owner's decision ends the run, the outcome is `escalated`.

Fields:

- `run_id`: `<yyyymmdd>-<hhmm>-<workflow>`, the same on both lines.
- `phase`: `start` or `end`.
- `ts`: ISO 8601 with the offset.
- `workflow`: `batch`, `e2e-sweep`, `release-prep`, `bugfix`, `change`, `audit`,
  `template-upgrade`, `evolve`.
- `workflow_sha`: the first 12 hex of the sha256 of the workflow file at run start.
  `common_sha`: the same for the common file `.agents/wf-common.md`; an empty string
  where there is no common file. The two identify the versions the run used.
- `track`: `feature`, `refactor`, `docs` or `chore` for `wf-change`; empty otherwise.
- `task`: at most 80 characters, what the run was about.
- `outcome`: `clean` (no review round, no stop rule), `reworked`, `escalated` (a
  stop rule was hit and the owner decided), `aborted`, `halted_budget`.
- `units_done`: 1 for a single run, tasks for a batch, legs passed for a sweep.
  `units_first_pass`: the units accepted with zero fix rounds.
- `commits`, `review_rounds`, `subagent_calls`: how many of each the run had.
- `stages_skipped`, `stop_rules_hit`, `skill_misfires`: arrays of names; empty on a
  clean run.
- `tokens_in`, `tokens_out`: tokens, not dollars, from `caveman-stats` when it is
  available, else null. Never estimated.
- `duration_min`: minutes between the two lines.
- `ledger_ref`, `transcript_ref`: pointers; nothing from them is inlined.
- `friction_note`: at most 120 characters, the one biggest stumble.

The two lines:

- Start line: `run_id`, `phase`, `ts`, `workflow`, `workflow_sha`, `common_sha`,
  `track`, `task`.
- End line: `run_id`, `phase`, `ts`, `outcome`, `units_done`, `units_first_pass`,
  `commits`, `review_rounds`, `stages_skipped`, `stop_rules_hit`, `skill_misfires`,
  `tokens_in`, `tokens_out`, `duration_min`, `subagent_calls`, `ledger_ref`,
  `transcript_ref`, `friction_note`.

One run, as an example:

```json
{"run_id":"20260105-0930-bugfix","phase":"start","ts":"2026-01-05T09:30:00+00:00","workflow":"bugfix","workflow_sha":"0b1f2c3d4e5a","common_sha":"6f7e8d9c0b1a","track":"","task":"what the run was about, at most 80 characters"}
{"run_id":"20260105-0930-bugfix","phase":"end","ts":"2026-01-05T10:00:00+00:00","outcome":"clean","units_done":1,"units_first_pass":1,"commits":1,"review_rounds":0,"stages_skipped":[],"stop_rules_hit":[],"skill_misfires":[],"tokens_in":null,"tokens_out":null,"duration_min":30,"subagent_calls":0,"ledger_ref":"<pointer>","transcript_ref":"<session id>","friction_note":""}
```

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- The owner has not asked for this audit: it does not start.
- The evidence is below the minimum, fewer than two runs and no hotfix trigger:
  report that and stop, without a proposal.
- The only useful change would touch `.agents/wf-common.md`, a fence, reviewer
  strictness, a test gate or an installed skill: report it as an owner decision; it
  is outside every proposal.
- A proposal is to be applied in the audit's own run: it waits for a later turn
  and the owner's approval of the exact diff.

## Mandatory gates

- The audit writes one proposal file and the run-log lines every workflow writes;
  nothing else.
- `diagnosing-superpowers` runs on flagged runs only, and keeps its own case files
  in its own workspace outside the repository; nothing of it is copied here.
- The proposal has all five sections; one missing, no proposal.
- Nothing is applied, committed or reverted in the audit's run.
- No proposal deletes, weakens or makes optional a stop rule, a gate or anything
  inside a fence.
<!-- /GUARDRAIL -->
