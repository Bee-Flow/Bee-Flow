import type { RecipeColumn } from '@/api/studioWarehouseModels';
import type { RawTableInfo, StepDraft } from './stepModel';

export type JoinDraft = Extract<StepDraft, { kind: 'join' }>;
export type Pair = [string, string];
type Field = RawTableInfo['fields'][number];

/** Same comparison families and maximum number of pairs as the recipe engine. */
export const MAX_JOIN_PAIRS = 4;
function family(type: string) {
    if (type === 'richtext' || type === 'select') return 'text';
    return type === 'datetime' ? 'date' : type;
}

export function compatible(column: RecipeColumn | undefined, field: Field) {
    return !!column && (column.type === 'any' || family(column.type) === family(field.type));
}

export function suggestedPair(column: RecipeColumn, fields: Field[]): Pair {
    const matches = (key: string) => fields.find((f) => f.key === key && compatible(column, f));
    // A cleaned column keeps its original key in the lineage. Never guess from sample values.
    const original = column.how === 'derived' && column.reads.length === 1 ? column.reads[0].field : '';
    const match = matches(column.key) ?? (original && column.key.startsWith(original + '_clean') ? matches(original) : undefined);
    return [column.key, match?.key ?? ''];
}

export function newFields(columns: readonly RecipeColumn[], fields: Field[]) {
    const existing = new Set(columns.map((c) => c.key));
    return fields.filter((field) => !existing.has(field.key));
}

/** Pin the fields by name so a later column on the source will not silently enter the output. */
export function joinWith(draft: JoinDraft, columns: readonly RecipeColumn[], table: RawTableInfo): JoinDraft {
    const on = draft.on.map(([key]): Pair => {
        const c = columns.find((col) => col.key === key);
        return c ? suggestedPair(c, table.fields) : [key, ''];
    });
    return { ...draft, table: table.id, on, fields: newFields(columns, table.fields).map((field) => field.key) };
}

export function startJoin(columns: readonly RecipeColumn[], inputs: readonly RawTableInfo[], selected?: string): JoinDraft {
    const candidates = selected ? columns.filter((c) => c.key === selected) : columns;
    const matches = inputs.map((table) => ({
        table, match: candidates.find((c) => suggestedPair(c, table.fields)[1]),
    }));
    const best = matches.find(({ table, match }) => match && newFields(columns, table.fields).length)
        ?? matches.find(({ match }) => match) ?? matches[0];
    const key = best?.match?.key ?? selected ?? columns[0]?.key ?? '';
    const draft: JoinDraft = { kind: 'join', table: '', on: [[key, '']], cardinality: 'n:1', fields: [] };
    return best ? joinWith(draft, columns, best.table) : draft;
}

export function joinReady(draft: JoinDraft, columns: readonly RecipeColumn[]) {
    const pairs = new Set(draft.on.map(([a, b]) => a + ':' + b));
    const valid = draft.on.every(([a, b]) => a && b);
    const clashes = draft.fields?.some((key) => columns.some((c) => c.key === key));
    return !!draft.table && draft.on.length > 0 && draft.on.length <= MAX_JOIN_PAIRS
        && pairs.size === draft.on.length && valid && !clashes;
}
