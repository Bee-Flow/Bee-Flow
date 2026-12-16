/** Local Word and PowerPoint edits use a single bounded JSON payload per
 * control. Parse, expand and budget the entire request before any write. */
import type { z } from 'zod';
import { editors, line, powerpointEdit, wordEdit, type Editor } from './oneSpaceLiveOfficeSchema.mts';

export type Location = { editor: Editor; ref: string; count: number };
type Check = { select?: string; selection?: string; target?: number; added?: number };
export type OfficeStep = Check & { op: string; controlId: string; value: string; askApproval: boolean };
type Emit = (op: string, value: object, ask?: boolean, check?: Check) => void;
type WordOperation = z.infer<typeof wordEdit>['operations'][number];
type Cells = Pick<Extract<WordOperation, { op: 'cells' }>, 'ref' | 'row' | 'column' | 'rows'>;
const invalid = (): never => { throw new Error('Invalid live Office request'); };
const index = (ref: string) => Number(ref.slice(1).split('.')[0]);

/** Split only an existing table patch, preserving absolute coordinates.
 * A new table is always created as a single operation. */
function cellBlocks(data: Cells, emit: (part: Cells) => void) {
    const { rows, row, column } = data;
    const height = rows.length, width = rows[0].length;
    if (height <= 20 && width <= 12 && height * width <= 100 && JSON.stringify(data).length <= 500) return emit(data);
    if (height > 20 || (width <= 12 && height > 1)) {
        const n = Math.floor(height / 2);
        cellBlocks({ ...data, rows: rows.slice(0, n) }, emit);
        cellBlocks({ ...data, row: row + n, rows: rows.slice(n) }, emit);
    } else {
        const n = Math.floor(width / 2);
        if (!n) invalid();
        cellBlocks({ ...data, rows: rows.map(r => r.slice(0, n)) }, emit);
        cellBlocks({ ...data, column: column + n, rows: rows.map(r => r.slice(n)) }, emit);
    }
}

function blockNumber(command: WordOperation) {
    if ('through' in command && command.through) return index(command.through);
    const ref = 'ref' in command ? command.ref : 'after' in command ? command.after : undefined;
    return ref ? index(ref) : undefined;
}

function wordPlan(location: Location, args: unknown, emit: Emit) {
    let active = location.ref;
    let upperBound = location.count;
    for (const command of wordEdit.parse(args).operations) {
        const { op, review, ...fields } = command;
        const ask = !!review && review !== 'direct';
        const target = blockNumber(command);
        if (target && target > upperBound) invalid();
        const check: Check = { target };
        if (command.op === 'select') check.select = active = command.ref;
        if (op === 'selection') {
            if (!active.startsWith('P')) invalid();
            check.selection = active;
        }
        if (command.op === 'list') check.added = command.items.length;
        if (['insert', 'append', 'table'].includes(op)) check.added = 1;
        // A table at the very end can also create a trailing blank paragraph.
        upperBound += op === 'table' ? 2 : check.added ?? 0;
        if (command.op === 'cells') {
            const { ref, row, column, rows } = command;
            cellBlocks({ ref, row, column, rows }, part => emit(op, part, ask, check));
        } else emit(op, fields, ask, check);
    }
}

function slidePlan(location: Location, args: unknown, emit: Emit) {
    let active = location.ref, count = location.count;
    const select = (slide: number, object?: number, ask = false) => {
        if (slide > count) invalid();
        active = 'S' + slide + (object ? '.' + object : '');
        emit('select', { slide, object }, ask, { select: active });
    };
    for (const command of powerpointEdit.parse(args).operations) {
        const ask = !!command.review && command.review !== 'direct';
        if (command.op === 'select') {
            select(command.slide, command.object, ask);
        } else if (command.op === 'selection') {
            emit('selection', { text: command.text }, ask, { selection: active });
        } else {
            const { op, review, slide, ...fields } = command;
            if (slide && slide !== index(active)) select(slide);
            emit(op, fields, ask, { added: op === 'add' ? 1 : 0 });
            if (op === 'add') {
                active = 'S' + (index(active) + 1);
                count++;
            }
        }
    }
}

export function officePlan(location: Location, name: string, args: unknown, budget: number): OfficeStep[] {
    const { editor, count } = location;
    const { prefix, inspect } = editors[editor];
    const steps: OfficeStep[] = [];
    const emit: Emit = (op, data, askApproval = false, check = {}) => {
        if (steps.length >= budget) invalid();
        const value = line.parse(JSON.stringify(data));
        steps.push({ op, controlId: prefix + op, value, askApproval, ...check });
    };
    if (name === 'onespace_' + editor + '_inspect') {
        const query = inspect.parse(args);
        if ('slide' in query && query.slide && query.slide > count) invalid();
        if ('ref' in query && query.ref && index(query.ref) > count) invalid();
        query.mode ??= editor === 'word' ? 'outline' : 'slides';
        emit('inspect', query);
    } else if (name === 'onespace_' + editor + '_edit') {
        if (editor === 'word') wordPlan(location, args, emit);
        else slidePlan(location, args, emit);
    } else invalid();
    return steps;
}

/** Repeatable navigation is bound to this view. A fresh page token must
 * never make the same mutation on the same target safe to repeat. */
export function officeKey(before: Location, step: OfficeStep, pageId: string) {
    if ((step.target && step.target > before.count) || (step.selection && step.selection !== before.ref)) return;
    const scope = step.op === 'inspect' || step.op === 'select' ? pageId
        : step.selection ?? (before.editor === 'powerpoint' ? index(before.ref) : '');
    return JSON.stringify([step.controlId, step.value, scope]);
}

export function confirmed(before: Location, step: OfficeStep, after: Location) {
    if (before.editor !== after.editor) return false;
    const delta = after.count - before.count;
    if (before.editor === 'word' && step.op === 'table') return delta === 1 || delta === 2;
    if (delta !== (step.added ?? 0)) return false;
    if (step.select) return after.ref === step.select;
    if (step.op === 'inspect') return after.ref === before.ref;
    return before.editor === 'word' || index(after.ref) === index(before.ref) + delta;
}
