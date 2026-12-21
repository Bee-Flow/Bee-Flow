import type { TranslateFn } from '@/hooks/useTranslation';
import type { ModelField, ModelTable } from '../tables/tablesManagerModel';
import { choices, findField, targetOf } from './rules';
import type { Approval, Check, Op, Rule } from './rules';

export function kindName(kind: Rule['kind'], t: TranslateFn) {
    return {
        check: t('studio_business_rules.check', 'Field condition'),
        transition: t('studio_business_rules.transition', 'Status change'),
        related: t('studio_business_rules.related', 'Related record'),
        total: t('studio_business_rules.total', 'Total limit'),
        approval: t('studio_business_rules.approval', 'Approval'),
    }[kind];
}

export function operationName(op: Op, t: TranslateFn) {
    return {
        gt: t('studio_business_rules.gt', 'is greater than'),
        gte: t('studio_business_rules.gte', 'is at least'),
        lt: t('studio_business_rules.lt', 'is less than'),
        lte: t('studio_business_rules.lte', 'is at most'),
        eq: t('studio_business_rules.eq', 'equals'),
        ne: t('studio_business_rules.ne', 'does not equal'),
    }[op];
}

export function helpText(kind: Rule['kind'], t: TranslateFn) {
    return {
        check: t('studio_business_rules.check_help', 'A field must meet a condition on every save. Compare it with a fixed value or another field on the same record.'),
        transition: t('studio_business_rules.transition_help', 'Only the chosen roles can change to the target status, and only from the specified status. Other target statuses stay available.'),
        related: t('studio_business_rules.related_help', 'Compare a field with a value on a linked record. Both records must belong to this app.'),
        total: t('studio_business_rules.total_help', 'Keep the sum of a number field within a limit, across the entire table or for each group.'),
        approval: t('studio_business_rules.approval_help', 'Above the threshold, a record needs approval before release. If the calculation changes, it needs a new review.'),
    }[kind];
}

function shown(field: ModelField | undefined, value: string) {
    return choices(field).find(c => c.value === value)?.label ?? value;
}

function fieldLabel(table: ModelTable | undefined, key: string) {
    return findField(table, key)?.name || key;
}

interface SummaryContext {
    t: TranslateFn;
    tables: ModelTable[];
    roles: Map<string, string>;
    locale: string;
}

/** A rounded threshold would misstate the rule reviewed for activation. */
function exact(value: number, locale: string) {
    return value.toLocaleString(locale, { maximumSignificantDigits: 21 });
}

function comparison(rule: Check, table: ModelTable | undefined, ctx: SummaryContext) {
    if (rule.otherField) return fieldLabel(table, rule.otherField);
    if (typeof rule.value === 'number') return exact(rule.value, ctx.locale);
    return shown(findField(table, rule.field), rule.value ?? '');
}

function approvalValue(rule: Approval, table: ModelTable | undefined, { tables, t }: SummaryContext) {
    if (!rule.lines) return fieldLabel(table, rule.field || '');
    const lines = tables.find(item => item.id === rule.lines?.tableId);
    return t('studio_business_rules.sum_by_relation', 'Sum of {field} in {table} via {link}', {
        field: fieldLabel(lines, rule.lines.field), table: lines?.name ?? lines?.key, link: fieldLabel(lines, rule.lines.relation),
    });
}

export function describeRule(rule: Rule, ctx: SummaryContext): string {
    const { tables, t, locale, roles } = ctx;
    const table = tables.find(item => item.id === rule.tableId);
    const label = (key: string) => fieldLabel(table, key);
    const who = (keys: string[]) => keys.map(key => roles.get(key) || key).join(', ');
    switch (rule.kind) {
        case 'approval': {
            const field = findField(table, rule.status);
            return t('studio_business_rules.approval_description', '{amount} above {limit} requires approval by {roles}. {field} moves from {pending} to {approved} before {released}.', {
                amount: approvalValue(rule, table, ctx), limit: exact(rule.limit, locale), roles: who(rule.roles),
                field: label(rule.status), pending: shown(field, rule.pending), approved: shown(field, rule.approved), released: shown(field, rule.released),
            });
        }
        case 'transition': {
            const field = findField(table, rule.field);
            return t('studio_business_rules.transition_description', 'Only {roles} can change {field} to {to}, and only from {from}.', {
                roles: who(rule.roles), field: label(rule.field), from: shown(field, rule.from), to: shown(field, rule.to),
            });
        }
        case 'total': {
            const values = { field: label(rule.field), limit: exact(rule.limit, locale) };
            return rule.group
                ? t('studio_business_rules.total_group_description', 'Total {field} may not exceed {limit} per {group}.', { ...values, group: label(rule.group) })
                : t('studio_business_rules.total_description', 'Total {field} may not exceed {limit} across all records.', values);
        }
        case 'related': {
            const linked = targetOf(tables, findField(table, rule.relation));
            return t('studio_business_rules.related_description', '{field} {operation} {related} on the record linked by {relation}.', {
                field: label(rule.field), operation: operationName(rule.op, t), related: fieldLabel(linked, rule.relatedField), relation: label(rule.relation),
            });
        }
        case 'check': return t('studio_business_rules.check_description', '{field} {operation} {value}.', {
            field: label(rule.field), operation: operationName(rule.op, t), value: comparison(rule, table, ctx),
        });
    }
}
