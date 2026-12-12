import type { RecipeColumn } from '@/api/studioWarehouseModels';
import { columnNameOf } from '../models/modelTablesModel';
import { isTextColumn } from './columnStepModel';
import { newDraft, type RawTableInfo, type StepDraft } from './stepModel';

export type ColumnAction = 'filter' | 'sort' | 'rename' | 'retype' | 'drop' | 'dedupe' | 'group' | 'join'
    | 'trim' | 'upper' | 'lower' | 'split' | 'year' | 'month' | 'round' | 'derive';

/** Start at the clicked column. Reuse the normal form and validation, with no row values in a formula. */
export function columnAction(action: ColumnAction, key: string, columns: RecipeColumn[], inputs: RawTableInfo[]): StepDraft {
    const chosen = columns.find((c) => c.key === key);
    const others = columns.filter((c) => c.key !== key);
    const ordered = chosen ? [chosen, ...others] : columns;
    if (action === 'drop') return { kind: 'keep', columns: others.map((c) => c.key) };
    if (action === 'join') {
        const match = inputs.find((table) => table.fields.some((f) => f.key === key));
        return match ? { kind: 'join', table: match.id, on: [[key, key]], cardinality: 'n:1', fields: null }
            : newDraft(action, ordered, inputs);
    }
    switch (action) {
        case 'trim': case 'upper': case 'lower': case 'year': case 'month': case 'round': case 'split': case 'derive':
            return derived(action, key, columns);
        default: return newDraft(action, ordered, inputs);
    }
}

/** Even a 63-character source key leaves room for the suffix and the number. */
function freshKey(key: string, suffix: string, names: Set<string>) {
    const stem = columnNameOf(key).slice(0, 45);
    let next = `${stem}_${suffix}`;
    for (let i = 2; names.has(next); i++) next = `${stem}_${suffix}_${i}`;
    return next;
}

function derived(action: string, key: string, columns: RecipeColumn[]): StepDraft {
    const names = new Set(columns.map((c) => c.key));
    if (action === 'split') {
        return { kind: 'derive', items: [1, 2].map((n) => ({
            name: freshKey(key, `part${n}`, names), formula: `split_part(${key}, ' ', ${n})`,
        })) };
    }
    const formula = action === 'derive' ? key : `${action}(${key})`;
    return { kind: 'derive', items: [{ name: freshKey(key, action === 'derive' ? 'new' : action, names), formula }] };
}

export function actionsFor(type: string | undefined): ColumnAction[] {
    const base: ColumnAction[] = ['filter', 'sort', 'rename', 'group', 'dedupe', 'join', 'derive'];
    if (isTextColumn(type)) base.push('retype', 'trim', 'lower', 'upper', 'split');
    if (type === 'number') base.push('round');
    if (type === 'date' || type === 'datetime') base.push('year', 'month');
    return [...base, 'drop'];
}
