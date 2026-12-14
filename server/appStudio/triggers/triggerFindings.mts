/**
 * What the record triggers of an app's draft say about each other and about the actions they
 * start, before anything runs. Pure. Shown in the Tests view next to the tests, and read by the
 * test kind `trigger` (appTests/kinds/trigger.mts):
 *
 *   trigger_twice             two triggers that are on fire on the same change of the same table
 *                             (the same event): one change starts both actions
 *   trigger_writes_own_table  a trigger whose action (or an action it calls) writes the table the
 *                             trigger listens to, on an event it listens to: each run starts the
 *                             next, until the loop guard stops it
 *
 * Each finding names the table by its name and the actions by the names a person gave them (the
 * action's own name, else the label of the button that runs it); when one of them has none, it says
 * how many triggers there are instead. Never an id. As a key with values for the person's language
 * and as English text.
 */

import { createRequire } from 'node:module';
import { actionsOf, indexTables, isObject, walkSteps } from '../goLive/defWalk.mts';
import type { Obj } from '../goLive/defWalk.mts';
import { nameBook, placeName } from '../goLive/names.mts';
import type { NameBook } from '../goLive/names.mts';

const nodeRequire = createRequire(import.meta.url);

export type TriggerFinding = {
    code: 'trigger_twice' | 'trigger_writes_own_table';
    triggers: string[];
    tableId: string;
    event: string;
    key: string;
    values: Record<string, string>;
    text: string;
};

type RecordTrigger = { id: string; actionId: string; tableId: string; on: string[] };

/** The record triggers of the draft that would be armed (switched on, their action allowed to run unattended). */
export function recordTriggersOf(def: unknown): RecordTrigger[] {
    const sync = nodeRequire('./triggerSync.mts') as typeof import('./triggerSync.mts');
    const limits = (nodeRequire('./triggerLimits.mts') as typeof import('./triggerLimits.mts')).triggerLimits();
    return sync.armedTriggersOf(def, Date.now(), limits).filter((t) => t.kind === 'record').map((t) => {
        const cfg = t.config as Obj;
        return {
            id: t.triggerId, actionId: t.actionId,
            tableId: typeof cfg.tableId === 'string' ? cfg.tableId : '',
            on: Array.isArray(cfg.on) ? cfg.on.filter((e): e is string => typeof e === 'string') : [],
        };
    }).filter((t) => t.tableId);
}

const EVENT_OF: Record<string, string> = { create_record: 'create', update_record: 'update', delete_record: 'delete' };

/** The (table, event) pairs an action writes, through the actions it calls too. */
export function writesOf(def: unknown, actionId: string): Array<{ tableId: string; event: string }> {
    const actions = new Map(actionsOf(def));
    const out = new Map<string, { tableId: string; event: string }>();
    const seen = new Set<string>();
    const visit = (id: string): void => {
        if (seen.has(id) || !actions.has(id)) return;
        seen.add(id);
        walkSteps(actions.get(id), (step) => {
            const event = EVENT_OF[String(step.kind)];
            if (event && typeof step.tableId === 'string') out.set(`${step.tableId}:${event}`, { tableId: step.tableId, event });
            if (step.kind === 'call_action' && typeof step.actionId === 'string') visit(step.actionId);
        });
    };
    visit(actionId);
    return [...out.values()];
}


function tableNameOf(model: unknown, tableId: string): string {
    const t = indexTables(model).byRef.get(tableId);
    return t && typeof t.name === 'string' && t.name ? t.name : (t && typeof t.key === 'string' ? t.key : tableId);
}

const EVENT_WORD: Record<string, string> = { create: 'a new row', update: 'a changed row', delete: 'a removed row' };

/** Two or more triggers on the same change of the same table. */
function twice(book: NameBook, model: unknown, triggers: RecordTrigger[]): TriggerFinding[] {
    const groups = new Map<string, RecordTrigger[]>();
    for (const t of triggers) for (const e of t.on) groups.set(`${t.tableId}\n${e}`, [...(groups.get(`${t.tableId}\n${e}`) ?? []), t]);
    const out: TriggerFinding[] = [];
    for (const [k, list] of groups) {
        if (list.length < 2) continue;
        const [tableId, event] = k.split('\n');
        const named = list.map((t) => placeName('action', t.actionId, book));
        const table = tableNameOf(model, tableId);
        const base = { code: 'trigger_twice' as const, triggers: list.map((t) => t.id), tableId, event };
        if (named.every((n): n is string => !!n)) {
            const actions = named.join(', ');
            out.push({ ...base, key: `studio_tests.trigger_twice_${event}`, values: { table, actions }, text: `${list.length} triggers start on ${EVENT_WORD[event] ?? event} of "${table}": ${actions}. One change starts all of them.` });
        } else {
            out.push({ ...base, key: `studio_tests.trigger_twice_${event}_count`, values: { table, count: String(list.length) }, text: `${list.length} triggers start on ${EVENT_WORD[event] ?? event} of "${table}". One change starts all of them.` });
        }
    }
    return out;
}

/** Triggers whose action writes their own table on an event they listen to. */
function ownTable(def: unknown, book: NameBook, model: unknown, triggers: RecordTrigger[]): TriggerFinding[] {
    const out: TriggerFinding[] = [];
    for (const t of triggers) {
        const hit = writesOf(def, t.actionId).find((w) => w.tableId === t.tableId && t.on.includes(w.event));
        if (!hit) continue;
        const table = tableNameOf(model, t.tableId);
        const action = placeName('action', t.actionId, book);
        const base = { code: 'trigger_writes_own_table' as const, triggers: [t.id], tableId: t.tableId, event: hit.event };
        out.push(action
            ? { ...base, key: 'studio_tests.trigger_writes_own_table', values: { table, action }, text: `The trigger of "${action}" listens to "${table}" and its action writes that table again: each run starts the next.` }
            : { ...base, key: 'studio_tests.trigger_writes_own_table_unnamed', values: { table }, text: `A trigger listens to "${table}" and its action writes that table again: each run starts the next.` });
    }
    return out;
}

/** Every finding of the draft's record triggers; none for a draft without them. */
export function triggerFindings(def: unknown, model: unknown): TriggerFinding[] {
    if (!isObject(def)) return [];
    const triggers = recordTriggersOf(def);
    if (!triggers.length) return [];
    const book = nameBook(def, model);
    return [...twice(book, model, triggers), ...ownTable(def, book, model, triggers)];
}
