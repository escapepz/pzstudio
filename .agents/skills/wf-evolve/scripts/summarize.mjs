// Summarizes the pzstudio workflow run log: NDJSON with one start line and one
// end line per run. A start without an end counts as aborted.
// Usage: node summarize.mjs [<path to workflow-runs.ndjson>]

import { readFileSync } from 'node:fs';

const DEFAULT_PATH = '.agents/wf-data/workflow-runs.ndjson';
const USAGE = `Usage: node summarize.mjs [${DEFAULT_PATH}]`;
const OUTCOMES = ['clean', 'reworked', 'escalated', 'aborted', 'halted_budget'];

const num = (record, field) =>
    Number.isFinite(record[field]) ? record[field] : null;
const fmt = (value) => (value === null ? 'n/a' : Math.round(value * 100) / 100);
const pct = (part, whole) => Math.round((100 * part) / whole) + '%';
const share = (part, whole, unit) =>
    whole ? `${pct(part, whole)} (${part} of ${whole} ${unit}s)` : 'n/a';
const spread = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    if (!sorted.length) return 'n/a';
    const median =
        sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return `median ${fmt(median)}, max ${fmt(sorted.at(-1))}`;
};
const tokensOf = ({ tokens_in: input, tokens_out: output }) =>
    Number.isFinite(input) && Number.isFinite(output) ? input + output : null;

function summarizeGroup(key, runs) {
    const [workflow, sha] = JSON.parse(key);
    const ended = runs.filter((v) => v.phase === 'end');
    const n = ended.length;
    const sum = (field) =>
        ended.reduce((total, v) => total + (num(v, field) ?? 0), 0);
    const count = (test) => ended.filter(test).length;
    const tally = (outcome) => runs.filter((v) => v.outcome === outcome).length;
    const ratios = (pick) =>
        ended
            .filter((v) => num(v, 'units_done') > 0 && pick(v) !== null)
            .map((v) => pick(v) / num(v, 'units_done'));
    const units = sum('units_done');
    const out = (label, value) => console.log(`${label}: ${value}`);
    const rounds = ended.map((v) => num(v, 'review_rounds') ?? 0);
    const clean = ended.filter((v, i) => v.outcome === 'clean' && !rounds[i]);
    const adherent = count(
        (v) => !v.stages_skipped?.length && !v.skill_misfires?.length,
    );
    const first =
        workflow === 'batch'
            ? [sum('units_first_pass'), units, 'unit']
            : [clean.length, n, 'run'];
    const minutes = ratios((v) => num(v, 'duration_min'));
    const tokens = ratios(tokensOf);
    const cost =
        count((v) => tokensOf(v) === null) < n
            ? `tokens per unit: ${spread(tokens)}`
            : `minutes per unit (duration fallback): ${spread(minutes)}`;
    const rescue = ['aborted', 'halted_budget', 'escalated'].map(tally);
    console.log(`\n== ${workflow}  workflow_sha ${sha}`);
    out('runs', `started ${runs.length}, ended ${n}`);
    out('ended by outcome', OUTCOMES.map((o) => `${o} ${tally(o)}`).join(', '));
    out('first-pass acceptance', share(...first));
    out('cost per accepted unit', n ? cost : 'n/a');
    out('rework depth (review_rounds)', spread(rounds));
    out('adherence', share(adherent, n, 'run'));
    const abortedAndRescued = rescue.reduce((a, b) => a + b);
    out('abort and rescue', abortedAndRescued);
    if (workflow === 'batch' || workflow === 'change') {
        const calls = units ? sum('subagent_calls') / units : null;
        out('subagent_calls per unit', fmt(calls));
    }
}

function run(path) {
    let text;
    try {
        text = readFileSync(path, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') {
            console.log('no runs yet');
        } else {
            console.error(USAGE, error.message);
        }
        return error.code === 'ENOENT' ? 0 : 2;
    }
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    const records = lines.map((line) => {
        try {
            return JSON.parse(line);
        } catch {
            return null;
        }
    });
    const ofPhase = (phase) =>
        records.filter(
            (r) => typeof r?.run_id === 'string' && r.phase === phase,
        );
    const starts = ofPhase('start');
    const ends = new Map(ofPhase('end').map((r) => [r.run_id, r]));
    const groups = new Map();
    let skipped = lines.length - starts.length;
    for (const start of starts) {
        const end = ends.get(start.run_id);
        const key = JSON.stringify([start.workflow, start.workflow_sha]);
        const view = {
            ...end,
            outcome: OUTCOMES.includes(end?.outcome) ? end.outcome : 'aborted',
        };
        if (end) skipped -= 1;
        groups.set(key, [...(groups.get(key) ?? []), view]);
    }
    if (starts.length === 0) console.log('no runs yet');
    const note = `lines skipped (blank, invalid, or an orphan end): ${skipped}`;
    if (skipped) console.log(note);
    for (const [key, runs] of groups) summarizeGroup(key, runs);
    return 0;
}

const [path, extra] = process.argv.slice(2);
const bad = extra !== undefined || path?.startsWith('-');
if (bad) console.error(USAGE);
process.exitCode = bad ? 2 : run(path ?? DEFAULT_PATH);
