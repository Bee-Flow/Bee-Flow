/**
 * Studio business rules are data, never executable input. Keep the saved shape
 * closed so a misspelled field or operator cannot weaken an active rule.
 */
import { z } from 'zod';

const word = (max: number) => z.string().min(1).max(max).refine(s => !!s.trim() && !s.includes('\0'));
const column = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
const tableId = z.string().regex(/^tbl_[a-z0-9]{4,}$/);
const role = word(64);
const roles = z.array(role).min(1).max(64);
const values = z.union([z.number(), z.string().max(4096), z.boolean(), z.null()]);
const fixture = z.record(tableId, z.array(z.object({ id: word(128) }).catchall(values)).max(100));
const example = z.strictObject({
    name: word(100), before: fixture.optional(), rows: fixture, role: role.optional(), expected: z.boolean(),
});
const common = {
    id: z.string().regex(/^rule_[a-zA-Z0-9_-]{1,60}$/), tableId,
    name: word(100), message: word(240), examples: z.array(example).max(10).optional(),
};
const comparison = { field: column, op: z.enum(['eq', 'ne', 'lt', 'lte', 'gt', 'gte']) };
const numeric = z.number().finite();
const lines = z.strictObject({ tableId, relation: column, field: column });
export const ruleSchema = z.discriminatedUnion('kind', [
    z.strictObject({ ...common, kind: z.literal('check'), ...comparison,
        value: z.union([numeric, word(512)]).optional(), otherField: column.optional() }),
    z.strictObject({ ...common, kind: z.literal('related'), ...comparison, relation: column, relatedField: column }),
    z.strictObject({ ...common, kind: z.literal('total'), field: column, group: column.optional(), limit: numeric }),
    z.strictObject({ ...common, kind: z.literal('transition'), field: column, from: word(200), to: word(200), roles }),
    z.strictObject({ ...common, kind: z.literal('approval'), field: column.optional(), lines: lines.optional(), limit: numeric,
        status: column, pending: word(200), approved: word(200), released: word(200), roles }),
]);
const set = z.array(ruleSchema).max(32);
export const settingsSchema = z.strictObject({
    active: set, draft: set.optional(), activeVersion: z.number().int().positive().optional(),
    activatedBy: word(255).optional(), activatedAt: z.iso.datetime().optional(),
});
export type Rule = z.infer<typeof ruleSchema>;
export type RuleSettings = z.infer<typeof settingsSchema>;
export type Approval = Extract<Rule, { kind: 'approval' }>;
export type Example = z.infer<typeof example>;
export type Row = { id: string; updated_at?: string; [field: string]: unknown };
export type Rows = Record<string, Row[]>;
export type Table = { id: string; key: string; fields: Field[]; source?: unknown; layer?: unknown };
export type Field = {
    key: string; type: string; computed?: { stored?: boolean; type?: string }; relation?: { table?: string; many?: boolean };
    options?: unknown[];
};
export type Model = { modelVersion?: number; tables: Table[]; roles?: { key: string }[]; businessRules?: RuleSettings };
export type Comparison = Extract<Rule, { kind: 'check' | 'related' }>;
export type Category = 'numeric' | 'text' | 'date' | 'datetime';

export const isNumeric = (f?: Field) => f?.type === 'number' ||
    (f?.type === 'computed' && f.computed?.stored === true && f.computed.type === 'number');

export function category(f?: Field): Category | undefined {
    if (isNumeric(f)) return 'numeric';
    if (f?.type === 'select' || f?.type === 'text') return 'text';
    if (f?.type === 'date' || f?.type === 'datetime') return f.type;
}

export function fieldOf(table: Table | undefined, key?: string) {
    return table?.fields.find(f => f?.key === key);
}

export function owned(model: Model, id?: string) {
    const table = model.tables.find(t => t?.id === id);
    if (table && !table.source && !table.layer && Array.isArray(table.fields) && column.safeParse(table.key).success) return table;
}

export function singleRelation(f?: Field) {
    return f?.type === 'relation' && f.relation?.many !== true ? f.relation?.table : undefined;
}

export function settingsOf(model: unknown): RuleSettings | undefined {
    return (model as Partial<Model> | null)?.businessRules;
}

export function rulesVersion(model: unknown): number {
    return settingsOf(model) === undefined ? 1 : 3;
}
