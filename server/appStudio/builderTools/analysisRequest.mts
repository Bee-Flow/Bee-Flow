/** A recipe uses column keys only. Infer roles only when a single mapping fits the schema. */
import { z } from 'zod';
import { parseOptions } from '../analytics/engine.mts';
import { columns } from '../analytics/options.mts';
import { isRow, refuse, type Row } from '../analytics/values.mts';

const text = z.string().trim().min(1).max(120);
const base = z.strictObject({
    tableId: text.optional(),
    analysis: z.record(z.string(), z.unknown()),
    where: z.strictObject({ field: text, value: z.union([z.string().min(1).max(250), z.number(), z.boolean()]) }).optional(),
});
const add = base.extend({
    title: text,
    buttonLabel: text.max(80).optional(),
    screenId: text.optional(),
    output: z.enum(['panel', 'event']).default('panel'),
    dynamicInput: z.boolean().optional(),
    budgetLabel: text.optional(),
});

type Input = z.infer<typeof add>;
type Table = Row & { id: string; key: string };
const isTable = (t: unknown): t is Table => isRow(t) && typeof t.id === 'string' && typeof t.key === 'string';
const fieldsOf = (table: Table) => (Array.isArray(table.fields) ? table.fields.filter(isRow) : []);
const numbers = new Set(['number', 'computed', 'rollup', 'autonumber']);
const labels = new Set(['text', 'select']);
const dates = new Set(['date', 'datetime']);
const byType = (fields: Row[], types: Set<string>) => fields.filter((f) => types.has(String(f.type))).map((f) => String(f.key));
const only = (keys: string[]) => keys.length === 1 ? keys[0] : undefined;

function tableOf(model: unknown, id: string | undefined) {
    const all = isRow(model) && Array.isArray(model.tables) ? model.tables.filter(isTable) : [];
    const tables = all.filter((t) => t.layer !== 'raw');
    const chosen = id ? tables.find((t) => t.id === id || t.key === id) : tables.length === 1 ? tables[0] : null;
    if (!chosen) refuse('analysis_table', 'Choose one app or model table by id or key from app_get_data_model. Raw sources are excluded.');
    return chosen;
}

function inferPlan(opts: Row, fields: Row[], numeric: string[]) {
    const items = byType(fields, labels);
    opts.labelField ??= only(items.filter((k) => k !== opts.resourceField));
    if (opts.mode !== 'route') opts.costField ??= only(numeric.filter((k) => k !== opts.valueField));
    if (opts.mode === 'assignment') opts.resourceField ??= only(items.filter((k) => k !== opts.labelField));
}

function infer(table: Table, supplied: Row) {
    const opts = { ...supplied };
    const fields = fieldsOf(table);
    const numeric = byType(fields, numbers);
    const featureKeys = Array.isArray(opts.features) ? opts.features : [];
    if (opts.kind === 'forecast') opts.dateField ??= only(byType(fields, dates));
    if (opts.kind !== 'optimize' || opts.mode === 'budget') {
        opts.valueField ??= only(numeric.filter((k) => k !== opts.costField && !featureKeys.includes(k)));
    }
    if (opts.kind === 'predict' && !opts.features) {
        const candidates = numeric.filter((k) => k !== opts.valueField);
        if (candidates.length === 1) opts.features = candidates;
    }
    if (opts.kind === 'optimize') inferPlan(opts, fields, numeric);
    return opts;
}

function dynamicOf(input: Partial<Input>) {
    const a = input.analysis;
    const budget = a?.kind === 'optimize' && a.mode === 'budget';
    const dynamic = input.dynamicInput ?? (budget && a.capacity === undefined && !!input.output);
    if (!dynamic) return false;
    if (budget && a.capacity === undefined) return true;
    if (a?.kind === 'predict' && !a.scenario) return true;
    return refuse('analysis_dynamic', 'Use dynamicInput without a fixed capacity for a budget, or without a fixed scenario for an interactive prediction.');
}

export function analysisRequest(model: unknown, args: unknown, editing: boolean) {
    const parsed = (editing ? add : base).safeParse(args);
    if (!parsed.success) refuse('analysis_args', 'Check these arguments: ' + parsed.error.issues.map((f) => f.path.join('.') || 'request').slice(0, 5).join(', '));
    const input: z.infer<typeof base> & Partial<Input> = parsed.data;
    const table = tableOf(model, input.tableId);
    const inferred = infer(table, input.analysis);
    const dynamic = dynamicOf(input);
    if (dynamic && inferred.kind === 'optimize') inferred.capacity = 0; // shape check only, replaced by a viewer input
    const options = parseOptions(inferred);
    const fields = new Set(fieldsOf(table).map((field) => field.key));
    const names = [...columns(options), ...(input.where ? [input.where.field] : [])];
    if (!names.every((name) => fields.has(name))) refuse('analysis_field', 'Use field keys from the selected table in app_get_data_model.');
    const filter = input.where ? [{ field: input.where.field, op: 'eq', value: input.where.value }] : [];
    return { table, options, filter, dynamic, input };
}

export type Recipe = ReturnType<typeof analysisRequest>;

export function inputLabels({ table, options, dynamic, input }: Recipe) {
    if (!dynamic) return [];
    if (options.kind === 'predict') {
        const fields = fieldsOf(table);
        return options.features.map((key) => {
            const field = fields.find((f) => f.key === key);
            return typeof field?.name === 'string' && field.name.trim() ? field.name.trim().slice(0, 120) : key;
        });
    }
    return input.budgetLabel ? [input.budgetLabel] : [];
}

export function stepFor({ table, options, filter, dynamic }: Recipe): Row {
    const source = { kind: 'records', tableId: table.id, ...(filter.length ? { filter } : {}) };
    const step: Row = { ...options, source };
    if (options.kind === 'optimize' && options.mode === 'budget') {
        step.capacity = dynamic ? { kind: 'formula', expr: 'value.budget' } : { kind: 'static', value: options.capacity };
    }
    if (options.kind === 'predict') {
        if (dynamic) step.scenario = { kind: 'formula', expr: 'value.inputs' };
        else if (options.scenario) step.scenario = { kind: 'static', value: options.scenario };
    }
    return step;
}
