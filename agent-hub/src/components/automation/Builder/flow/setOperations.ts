/**
 * "Edit data" (set) — whole-table operations, the pure model.
 *
 * One home for the logic the operations editor, the canvas node and the
 * upstream describer all need, so the three can never disagree about what an
 * operation does to the table:
 *
 *   - SET_OP_DEFS        — the six ops with their friendly titles + defaults
 *   - columnsAfterOps    — which columns exist after the first N ops ran
 *                          (powers each op row's column picker + warnings)
 *   - applyOpsToSampleRow— the same fold applied to a sample element
 *                          (powers describeSet's design-time output shape)
 *   - describeSetOperation / summariseSetStep — one-line human labels
 *
 * Semantics mirror the runtime exactly (server engine.js applySetOperations):
 * ops run in listed order, AFTER the per-row fields overlay; column names are
 * top-level keys. Sort changes order only, so it's a no-op for both folds.
 */
import { humanizeFieldKey } from './displayHelpers';
import type { TFn } from './nodes/nodeProps';
import { english } from './timeSummary';

export interface SetOperation {
    op: string;
    target?: string;
    keys?: string[];
    from?: string;
    to?: string;
    key?: string;
    direction?: string;
}

export interface SetOpDef {
    op: string;
    title: string;
    hint: string;
    makeDefault: () => SetOperation;
}

export interface SetStep {
    fields?: Record<string, unknown>;
    arrayRef?: unknown;
    operations?: SetOperation[];
    [key: string]: unknown;
}

export const SET_OP_DEFS: SetOpDef[] = [
    {
        op: 'rowId',
        title: 'Number the rows',
        hint: 'Every row gets a number: 1, 2, 3, …',
        makeDefault: () => ({ op: 'rowId', target: 'id' }),
    },
    {
        op: 'groupId',
        title: 'Give matching rows a shared ID',
        hint: 'Rows with the same value(s) get the same number, in order of first appearance.',
        makeDefault: () => ({ op: 'groupId', target: 'groupId', keys: [] }),
    },
    {
        op: 'rename',
        title: 'Rename a field',
        hint: 'Give a column a new name.',
        makeDefault: () => ({ op: 'rename', from: '', to: '' }),
    },
    {
        op: 'keep',
        title: 'Keep only some fields',
        hint: 'Everything not listed is dropped from every row.',
        makeDefault: () => ({ op: 'keep', keys: [] }),
    },
    {
        op: 'remove',
        title: 'Remove fields',
        hint: 'Drop the listed columns from every row.',
        makeDefault: () => ({ op: 'remove', keys: [] }),
    },
    {
        op: 'sort',
        title: 'Sort the rows',
        hint: 'Numbers sort as numbers, text A→Z (case doesn’t matter); missing values go last.',
        makeDefault: () => ({ op: 'sort', key: '', direction: 'asc' }),
    },
];

export const SET_OP_TITLES: Record<string, string> = Object.fromEntries(SET_OP_DEFS.map((d: SetOpDef) => [d.op, d.title]));

const col = (k: unknown): k is string => typeof k === 'string' && k.trim().length > 0;

/**
 * Fold the first `uptoIndex` operations over a starting column list. Powers
 * the column options each op row offers (an op sees the columns created by
 * the Fields section AND by every EARLIER op) and the "column exists"
 * warnings. Order-preserving, deduped.
 */
export function columnsAfterOps(baseColumns: string[] | null | undefined, ops: SetOperation[] | null | undefined, uptoIndex: number = Infinity): string[] {
    let cols = [...new Set((baseColumns || []).filter(col))];
    const list = Array.isArray(ops) ? ops.slice(0, uptoIndex) : [];
    for (const o of list) {
        if (!o || typeof o !== 'object') continue;
        if ((o.op === 'rowId' || o.op === 'groupId') && col(o.target)) {
            if (!cols.includes(o.target)) cols.push(o.target);
        } else if (o.op === 'rename' && col(o.from) && col(o.to)) {
            cols = cols.map((c: string) => (c === o.from ? o.to as string : c));
            cols = [...new Set(cols)];
        } else if (o.op === 'keep') {
            const keys = (o.keys || []).filter(col);
            if (keys.length) cols = cols.filter((c: string) => keys.includes(c));
        } else if (o.op === 'remove') {
            const keys = new Set((o.keys || []).filter(col));
            if (keys.size) cols = cols.filter((c: string) => !keys.has(c));
        }
        // sort: order only — column set unchanged
    }
    return cols;
}

/**
 * The same fold applied to ONE sample row (a plain object), so the describer
 * can show downstream steps the post-operations shape. rowId/groupId targets
 * become `1` — a truthful "this will be a number" sample.
 */
export function applyOpsToSampleRow(row: Record<string, unknown> | null | undefined, ops: SetOperation[] | null | undefined): Record<string, unknown> {
    let out: Record<string, unknown> = { ...(row && typeof row === 'object' && !Array.isArray(row) ? row : {}) };
    for (const o of (Array.isArray(ops) ? ops : [])) {
        if (!o || typeof o !== 'object') continue;
        if ((o.op === 'rowId' || o.op === 'groupId') && col(o.target)) {
            out[o.target] = 1;
        } else if (o.op === 'rename' && col(o.from) && col(o.to) && o.from !== o.to) {
            if (o.from in out) { out[o.to] = out[o.from]; delete out[o.from]; }
        } else if (o.op === 'keep') {
            const keys = (o.keys || []).filter(col);
            if (keys.length) {
                const next: Record<string, unknown> = {};
                for (const k of keys) if (k in out) next[k] = out[k];
                out = next;
            }
        } else if (o.op === 'remove') {
            for (const k of (o.keys || []).filter(col)) delete out[k];
        }
    }
    return out;
}

/** One friendly line per operation — for op cards and the canvas node body. */
function countFields(n: number, t: TFn) {
    return n === 1 ? t('automation_canvas.fields_one', '1 field') : t('automation_canvas.fields_count', '{n} fields', { n });
}

function describeFields(o: SetOperation, t: TFn) {
    const n = (o.keys || []).filter(col).length;
    const fields = countFields(n, t);
    if (o.op === 'keep') return n ? t('automation_canvas.keep_count', 'keep {fields}', { fields }) : t('automation_canvas.keep', 'keep fields');
    return n ? t('automation_canvas.remove_count', 'remove {fields}', { fields }) : t('automation_canvas.remove', 'remove fields');
}

export function describeSetOperation(o: SetOperation | null | undefined, t: TFn = english): string {
    if (!o || typeof o !== 'object') return '';
    const name = (k: string) => humanizeFieldKey(k);
    switch (o.op) {
        case 'rowId': {
            const verb = t('automation_canvas.row_id', 'number rows');
            return col(o.target) ? `${verb} → ${name(o.target)}` : verb;
        }
        case 'groupId': {
            const keys = (o.keys || []).filter(col).map(name).join(' + ');
            return keys ? t('automation_canvas.group_by', 'shared ID by {keys}', { keys }) : t('automation_canvas.group_id', 'shared ID');
        }
        case 'rename': return col(o.from) && col(o.to)
            ? t('automation_canvas.rename_field', 'rename {source} → {target}', { source: name(o.from), target: name(o.to) })
            : t('automation_canvas.rename', 'rename a field');
        case 'keep':
        case 'remove': return describeFields(o, t);
        case 'sort': {
            if (!col(o.key)) return t('automation_canvas.sort', 'sort rows');
            const key = name(o.key);
            return o.direction === 'desc' ? t('automation_canvas.sort_desc', 'sort by {key} (high → low)', { key }) : t('automation_canvas.sort_by', 'sort by {key}', { key });
        }
        default: return '';
    }
}

/**
 * The canvas node's body line. Single mode mirrors the original SetNode body
 * ("N fields: a, b, …"); list mode leads with the per-row work then up to two
 * operation labels.
 */
export function summariseSetStep(step: SetStep | null | undefined, t: TFn = english): string {
    if (!step) return '';
    const fieldKeys = Object.keys(step.fields || {});
    if (typeof step.arrayRef !== 'string') {
        if (fieldKeys.length === 0) return t('automation_canvas.empty_set', 'No fields yet');
        const shown = fieldKeys.slice(0, 4).map(humanizeFieldKey).join(', ');
        return `${countFields(fieldKeys.length, t)}: ${shown}${fieldKeys.length > 4 ? '…' : ''}`;
    }
    const parts: string[] = [];
    if (fieldKeys.length) parts.push(`+${countFields(fieldKeys.length, t)}`);
    const ops = (Array.isArray(step.operations) ? step.operations : []).map(op => describeSetOperation(op, t)).filter(Boolean);
    parts.push(...ops.slice(0, 2));
    if (ops.length > 2) parts.push(t('automation_canvas.more', '+{n} more', { n: ops.length - 2 }));
    if (!parts.length) return t('automation_canvas.no_work', 'Nothing to do yet');
    return t('automation_canvas.each_row', 'Each row: {actions}', { actions: parts.join(' · ') });
}
