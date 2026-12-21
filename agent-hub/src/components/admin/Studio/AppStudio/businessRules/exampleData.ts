import type { ModelField, ModelTable } from '../tables/tablesManagerModel';
import type { Context } from './ruleValidation';
import type { Approval, Check, Example, ExampleData, ExampleRow, Op, Related, Rule } from './rules';
import { choices, findField, targetOf, typeOf } from './rules';

type Values = Pick<Example, 'rows' | 'before' | 'role'>;

function alternate(field: ModelField | undefined, value: string) {
    const pick = choices(field);
    if (pick.length) return pick.find(o => o.value !== value)?.value ?? null;
    if (field?.type === 'date') return value === '2026-01-01' ? '2026-01-02' : '2026-01-01';
    if (field?.type === 'datetime') return value.startsWith('2026-01-01') ? '2026-01-03T10:00' : '2026-01-01T10:00';
    return value === 'A' ? 'B' : 'A';
}

function numberSample(value: number, op: Op, valid: boolean) {
    const offsets = { gt: [1, 0], gte: [0, -1], lt: [-1, 0], lte: [0, 1], eq: [0, 1], ne: [1, 0] };
    return value + offsets[op][valid ? 0 : 1];
}

function compareSamples(rule: Check | Related, field: ModelField | undefined, valid: boolean) {
    const fixed = rule.kind === 'check' ? rule.value : undefined;
    const value = fixed ?? (typeOf(field) === 'number' ? 10 : alternate(field, ''));
    const different = (rule.op === 'ne') === valid;
    const sample = typeof value === 'number'
        ? numberSample(value, rule.op, valid)
        : different ? alternate(field, value || '') : value;
    return { value, sample };
}

function comparison(rule: Check | Related, table: ModelTable, tables: ModelTable[], valid: boolean): Values {
    const { value, sample } = compareSamples(rule, findField(table, rule.field), valid);
    const record = { id: 'r1', [rule.field]: sample };
    if (rule.kind === 'check') {
        return { rows: { [table.id]: [rule.otherField ? { ...record, [rule.otherField]: value } : record] } };
    }
    const parent = targetOf(tables, findField(table, rule.relation));
    if (!parent || parent.id === table.id) {
        return { rows: { [table.id]: [{ ...record, [rule.relation]: 'r1', [rule.relatedField]: value }] } };
    }
    return { rows: {
        [table.id]: [{ ...record, [rule.relation]: 'r2' }],
        [parent.id]: [{ id: 'r2', [rule.relatedField]: value }],
    } };
}

function forApproval(rule: Approval, valid: boolean): Values {
    const { lines, status, tableId, approved, pending, released } = rule;
    const amount = rule.limit + 1;
    const totals = (state: string): ExampleData => {
        const record = { id: 'r1', [status]: state };
        if (!lines) return { [tableId]: [{ ...record, [rule.field || '']: amount }] };
        return {
            [tableId]: [record],
            [lines.tableId]: [{ id: 'r2', [lines.relation]: record.id, [lines.field]: amount }],
        };
    };
    return { role: rule.roles[0], before: totals(pending), rows: totals(valid ? approved : released) };
}

/** Suggestions are tiny, editable inputs, never a local verdict. Only the server runs the examples. */
function sample(rule: Rule, valid: boolean, table: ModelTable, tables: ModelTable[]): Values {
    switch (rule.kind) {
        case 'approval': return forApproval(rule, valid);
        case 'transition': {
            const row = (value: string | null) => ({ [table.id]: [{ id: 'r1', [rule.field]: value }] });
            return { role: rule.roles[0], before: row(valid ? rule.from : null), rows: row(rule.to) };
        }
        case 'total': {
            const group = rule.group ? { [rule.group]: choices(findField(table, rule.group))[0]?.value || 'A' } : {};
            return { rows: { [table.id]: [
                { id: 'r1', [rule.field]: rule.limit, ...group },
                { id: 'r2', [rule.field]: valid ? 0 : 1, ...group },
            ] } };
        }
        default: return comparison(rule, table, tables, valid);
    }
}

export function suggested(rule: Rule, { t, tables }: Context): Example[] {
    const table = tables.find(item => item.id === rule.tableId);
    if (!table) return [];
    return [true, false].map(expected => ({
        name: expected ? t('studio_business_rules.allowed_example', 'Allowed change') : t('studio_business_rules.rejected_example', 'Refused change'),
        expected, ...sample(rule, expected, table, tables),
    }));
}

/** Include fields used by the rule alongside any additional before/after inputs provided by the assistant. */
export function sampleTables(rule: Rule, tables: ModelTable[]) {
    const main = tables.find(item => item.id === rule.tableId);
    const fields = new Map<string, Set<string>>();
    function add(id: string | undefined, ...keys: (string | undefined)[]) {
        if (!id) return;
        const names = fields.get(id) ?? new Set<string>();
        for (const key of keys) if (key) names.add(key);
        fields.set(id, names);
    }
    add(rule.tableId, rule.field);
    if (rule.kind === 'check') add(rule.tableId, rule.otherField);
    if (rule.kind === 'total') add(rule.tableId, rule.group);
    if (rule.kind === 'approval') {
        add(rule.tableId, rule.status);
        if (rule.lines) add(rule.lines.tableId, rule.lines.field, rule.lines.relation);
    }
    if (rule.kind === 'related') {
        add(rule.tableId, rule.relation);
        add(targetOf(tables, findField(main, rule.relation))?.id, rule.relatedField);
    }
    return fields;
}

export function nextRow(rows: ExampleRow[], other: ExampleRow[]) {
    const has = (id: string) => rows.some(row => row.id === id);
    const matching = other.find(row => !has(row.id));
    if (matching) return { ...matching };
    let n = 1;
    while (has('r' + n)) n++;
    return { id: 'r' + n };
}

export function fixtureError(rule: Rule, { t }: Context) {
    for (const item of rule.examples ?? []) {
        if (!item.name.trim()) return t('studio_business_rules.example_name_required', 'Give each example a name.');
        if (!item.rows[rule.tableId]?.length) return t('studio_business_rules.example_rows_required',
            'Add a record to the table being checked under “After the change” in {name}.', { name: item.name });
    }
    return null;
}
