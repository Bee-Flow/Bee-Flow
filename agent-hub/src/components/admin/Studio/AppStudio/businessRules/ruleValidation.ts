import type { TranslateFn } from '@/hooks/useTranslation';
import type { ModelField, ModelTable } from '../tables/tablesManagerModel';
import { choices, compatibleTypes, fieldsOf, GROUPABLE, NUMERIC, operators, relations, STATES, targetOf, typeOf, COMPARABLE } from './rules';
import type { Approval, Check, Related, Rule, Transition } from './rules';

export interface Context {
    t: TranslateFn;
    tables: ModelTable[];
    roles: Map<string, string>;
}

function incomplete(t: TranslateFn) {
    return t('studio_business_rules.incomplete', 'Choose the required fields and fill in the condition.');
}

function validOption(field: ModelField | undefined, value: string) {
    const options = choices(field);
    return !!value.trim() && (!options.length || options.some(option => option.value === value));
}

function states(rule: Approval | Transition, table: ModelTable) {
    const key = rule.kind === 'approval' ? rule.status : rule.field;
    const field = fieldsOf(table, STATES).find(f => f.key === key);
    const values = rule.kind === 'approval' ? [rule.pending, rule.approved, rule.released] : [rule.from, rule.to];
    if (field?.type === 'select' && !choices(field).length) return false;
    return field && values.every(value => validOption(field, value)) && new Set(values).size === values.length;
}

function sourceValid(rule: Approval, table: ModelTable, tables: ModelTable[]) {
    const lines = rule.lines;
    if (!lines) return fieldsOf(table, NUMERIC).some(f => f.key === rule.field);
    const child = tables.find(t => t.id === lines.tableId);
    return child && fieldsOf(child, NUMERIC).some(f => f.key === lines.field) &&
        relations(tables, child, table).some(f => f.key === lines.relation);
}

function checkComparison(rule: Check, field: ModelField, table: ModelTable) {
    if (rule.otherField !== undefined) {
        return fieldsOf(table, compatibleTypes(field)).some(f => f.key === rule.otherField && f.key !== rule.field);
    }
    if (typeOf(field) === 'number') return Number.isFinite(rule.value);
    return typeof rule.value === 'string' && validOption(field, rule.value);
}

function validComparison(rule: Check | Related, table: ModelTable, tables: ModelTable[]) {
    const field = fieldsOf(table, COMPARABLE).find(f => f.key === rule.field);
    if (!field || !operators(field).includes(rule.op)) return false;
    if (rule.kind === 'check') return checkComparison(rule, field, table);
    const ref = relations(tables, table).find(f => f.key === rule.relation);
    const other = targetOf(tables, ref);
    return fieldsOf(other, compatibleTypes(field)).some(f => f.key === rule.relatedField);
}

export function ruleError(rule: Rule, { t, tables, roles }: Context): string | null {
    if (!rule.name.trim()) return t('studio_business_rules.name_required', 'Give the rule a name.');
    const table = tables.find(item => item.id === rule.tableId);
    if (!table) return t('studio_business_rules.table_required', 'Choose a table stored in this app.');
    if (!rule.message.trim()) return t('studio_business_rules.message_required', 'Add a message that tells people how to correct a rejected change.');
    if ('roles' in rule) {
        if (!states(rule, table)) return t('studio_business_rules.states_required', 'Choose a status field and a different value for each status.');
        if (!rule.roles.length || rule.roles.some(role => !roles.has(role))) return t('studio_business_rules.roles_required', 'Choose at least one current app role.');
    }
    return conditionError(rule, table, tables, t);
}

function conditionError(rule: Rule, table: ModelTable, tables: ModelTable[], t: TranslateFn) {
    if ('limit' in rule && !Number.isFinite(rule.limit)) return t('studio_business_rules.limit_required', 'Enter a number for the limit.');
    if (rule.kind === 'approval' && !sourceValid(rule, table, tables)) return incomplete(t);
    if (rule.kind === 'total' && !validTotal(rule, table)) return incomplete(t);
    if ((rule.kind === 'check' || rule.kind === 'related') && !validComparison(rule, table, tables)) return incomplete(t);
    return null;
}

function validTotal(rule: Extract<Rule, { kind: 'total' }>, table: ModelTable) {
    if (!fieldsOf(table, NUMERIC).some(f => f.key === rule.field)) return false;
    return !rule.group || fieldsOf(table, GROUPABLE).some(f => f.key === rule.group);
}
