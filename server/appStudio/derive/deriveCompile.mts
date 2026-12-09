/**
 * A table's derive rules (deriveShape.mts) COMPILED ONCE and run over batches of rows.
 *
 *   const derive = compileDerive(table);                 // once per file, job or request
 *   const { rows, errors } = await derive.run(batch, io); // per batch of about a thousand rows
 *
 * WHAT A RUN DOES. Every target of the rules that run starts EMPTY for every row (a derived field
 * belongs to its rules: a value from an earlier run that no rule gives any more is cleared), then
 * the rules run in order, each over the whole batch, so a later rule reads an earlier rule's
 * result. A rule whose `when` does not hold for a row leaves that row as the earlier rules made
 * it. The result of a rule is cast to its target's type (deriveCast.mts). A rule whose source is
 * empty for a row gives nothing for it, not its `otherwise`: there is nothing to judge.
 *
 * NEVER THROWS FOR A ROW. A value that does not fit, a formula or code that fails on a row: the target
 * stays empty and the failure is counted (`errors`, per row and rule; `explain` keeps the sentence).
 *
 * A RULE THAT COULD NOT RUN FOR THE WHOLE BATCH (the sandbox refused the batch or had no slot,
 * the linked table refused the rows to make) says nothing about the rows: its targets keep what
 * the row came in with (a field the row did not bring stays out of it, so an update leaves the
 * stored value alone), every row is counted, and `failedRules` names the rule, so a backfill
 * stops instead of writing empty over stored values.
 *
 * The declarative kinds are deriveKinds.mts. PATTERNS are compiled once (shared/expr/regex.mjs compiledRegex) and kept by the rule, so large
 * tables never hit the engine's 256-entry cache per row. They run in shared/expr (RE2 on the server).
 *
 * A LIST OF CHOICES (a multiselect target). A regex rule gives every match of the first pattern
 * that matches, a keywords rule the value of every case that matches, a map rule with `splitBy`
 * the label of every code; the list is cast to the field's options (deriveCast.mts).
 *
 * `available` (optional) names the fields the writer supplies (the columns a file has): a rule
 * that reads another stored field is SKIPPED for that run and its target left alone, instead of
 * being emptied for every row of a file that simply lacks the column.
 *
 * A FORMULA RULE fills several targets from one object (deriveKinds.mts formulaFn): a key it does
 * not give leaves its target empty, a key that is not a target is not read, and an answer that is
 * not an object (but not nothing either) counts as a failure for the row.
 *
 * I/O is the caller's: `io.code` (deriveCodeSession.mts, one sandbox call per batch) and `io.link`
 * (deriveLinks.mts); without them a code rule counts an error per row, a link rule leaves it empty.
 */

import { compiledRegex } from '../../shared/expr/regex.mjs';
import { matchTest } from '../../shared/expr/regexExtract.mjs';
import { NO_FIT, casterFor, noFitReason, type Cast } from './deriveCast.mts';
import { exprFn, formulaFn, syncFn, textOf, type RowFn } from './deriveKinds.mts';
import {
    hasStoredColumn, isObject, rulesOf,
    type CodeRule, type DeriveField, type DeriveRule, type DeriveTable, type DeriveWhen, type LinkRule, type Obj,
} from './deriveShape.mts';

type Pred = (row: Obj) => boolean;

export type DeriveIo = {
    /** One result per row, in order: the object `derive(row)` returned, or { __error }. */
    code?: (rule: CodeRule, rows: Obj[]) => Promise<unknown[]>;
    /**
     * The id of the linked row per distinct value (a value it could not resolve is left out).
     * When it throws, the error may carry `found`: the ids it did resolve.
     */
    link?: (rule: LinkRule, values: string[]) => Promise<Map<string, string>>;
};

export type DeriveRun = {
    rows: Obj[];
    /** Failures, one per row and rule. */
    errors: number;
    /** Rules that could not run for the batch as a whole: their targets kept what the rows had. */
    failedRules: string[];
    /** With `explain`: the failures per row, as sentences that never hold a value of the row. */
    rowErrors: string[][] | null;
    /** The first failures of the batch (at most `keepFailures` of the run options): which row, rule and field, and why. */
    failures: DeriveFailure[];
};

/** One failure of a rule on a row: the row's index in the batch, the rule, the field it left empty (null: all of the rule's), and why. */
export type DeriveFailure = { row: number; rule: string; field: string | null; reason: string };

/** The longest reason a failure keeps (a code rule's own error text is cut there). */
const REASON_MAX = 160;

export type CompiledDerive = {
    /** The fields the rules that run write. */
    targets: string[];
    /** The stored fields the rules read (not the targets of earlier rules). */
    sources: string[];
    /** Rules left out of this run because a field they read is not supplied. */
    skipped: string[];
    hasCode: boolean;
    hasLink: boolean;
    run: (rows: Obj[], io?: DeriveIo, opts?: { explain?: boolean; keepFailures?: number }) => Promise<DeriveRun>;
};

type Target = { key: string; cast: (v: unknown) => Cast; reason: string };
type SyncStep = { kind: 'sync'; id: string; when: Pred | null; fn: RowFn; target: Target };
type CodeStep = { kind: 'code'; id: string; when: Pred | null; rule: CodeRule; targets: Target[] };
type LinkStep = { kind: 'link'; id: string; when: Pred | null; rule: LinkRule; target: Target };
/** A formula rule: one function of the row that gives an object with a value per target. */
type MultiStep = { kind: 'multi'; id: string; when: Pred | null; fn: RowFn; targets: Target[] };
type Step = SyncStep | CodeStep | LinkStep | MultiStep;

// ── when ────────────────────────────────────────────────────────────────────

const same = (a: unknown, b: unknown): boolean => String(a ?? '').trim() === String(b ?? '').trim();
const empty = (v: unknown): boolean => v === null || v === undefined || v === '';

function whenOf(when: DeriveWhen | undefined): Pred | null {
    if (!when) return null;
    const { field, op, value } = when;
    if (op === 'isNull') return (row) => empty(row[field]);
    if (op === 'isNotNull') return (row) => !empty(row[field]);
    if (op === 'eq') return (row) => !empty(row[field]) && same(row[field], value);
    if (op === 'neq') return (row) => empty(row[field]) || !same(row[field], value);
    if (op === 'in') {
        const set = new Set((Array.isArray(value) ? value : []).map((v) => String(v).trim()));
        return (row) => !empty(row[field]) && set.has(String(row[field]).trim());
    }
    const re = compiledRegex(value, 'i');
    return (row) => { const s = textOf(row[field]); return s !== null && matchTest(re, s); };
}

// ── Compile ─────────────────────────────────────────────────────────────────

type Built = { step: Step; reads: string[] };

function targetOf(key: string, fields: Map<string, DeriveField>): Target {
    const field = fields.get(key) || { key, type: 'text' };
    return { key, cast: casterFor(field), reason: noFitReason(field) };
}

function buildStep(rule: DeriveRule, fields: Map<string, DeriveField>, readable: string[]): Built {
    const when = whenOf(rule.when);
    const reads = [rule.from, rule.when?.field].filter((k): k is string => typeof k === 'string');
    if (rule.kind === 'code') return { step: { kind: 'code', id: rule.id, when, rule, targets: rule.targets.map((t) => targetOf(t, fields)) }, reads: [...reads, ...readable] };
    if (rule.kind === 'formula') {
        const { fn, readsRow } = formulaFn(rule);
        return { step: { kind: 'multi', id: rule.id, when, fn, targets: rule.targets.map((k) => targetOf(k, fields)) }, reads: readsRow ? [...reads, ...readable] : reads };
    }
    const target = targetOf(rule.target, fields);
    if (rule.kind === 'link') return { step: { kind: 'link', id: rule.id, when, rule, target }, reads };
    if (rule.kind === 'expr') {
        const { fn, refs } = exprFn(rule.expr);
        return { step: { kind: 'sync', id: rule.id, when, fn, target }, reads: [...reads, ...(refs.includes('row') ? readable : refs.filter((r) => fields.has(r)))] };
    }
    const field = fields.get(rule.target) || { key: rule.target, type: 'text' };
    return { step: { kind: 'sync', id: rule.id, when, fn: syncFn(rule, field), target }, reads };
}

const stepTargets = (s: Step): string[] => (s.kind === 'code' || s.kind === 'multi' ? s.targets.map((t) => t.key) : [s.target.key]);

/** The steps that run, in order: a rule reading a stored field the writer does not supply is left out. */
function planSteps(built: Built[], available: Set<string> | null): { steps: Step[]; skipped: string[]; sources: string[] } {
    const steps: Step[] = [];
    const skipped: string[] = [];
    const filled = new Set<string>();
    const sources = new Set<string>();
    for (const { step, reads } of built) {
        const stored = reads.filter((k) => !filled.has(k));
        // A code rule gets whatever the row has; only its `when` field can be missing.
        const needed = step.kind === 'code' ? stored.filter((k) => k === step.rule.when?.field || k === step.rule.from) : stored;
        if (available && needed.some((k) => !available.has(k))) { skipped.push(step.id); continue; }
        steps.push(step);
        for (const k of stored) sources.add(k);
        for (const k of stepTargets(step)) filled.add(k);
    }
    return { steps, skipped, sources: [...sources] };
}

// ── Run ─────────────────────────────────────────────────────────────────────

type Report = { errors: number; rowErrors: string[][] | null; failedRules: string[]; input: Obj[]; failures: DeriveFailure[]; keepFailures: number };

/** Rule `id` failed on row `i` (for `field`, or null: every field of the rule). */
function fail(report: Report, i: number, id: string, reason: string, field: string | null = null): void {
    report.errors += 1;
    if (report.rowErrors) report.rowErrors[i].push(`${id}: ${reason}`);
    if (report.failures.length < report.keepFailures) report.failures.push({ row: i, rule: id, field, reason: reason.slice(0, REASON_MAX) });
}

/** A rule that did not run for the batch: row `i`'s targets as the row came in (absent stays absent). */
function keepAsCame(rows: Obj[], i: number, keys: string[], report: Report): void {
    const came = report.input[i];
    for (const k of keys) {
        if (Object.hasOwn(came, k)) rows[i][k] = came[k];
        else delete rows[i][k];
    }
}

function put(row: Obj, i: number, target: Target, value: unknown, ctx: { id: string; report: Report }): void {
    const cast = target.cast(value);
    if (cast === NO_FIT) { row[target.key] = null; fail(ctx.report, i, ctx.id, target.reason, target.key); return; }
    row[target.key] = cast;
}

function runSync(step: SyncStep, rows: Obj[], report: Report): void {
    const ctx = { id: step.id, report };
    for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (step.when && !step.when(row)) continue;
        let value: unknown;
        try { value = step.fn(row); } catch { row[step.target.key] = null; fail(report, i, step.id, 'the rule could not be worked out for this row', step.target.key); continue; }
        put(row, i, step.target, value, ctx);
    }
}

const NOT_AN_OBJECT = 'the formula did not give an object with a value per field';
const NOT_WORKED_OUT = 'the rule could not be worked out for this row';

/** Every target of a formula step empty for row `row`. */
function clearAll(row: Obj, targets: Target[]): void {
    for (const one of targets) row[one.key] = null;
}

function runMulti(step: MultiStep, rows: Obj[], report: Report): void {
    const ctx = { id: step.id, report };
    for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (step.when && !step.when(row)) continue;
        let res: unknown;
        try { res = step.fn(row); } catch { res = undefined; }
        if (res === null) { clearAll(row, step.targets); continue; }
        if (!isObject(res)) {
            clearAll(row, step.targets);
            fail(report, i, step.id, res === undefined ? NOT_WORKED_OUT : NOT_AN_OBJECT);
            continue;
        }
        for (const one of step.targets) put(row, i, one, Object.hasOwn(res, one.key) ? res[one.key] : null, ctx);
    }
}

const CODE_UNAVAILABLE = 'code rules cannot run here';

/** Why a row of a code rule has no result of its own. */
function codeFailure(res: unknown): string {
    return isObject(res) ? `the code failed: ${String(res.__error).slice(0, 200)}` : 'the code returned no object';
}

/** The rows of a code rule whose batch did not run: counted, and (when the sandbox refused it) left as they came. */
function codeNotRun(step: CodeStep, rows: Obj[], picked: number[], report: Report, refused: string | null): void {
    const keys = step.targets.map((t) => t.key);
    for (const i of picked) {
        if (refused === null) for (const k of keys) rows[i][k] = null;
        else keepAsCame(rows, i, keys, report);
        fail(report, i, step.id, refused ?? CODE_UNAVAILABLE);
    }
    if (refused !== null) report.failedRules.push(step.id);
}

async function runCode(step: CodeStep, rows: Obj[], io: DeriveIo, report: Report): Promise<void> {
    const picked: number[] = [];
    for (let i = 0; i < rows.length; i += 1) if (!step.when || step.when(rows[i])) picked.push(i);
    if (!picked.length) return;
    if (!io.code) { codeNotRun(step, rows, picked, report, null); return; }
    let results: unknown[];
    try { results = await io.code(step.rule, picked.map((i) => rows[i])); } catch (e) {
        codeNotRun(step, rows, picked, report, `the code could not run: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`);
        return;
    }
    const ctx = { id: step.id, report };
    picked.forEach((i, at) => {
        const res = results[at];
        if (!isObject(res) || typeof res.__error === 'string') {
            for (const t of step.targets) rows[i][t.key] = null;
            fail(report, i, step.id, codeFailure(res));
            return;
        }
        for (const t of step.targets) put(rows[i], i, t, res[t.key], ctx);
    });
}

/** The ids of `values`, and whether the resolver failed (then: the ids it did find, which keep their link). */
async function linkIds(link: NonNullable<DeriveIo['link']>, rule: LinkRule, values: string[]): Promise<{ ids: Map<string, string>; failed: boolean }> {
    try { return { ids: await link(rule, values), failed: false }; } catch (e) {
        const found = (e as { found?: unknown } | null)?.found;
        return { ids: found instanceof Map ? (found as Map<string, string>) : new Map<string, string>(), failed: true };
    }
}

async function runLink(step: LinkStep, rows: Obj[], io: DeriveIo, report: Report): Promise<void> {
    if (!io.link) return;
    const wanted = new Map<number, string>();
    for (let i = 0; i < rows.length; i += 1) {
        if (step.when && !step.when(rows[i])) continue;
        const text = textOf(rows[i][step.rule.from])?.trim();
        if (text) wanted.set(i, text);
        else rows[i][step.target.key] = null;
    }
    if (!wanted.size) return;
    const { ids, failed } = await linkIds(io.link, step.rule, [...new Set(wanted.values())]);
    const key = step.target.key;
    for (const [i, text] of wanted) {
        const id = ids.get(text);
        if (id !== undefined) { rows[i][key] = id; continue; }
        if (failed) keepAsCame(rows, i, [key], report);
        else rows[i][key] = null;
        if (failed || step.rule.create !== false) fail(report, i, step.id, 'the linked row could not be found or made', key);
    }
    if (failed) report.failedRules.push(step.id);
}
/**
 * The stored fields of `table` one rule reads: its source, its `when` field, the fields an
 * expression names (every field when it reads the whole row), the whole row for a code rule.
 */
export function ruleReads(rule: DeriveRule, table: DeriveTable): string[] {
    const fields = new Map((table.fields || []).map((f) => [f.key, f]));
    const readable = (table.fields || []).filter((f) => hasStoredColumn(f) && f.type !== 'json' && f.type !== 'file').map((f) => f.key);
    return [...new Set(buildStep(rule, fields, readable).reads)].filter((k) => fields.has(k));
}

/** Compile `rules` (default: the table's own) for one run. Throws on rules the validator refuses. */
export function compileDerive(table: DeriveTable, opts: { rules?: DeriveRule[]; available?: Iterable<string> | null } = {}): CompiledDerive {
    const rules = opts.rules || rulesOf(table);
    const fields = new Map((table.fields || []).map((f) => [f.key, f]));
    const readable = (table.fields || []).filter((f) => hasStoredColumn(f) && f.type !== 'json' && f.type !== 'file').map((f) => f.key);
    const built = rules.map((rule) => buildStep(rule, fields, readable));
    const { steps, skipped, sources } = planSteps(built, opts.available ? new Set(opts.available) : null);
    const targets = [...new Set(steps.flatMap(stepTargets))];
    const run = async (input: Obj[], io: DeriveIo = {}, runOpts: { explain?: boolean; keepFailures?: number } = {}): Promise<DeriveRun> => {
        const rows = input.map((r) => { const o: Obj = { ...r }; for (const t of targets) o[t] = null; return o; });
        const report: Report = {
            errors: 0, rowErrors: runOpts.explain ? rows.map(() => []) : null, failedRules: [], input,
            failures: [], keepFailures: Math.max(0, runOpts.keepFailures ?? 0),
        };
        for (const step of steps) {
            if (step.kind === 'sync') runSync(step, rows, report);
            else if (step.kind === 'multi') runMulti(step, rows, report);
            else if (step.kind === 'code') await runCode(step, rows, io, report);
            else await runLink(step, rows, io, report);
        }
        return { rows, errors: report.errors, rowErrors: report.rowErrors, failedRules: report.failedRules, failures: report.failures };
    };
    return {
        targets, skipped, run,
        sources: sources.filter((k) => fields.has(k)),
        hasCode: steps.some((s) => s.kind === 'code'),
        hasLink: steps.some((s) => s.kind === 'link'),
    };
}
