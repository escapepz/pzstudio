---
name: wf-audit
description: Use when the owner asks for a review of the current pzstudio code with nothing changed - a structure review of a diff or a commit range, an audit of the whole repository, a security scan, or a comment audit - and wants a ranked list to pick from. Not for fixing anything; a picked item becomes a task of wf-bugfix or wf-batch.
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-audit - review the current code, change nothing

Read-only. The output is a ranked list for the owner to pick from. A picked item
becomes a task of `wf-batch` or `wf-bugfix`; accepted KILL lines of a comment audit
become the chore track of `wf-change`. Nothing is fixed here.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Scope. Run the session start of the common file; where there is no common
   file, append the start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`)
   to `.agents/wf-data/workflow-runs.ndjson`, which the first run creates. The
   owner names one of four scopes, and each has its own skill:
   - a diff or a commit range: `ponytail-review`;
   - the whole repository: `ponytail-audit`;
   - security: `repo-security-audit`;
   - comments: the report-only pass of `no-comments-unify`, its Step 0 subagent mode.
     One subagent is briefed with Steps 1 to 5 and reports only, one line per comment
     unit (KILL, KEEP, FLAG, SUPPRESSION, OFFER). The controller checks the lines
     against the keep clauses and applies none of them.
2. A cheap map first (`ast-grep-outline`, `caveman-explore`), before the heavy reads.
3. The report: Must fix, Should fix, Nice to have; each item with its file and line, a
   concrete case that shows it, and the fix; a verdict; what was not checked. The
   items are numbered across the groups, so the owner can pick by number. A comment
   audit leads with its counts by kind; the findings that are not comment faults go
   into the ranked list.
4. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `audit`; `units_done` is the items reported;
   schema in `.agents/skills/wf-evolve/SKILL.md`). Then deliver the report and stop.

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- The code to review is not named (a diff, a commit range, a package, or the whole
  repository): ask before the first read.
- The report is asked to be applied as a fix list in the same run: it is not; the
  owner picks first.
- Another repository is to be audited (a template repository): it is read-only there
  too, and the owner names it first.

## Mandatory gates

- Nothing is edited in the reviewed code: no source file, no test, no config, no
  branch, no commit.
- Only read-only commands run for the audit.
- Every finding carries its file, its line and a concrete case. No case, no finding.
- A recorded decision (a waiver, a shortcut that names its limit) is reported as a
  decision, not as a finding.
- The report states what was not checked.
- In a comment audit, Step 6 of `no-comments-unify` never runs: its lines are
  reported, never applied.
- The end line is written on every exit, a stop included.
<!-- /GUARDRAIL -->
