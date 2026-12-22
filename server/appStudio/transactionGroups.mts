/** A grouped submission expands a fixed set of record templates on the server.
 * A caller may supply rows, never step definitions or table names. */
import { createRequire } from 'node:module';
import { isInputName } from './codeStepRules.mts';

type Obj = Record<string, unknown>;
export type RowOperation = { child: Obj; position: number; index?: number; item?: Obj; aliases?: Obj };
const nodeRequire = createRequire(import.meta.url);
const MAX_ITEMS: number = nodeRequire('./componentSpecs/limits').LIMITS.MAX_ACTION_LOOP_ITERATIONS;
// A short template can repeat a large input for every row. Bound the total expanded parameters.
export const MAX_GROUP_BYTES = 4 * 1024 * 1024;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const envelope = (s: Obj) => s.guard !== undefined || s.retry !== undefined || s.onError !== undefined;
const singleWrite = (s: Obj) => (s.kind === 'create_record' || s.kind === 'update_record') && s.filter == null && !envelope(s);

export function isRowSubmission(step: unknown): boolean {
    return object(step) && step.kind === 'transaction' && step.groupRows === true;
}

export function groupTemplate(step: Obj): Obj | null {
    if (step.kind !== 'loop' || !Array.isArray(step.steps) || step.steps.length !== 1) return null;
    const template = step.steps[0];
    return object(template) && singleWrite(template) && template.resultVar === undefined ? template : null;
}

function safeNames(group: Obj): boolean {
    const names = [group.itemVar, group.indexVar].filter(v => v !== undefined && v !== '');
    return new Set(names).size === names.length && names.every(v =>
        typeof v === 'string' && isInputName(v) && !Object.hasOwn(Object.prototype, v));
}

function loopError(group: Obj): string | null {
    if (!groupTemplate(group) || envelope(group) || group.resultVar !== undefined || !safeNames(group)) {
        return 'Each loop needs one create_record or update_record by ID without a result variable, guard, retry or error handler.';
    }
    const source = group.source;
    if (!object(source) || !['formula', 'static', 'field'].includes(String(source.kind))) {
        return 'Supply the prepared list of rows from a form, formula or static value.';
    }
    const cap = group.maxIterations ?? MAX_ITEMS;
    if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1 || cap > MAX_ITEMS) return 'Use the normal loop limit for each group.';
    return null;
}

/** The final write is the submission status. Never save a prefix of an oversized group. */
export function groupError(step: Obj, writes: Obj[]): string | null {
    if (!writes.every(object)) return 'Every transaction child must be a step.';
    if (step.idempotencyKey == null) return 'Give the grouped transaction a stable submission reference.';
    if (writes.length < 2 || writes.length > 3 || !singleWrite(writes[writes.length - 1])) {
        return 'Use one or two row loops followed by one create_record or update_record by ID.';
    }
    for (const group of writes.slice(0, -1)) {
        const error = loopError(group);
        if (error) return error;
    }
    return null;
}

function aliasesFor(group: Obj, item: Obj, index: number): Obj {
    const aliases: Obj = {};
    if (typeof group.itemVar === 'string' && group.itemVar) aliases[group.itemVar] = item;
    if (typeof group.indexVar === 'string' && group.indexVar) aliases[group.indexVar] = index;
    return aliases;
}

/** Preserve the normal loop's item/index and aliases without mutating the caller's variables. */
export function expandGroups(step: Obj, children: unknown[], resolve: (source: unknown) => unknown): RowOperation[] | string {
    if (!children.every(object)) return 'Every transaction child must be a step.';
    if (step.groupRows !== true) return children.map((child, position) => ({ child, position }));
    const issue = groupError(step, children);
    if (issue) return issue;
    const out: RowOperation[] = [];
    for (const [position, group] of children.slice(0, -1).entries()) {
        const rows = resolve(group.source);
        if (!Array.isArray(rows) || !rows.length || rows.length > Number(group.maxIterations ?? MAX_ITEMS) || !rows.every(object)) {
            return 'Group ' + (position + 1) + ' must contain records within its loop limit. Nothing was saved.';
        }
        const child = groupTemplate(group);
        if (!child) return 'A group needs one record template.';
        for (const [index, item] of rows.entries()) {
            out.push({ child, position, item, index, aliases: aliasesFor(group, item, index) });
        }
    }
    out.push({ child: children[children.length - 1], position: children.length - 1 });
    return out;
}
