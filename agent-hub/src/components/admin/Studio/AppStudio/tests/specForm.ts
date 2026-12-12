/**
 * The simple form of a test and the test itself (server: appStudio/appTests/testSpec.mts): the
 * values a run starts with, what should be true afterwards, and the answers of the AI steps, as
 * rows a person fills in. The JSON view edits the same test; each row reads from it and writes
 * back to it: a row the person did not touch keeps its value exactly (a text stays text), and a part
 * the form does not show (a scope key it has no row for, an item that is no object) stays as it is.
 * Pure.
 */
import { TEST_OF_OP } from '@shared/expr/rules.mjs';
import { stepMeta } from '../flow/stepCatalog';
import type { ActionInfo } from './testsApi';

export type Spec = Record<string, unknown>;
export type InputWhere = 'form' | 'item' | 'params' | 'vars' | 'trigger';
/** `raw`: the value as the test holds it; kept while the shown text is not changed. */
export interface InputRow { where: InputWhere; name: string; value: string; raw?: unknown }
export interface ExpectRow { path: string; op: string; value: string; raw?: unknown }

export const INPUT_WHERE: readonly InputWhere[] = Object.freeze(['form', 'item', 'params', 'vars', 'trigger']);
export const OPS: readonly string[] = Object.freeze(Object.keys(TEST_OF_OP));
const UNARY = new Set(['isEmpty', 'isNotEmpty']);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A value as the form shows it: text as it is, anything else as JSON. Text that would read back as
 * something else ("1234", "true", "null") is shown in quotes, so it stays text when it is saved.
 */
export function shownValue(v: unknown): string {
    if (v === undefined) return '';
    if (typeof v !== 'string') return JSON.stringify(v);
    return typedValue(v) === v ? v : JSON.stringify(v);
}

/** A typed value back: a number, true, false, null, a list or an object when it reads as one; else the text. */
export function typedValue(text: string): unknown {
    const s = text.trim();
    if (s === '') return '';
    if (!/^[-\d[{"]|^(true|false|null)$/.test(s)) return text;
    try {
        return JSON.parse(s);
    } catch {
        // It only looked like JSON ("12 pieces", "{name}"): the person typed text, so text it is.
        return text;
    }
}

/** The value of a row: as the test held it while the person did not change its text, else what the text reads as. */
function valueOfRow(r: { value: string; raw?: unknown }): unknown {
    return 'raw' in r && shownValue(r.raw) === r.value ? r.raw : typedValue(r.value);
}

const isFormPart = (key: string, v: unknown): boolean => (INPUT_WHERE as readonly string[]).includes(key) && isObj(v);

export function inputsOf(spec: Spec): InputRow[] {
    const scope = isObj(spec.scope) ? spec.scope : {};
    const rows: InputRow[] = [];
    for (const where of INPUT_WHERE) {
        const part = scope[where];
        if (isObj(part)) for (const [name, v] of Object.entries(part)) rows.push({ where, name, value: shownValue(v), raw: v });
    }
    return rows;
}

/** The rows whose place and name an earlier row already has: the test can hold only one of them. */
export function duplicateInputs(rows: InputRow[]): Set<number> {
    const seen = new Set<string>();
    const out = new Set<number>();
    rows.forEach((r, i) => {
        const id = `${r.where}\u0000${r.name}`;
        if (seen.has(id)) out.add(i);
        seen.add(id);
    });
    return out;
}

/** A name for a new row that no row of that place has yet. */
export function freshInputName(rows: InputRow[], where: InputWhere): string {
    const used = new Set(rows.filter((r) => r.where === where).map((r) => r.name));
    let n = rows.length + 1;
    while (used.has(`value${n}`)) n += 1;
    return `value${n}`;
}

export function withInputs(spec: Spec, rows: InputRow[]): Spec {
    const old = isObj(spec.scope) ? spec.scope : {};
    // What the form has no row for stays: a scope key it does not show, an item that is no object.
    const scope: Record<string, unknown> = Object.fromEntries(Object.entries(old).filter(([k, v]) => !isFormPart(k, v)));
    for (const r of rows) {
        const part = (isObj(scope[r.where]) ? scope[r.where] : {}) as Record<string, unknown>;
        part[r.name] = valueOfRow(r);
        scope[r.where] = part;
    }
    return { ...spec, scope };
}

export function expectsOf(spec: Spec): ExpectRow[] {
    const list = Array.isArray(spec.expect) ? spec.expect : [];
    return list.filter(isObj).map((e) => ({ path: String(e.path ?? ''), op: String(e.op ?? 'is'), value: shownValue(e.value), raw: e.value }));
}

export function withExpects(spec: Spec, rows: ExpectRow[]): Spec {
    const expect = rows.map((r) => (UNARY.has(r.op) ? { path: r.path.trim(), op: r.op } : { path: r.path.trim(), op: r.op, value: valueOfRow(r) }));
    return { ...spec, expect };
}

export const isUnary = (op: string): boolean => UNARY.has(op);

export function mockOf(spec: Spec, path: string): string {
    return isObj(spec.mock) && Object.hasOwn(spec.mock, path) ? shownValue(spec.mock[path]) : '';
}

/** The answer of one step; an empty answer takes the step's mock out. */
export function withMock(spec: Spec, path: string, text: string): Spec {
    const mock = { ...(isObj(spec.mock) ? spec.mock : {}) };
    if (text.trim() === '') delete mock[path];
    else mock[path] = typedValue(text);
    return { ...spec, mock };
}

/** A test whose every expectation reads only whether the run ended well checks nothing else: it is no coverage. */
export function isSmoke(spec: Spec): boolean {
    const list = Array.isArray(spec.expect) ? spec.expect : [];
    return list.every((e) => isObj(e) && e.path === 'ok');
}

/** "steps[2]" → 3, the number a person counts the step by; null for another path. */
export function stepNumberOf(path: string): number | null {
    const m = /^steps\[(\d+)\]$/.exec(path);
    return m ? Number(m[1]) + 1 : null;
}

/** Columns every row has that are no field of its table: never part of the item a test stores. */
const SYSTEM_COLUMNS = new Set(['created_at', 'updated_at', 'created_by', 'updated_by', 'deleted_at', 'owner_id', 'version']);

/**
 * The row a run starts from (`item`): its id and the table's own fields (`fields`, the keys of the
 * table), else every column that is no system column. The form shows each as a row.
 */
export function withItem(spec: Spec, item: Record<string, unknown>, fields?: string[]): Spec {
    const scope = isObj(spec.scope) ? spec.scope : {};
    const keep = fields ? new Set(['id', ...fields]) : null;
    const own = Object.fromEntries(Object.entries(item).filter(([k]) => (keep ? keep.has(k) : !SYSTEM_COLUMNS.has(k))));
    return { ...spec, scope: { ...scope, item: own } };
}

/** Steps a test records as a write instead of doing it (server: mcpRunHost.mts captureStep). */
const WRITE_KINDS = new Set(['create_record', 'update_record', 'delete_record', 'upsert_record', 'transaction',
    'generate_file', 'fill_document', 'generate_presentation', 'redact_pdf', 'file_intake', 'generate_document', 'copy_document']);

/** What an action does that a test can check afterwards: it writes, it sends mail, it starts something else. */
interface ActionDoes { writes: boolean; sends: boolean; effects: boolean }

function actionDoes(action: Pick<ActionInfo, 'stepKinds' | 'mockable'> | undefined): ActionDoes {
    const kinds = action?.stepKinds ?? [];
    const mocked = new Set((action?.mockable ?? []).map((m) => m.kind));
    return {
        writes: kinds.some((k) => WRITE_KINDS.has(k)),
        sends: kinds.includes('send_email'),
        effects: kinds.some((k) => !WRITE_KINDS.has(k) && k !== 'send_email' && !mocked.has(k) && stepMeta(k).server === true),
    };
}

/**
 * What "What should be true afterwards" offers for this action: the run's own outcome, and what the
 * action does (rows it would write, mail it would send, other effects), then each step's answer.
 */
export function expectPaths(action: ActionInfo | undefined): string[] {
    const does = actionDoes(action);
    const out = ['ok', 'result'];
    if (does.writes) out.push('wouldWrite.count');
    if (does.sends) out.push('sent.count');
    if (does.effects) out.push('effects.count');
    out.push('stopped');
    for (const m of action?.mockable ?? []) {
        if (m.resultVar) out.push(`vars.${m.resultVar}`);
        if (stepNumberOf(m.path)) out.push(`${m.path}.result`);
    }
    return out;
}

/**
 * The example a new test of this action starts from: it ends without an error, and it does what
 * the action is for (writes at least one row, sends a mail, starts something), with an answer for
 * each AI text step so it runs at once. The person changes it to what the action must do.
 */
export function exampleSpec(action: ActionInfo | undefined, aiAnswer: string): Spec {
    const does = actionDoes(action);
    const expect: Array<Record<string, unknown>> = [{ path: 'ok', op: 'is', value: true }];
    if (does.writes) expect.push({ path: 'wouldWrite.count', op: 'gte', value: 1 });
    if (does.sends) expect.push({ path: 'sent.count', op: 'gte', value: 1 });
    if (does.effects && !does.writes && !does.sends) expect.push({ path: 'effects.count', op: 'gte', value: 1 });
    const mock: Record<string, unknown> = {};
    for (const m of action?.mockable ?? []) if (m.kind === 'ai_generate') mock[m.path] = aiAnswer;
    return { scope: {}, mock, expect };
}
