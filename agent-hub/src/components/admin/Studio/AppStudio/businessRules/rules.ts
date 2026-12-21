import type { TranslateFn } from '@/hooks/useTranslation';
import { deepEqual } from '@/utils/deepEqual';
import type { DataModel, ModelField, ModelTable } from '../tables/tablesManagerModel';
import { tableSourceOf } from '../tables/tablesManagerModel';

/** The rules live on the schema, not on a particular screen. Table IDs and field keys are stable across renames. */
export type ExampleRow = { id: string; [key: string]: unknown };
export type ExampleData = Record<string, ExampleRow[]>;
export interface Example {
    name: string;
    rows: ExampleData;
    before?: ExampleData;
    expected: boolean;
    role?: string;
}
interface Base {
    id: string;
    name: string;
    message: string;
    tableId: string;
    examples?: Example[];
}
export type Op = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'ne';
export type Check = Base & { kind: 'check'; field: string; op: Op; value?: string | number; otherField?: string };
export type Transition = Base & { kind: 'transition'; field: string; from: string; to: string; roles: string[] };
export type Related = Base & { kind: 'related'; relation: string; field: string; op: Op; relatedField: string };
export type Total = Base & { kind: 'total'; group?: string; field: string; limit: number };
export type Approval = Base & {
    kind: 'approval';
    field?: string;
    lines?: { tableId: string; relation: string; field: string };
    status: string;
    pending: string;
    approved: string;
    released: string;
    roles: string[];
    limit: number;
};
export type Rule = Check | Transition | Related | Total | Approval;
export interface RuleSet {
    active: Rule[];
    draft?: Rule[];
    activeVersion?: number;
    activatedAt?: string;
    activatedBy?: string;
}
export interface Snapshot {
    model: DataModel & { businessRules?: RuleSet };
    modelVersion: number;
}
export interface RulePreview {
    conflicts: { ruleId: string; message: string }[];
    tests: { ruleId: string; index: number; expected: boolean; allowed: boolean; message?: string }[];
}

export const KINDS = ['check', 'transition', 'related', 'total', 'approval'] as const;
export const MAX_RULES = 32;
export const MAX_EXAMPLES = 10;
export const NUMERIC = ['number'];
export const STATES = ['text', 'select'];
export const COMPARABLE = [...STATES, 'number', 'date', 'datetime'];
export const GROUPABLE = [...STATES, 'relation'];

export function ownedTables({ tables }: DataModel) {
    return tables.filter(table => !table.layer && !tableSourceOf(table));
}

export function typeOf(field?: ModelField) {
    if (field?.type === 'computed' && field.computed?.stored && field.computed.type === 'number') return 'number';
    return field?.type || '';
}
export function fieldsOf(table: ModelTable | undefined, types: string[]) {
    return (table?.fields || []).filter(field => field.key && types.includes(typeOf(field)) && !field.relation?.many);
}
export function findField(table: ModelTable | undefined, key: string | undefined) {
    return table?.fields?.find(field => field.key === key);
}

export function compatibleTypes(field?: ModelField) {
    const type = typeOf(field);
    if (!type) return [];
    return STATES.includes(type) ? STATES : [type];
}
export function operators(field?: ModelField): Op[] {
    return typeOf(field) === 'number' ? ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'] : ['eq', 'ne'];
}

export function targetOf(tables: ModelTable[], field?: ModelField) {
    const ref = field?.relation?.table;
    return tables.find(table => ref && table.id === ref);
}
export function relations(tables: ModelTable[], table?: ModelTable, target?: ModelTable) {
    return fieldsOf(table, ['relation']).filter(field => {
        const to = targetOf(tables, field);
        return to && (target === undefined || to.id === target.id);
    });
}

export function choices(field?: ModelField) {
    return (field?.options || []).flatMap((option): { value: string; label: string }[] => {
        if (typeof option === 'string') return [{ value: option, label: option }];
        if (!option || typeof option !== 'object') return [];
        const label = 'label' in option && typeof option.label === 'string' ? option.label : '';
        const value = 'value' in option && typeof option.value === 'string' ? option.value : label;
        return value ? [{ value, label: label || value }] : [];
    });
}

export function appRoles(model: DataModel, t: TranslateFn) {
    const roles = new Map([['owner', t('studio_business_rules.owner', 'App owner')]]);
    for (const role of model.roles ?? []) {
        if (!role || typeof role !== 'object' || !('key' in role) || typeof role.key !== 'string') continue;
        if (role.key === 'public' || roles.has(role.key)) continue;
        roles.set(role.key, 'label' in role && typeof role.label === 'string' ? role.label : role.key);
    }
    return roles;
}

/** Start with empty field choices. No business decision is implied by column order. */
export function startRule(base: Base, kind: Rule['kind']): Rule {
    switch (kind) {
        case 'check': return { ...base, kind, field: '', op: 'eq', value: '' };
        case 'related': return { ...base, kind, field: '', op: 'eq', relation: '', relatedField: '' };
        case 'total': return { ...base, kind, field: '', limit: NaN };
        case 'transition': return { ...base, kind, field: '', from: '', to: '', roles: [] };
        case 'approval': return { ...base, kind, field: '', limit: NaN, status: '', pending: '', approved: '', released: '', roles: [] };
    }
}

export function newRule(tableId: string) {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
    return startRule({ id: 'rule_' + key, name: '', message: '', tableId }, 'check');
}

/** Always edit the saved draft as a set. No edit reaches the active rules until explicitly activated. */
export function withDraft(snapshot: Snapshot, rules: Rule[] | undefined): Snapshot {
    const { draft: _previous, ...rest } = snapshot.model.businessRules || { active: [] };
    const businessRules = rules === undefined ? rest : { ...rest, draft: rules };
    return { ...snapshot, model: { ...snapshot.model, businessRules } };
}

export function replaceRule(rules: Rule[], rule: Rule, active: Rule[] = []) {
    if (rules.some(old => old.id === rule.id)) return rules.map(old => old.id === rule.id ? rule : old);
    // Undoing a removal puts the rule back before its successors so an otherwise unchanged draft disappears.
    const at = active.findIndex(old => old.id === rule.id);
    if (at >= 0) {
        const predecessors = new Set(active.slice(0, at).map(old => old.id));
        const index = rules.findIndex(item => !predecessors.has(item.id));
        if (index >= 0) return [...rules.slice(0, index), rule, ...rules.slice(index)];
    }
    return [...rules, rule];
}

export type Change = 'active' | 'add' | 'change' | 'remove';
export interface Item { rule: Rule; current?: Rule; change: Change }

export function ruleItems(set: RuleSet): Item[] {
    const next = set.draft ?? set.active;
    const items = next.map((rule): Item => {
        const current = set.active.find(item => item.id === rule.id);
        if (!current) return { rule, change: 'add' };
        const same = deepEqual(rule, current);
        return { rule, current, change: same ? 'active' : 'change' };
    });
    for (const rule of set.active) {
        if (!next.some(item => item.id === rule.id)) items.push({ rule, current: rule, change: 'remove' });
    }
    return items;
}

/** A no-op on a protected status is allowed but does not demonstrate the protected transition. */
export function allowedExample(rule: Rule) {
    const cases = rule.examples?.filter(e => e.expected && e.rows[rule.tableId]?.length) ?? [];
    if (!('roles' in rule)) return !!cases.length;
    const [key, from, to] = rule.kind === 'transition'
        ? [rule.field, rule.from, rule.to] : [rule.status, rule.pending, rule.approved];
    return cases.some(example => {
        const previous = example.before?.[rule.tableId] ?? [];
        const candidates = new Set(previous.filter(row => row[key] === from).map(row => row.id));
        return example.rows[rule.tableId].some(row => candidates.has(row.id) && row[key] === to);
    });
}

/** Require both outcomes for every retained rule, matched to this exact preview. */
export function verified(rules: Rule[], report: RulePreview): boolean {
    if (report.conflicts.length) return false;
    if (report.tests.length !== rules.reduce((sum, rule) => sum + (rule.examples?.length ?? 0), 0)) return false;
    return rules.every(rule => {
        const examples = rule.examples || [];
        if (!allowedExample(rule) || !examples.some(e => !e.expected)) return false;
        return examples.every((e, index) => report.tests.some(test =>
            test.ruleId === rule.id && test.index === index && test.expected === e.expected && test.allowed === e.expected));
    });
}
