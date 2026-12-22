/**
 * The test kind `trigger`: one record trigger of the app, tested by a write in the app's test twin
 * (goLive/twin.mts). The spec is { write, expect, as?, given? }:
 *   write   { table, event: create | update | delete, values?, row? } the change the test makes:
 *           a new row with `values`, or the row of the test data named `row` changed (`values`) or
 *           removed; made by a write of its own, as the test's persona (or the twin's own owner)
 *   expect  the expectations; `fired` is how often THIS trigger would start (a number), `firedAll`
 *           every trigger the write would start ({ count, items }), `rows.<table>` the twin's rows
 * A trigger in a test is `capture` (triggers/triggerKinds.mts): it counts, it never runs its action
 * and nothing reaches the outbox. A trigger test needs the twin: without one it is an error.
 */

import { isDeepStrictEqual } from 'node:util';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { normaliseTestSpec, unknownKeyProblem } from '../testSpec.mts';
import type { CheckedTest } from '../testSpec.mts';
import { onlyChecksOk } from '../coverage.mts';
import { findTable } from '../../goLive/fixtures.mts';
import { readTriggers } from '../../triggers/triggerSpec.mts';
import { reportBase, runPlanned, staleReport } from './action.mts';
import type { Obj, TestKind, TestReport } from '../testTypes.mts';
import type { OutcomeView } from '../../sequenceWalk.mts';

/** The action of the test's own write: it is no action of the app. */
export const WRITE_ACTION = '__test_write';
const EVENTS = ['create', 'update', 'delete'];
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const TRIGGER_SPEC_KEYS: readonly string[] = Object.freeze(['write', 'expect', 'as', 'given']);

type Write = { table: string; event: string; values?: Obj; row?: string };

const triggerOf = (def: unknown, id: string): Obj | null => readTriggers(def).find((t) => t.id === id && t.kind === 'record') as Obj | undefined ?? null;
const triggerIdOf = (target: Obj): string => (typeof target.triggerId === 'string' ? target.triggerId : '');

function readWrite(raw: unknown): Write | { error: string } {
    const bad = { error: 'write is the change the test makes: { table, event: create | update | delete, values?, row? } (row: the name of a row of the test data).' };
    if (!isObject(raw) || typeof raw.table !== 'string' || !raw.table || typeof raw.event !== 'string' || !EVENTS.includes(raw.event)) return bad;
    const extra = unknownKeyProblem(raw, ['table', 'event', 'row', 'values'], 'write');
    if (extra) return extra;
    if (raw.values !== undefined && !isObject(raw.values)) return bad;
    if (raw.event !== 'create' && (typeof raw.row !== 'string' || !KEY_RE.test(raw.row))) return { error: 'A change or a removal names the row of the test data it is about (write.row).' };
    return { table: raw.table, event: String(raw.event), ...(isObject(raw.values) ? { values: raw.values } : {}), ...(typeof raw.row === 'string' ? { row: raw.row } : {}) };
}

const lit = (value: unknown): Obj => ({ kind: 'static', value });

/** The action of the write, on the table id `tableId`. */
function writeAction(w: Write, tableId: string): Obj {
    const values = Object.fromEntries(Object.entries(w.values ?? {}).map(([k, v]) => [k, lit(v)]));
    const recordId = { kind: 'formula', expr: 'item.id' };
    const step = w.event === 'create' ? { kind: 'create_record', tableId, values }
        : w.event === 'update' ? { kind: 'update_record', tableId, recordId, values }
            : { kind: 'delete_record', tableId, recordId };
    return { kind: 'sequence', name: 'The test\'s write', steps: [step] };
}

/** The spec as the action kind checks it, the write as its one step (the table as given until the run). */
function checkAgainst(def: Obj, args: Obj, w: Write, tableId: string): CheckedTest | { error: string; _fixHint?: string } {
    const scope = w.row ? { item: { $ref: `${w.table}.${w.row}` } } : {};
    return normaliseTestSpec({ name: args.name, scope, mock: {}, expect: args.expect, as: args.as, given: args.given }, writeAction(w, tableId), WRITE_ACTION, { resolveCallee: () => null });
}

function check(def: Obj, target: Obj, args: Obj) {
    const id = triggerIdOf(target);
    if (!triggerOf(def, id)) return { error: `The app has no record trigger "${id}".`, _fixHint: 'Point the test at a record trigger of the app, or ask a person to remove it in the Tests tab.' };
    const w = readWrite(args.write);
    if ('error' in w) return w;
    const checked = checkAgainst(def, args, w, w.table);
    if ('error' in checked) return checked;
    const { scope: _scope, mock: _mock, ...rest } = checked.spec;
    return { name: checked.name, spec: { ...rest, write: w }, mockPaths: [], hints: [] };
}

/** The outcome as a trigger test reads it: `fired` this trigger's count, `firedAll` every trigger's. */
function viewFor(triggerId: string): (view: OutcomeView) => OutcomeView {
    return (view) => {
        const all = view.fired ?? { count: 0, items: [] };
        const mine = all.items.filter((i) => i.triggerId === triggerId).length;
        return { ...view, fired: mine as unknown as OutcomeView['fired'], firedAll: all } as OutcomeView;
    };
}

async function run(c: Parameters<TestKind['run']>[0], t: Parameters<TestKind['run']>[1]): Promise<TestReport> {
    const smoke = onlyChecksOk(t.spec.expect);
    const triggerId = triggerIdOf(t.target);
    const w = readWrite(t.spec.write);
    if (!triggerOf(c.target.def, triggerId) || 'error' in w) return staleReport(t, smoke, { error: 'error' in w ? w.error : `the app has no record trigger "${triggerId}".` });
    if (!c.twin) return { ...reportBase(t, smoke), status: 'error', code: 'needs_twin', ms: 0, failures: [], error: 'A trigger test runs in the test copy of the app, which this server does not have.' };
    const table = findTable(c.target.model, w.table);
    if (!table) return staleReport(t, smoke, { error: `the app has no table "${w.table}".` });
    const def = { ...c.target.def, actions: { ...(isObject(c.target.def.actions) ? c.target.def.actions : {}), [WRITE_ACTION]: writeAction(w, table.id) } };
    const checked = checkAgainst(def, { name: t.name, ...t.spec }, w, table.id);
    if ('error' in checked) return staleReport(t, smoke, checked);
    const as = typeof checked.spec.as === 'string' ? { persona: checked.spec.as.slice('persona:'.length) } : null;
    return runPlanned(c, t, checked.spec, { actionId: WRITE_ACTION, def, as, gate: 'none', view: viewFor(triggerId) });
}

export const triggerTestKind: TestKind = {
    kind: 'trigger',
    specKeys: TRIGGER_SPEC_KEYS,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const id = typeof target.triggerId === 'string' ? target.triggerId : '';
        if (!ID_RE.test(id)) return { error: 'A trigger test needs the id of a record trigger of the app (target: { triggerId }).' };
        return { target: { triggerId: id }, targetKey: id };
    },
    describe(target, def) {
        const trigger = triggerOf(def, triggerIdOf(target));
        const actions = isObject(def.actions) ? def.actions : {};
        const action = trigger && typeof trigger.actionId === 'string' && isObject(actions[trigger.actionId]) ? actions[trigger.actionId] as Obj : null;
        const name = action && typeof action.name === 'string' && action.name.trim() ? action.name.trim() : '';
        return name
            ? { text: `The trigger of "${name}"`, key: 'studio_tests.label_trigger_named', values: { name } }
            : { text: 'A trigger', key: 'studio_tests.label_trigger', values: {} as Record<string, string> };
    },
    check,
    isSmoke: (spec) => onlyChecksOk(spec.expect),
    expectations: (spec) => (Array.isArray(spec.expect) ? spec.expect.filter(isObject).map((e) => ({ path: String(e.path), op: String(e.op), ...(Object.hasOwn(e, 'value') ? { value: e.value } : {}) })) : []),
    changedParts(_def, _target, saved, next) {
        const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a ?? null, b ?? null);
        return ['write', 'as', 'given'].filter((k) => !same(saved[k], next[k]));
    },
    run,
};
