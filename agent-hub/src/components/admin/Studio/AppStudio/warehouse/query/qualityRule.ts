import type { CheckView, ModelTableView, QualityRule } from '@/api/studioWarehouseModels';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { RawTableInfo } from './stepModel';

export type RuleKind = QualityRule['kind'];
export type RuleDraft = {
    kind: RuleKind; name: string; severity: QualityRule['severity']; field: string;
    fields: string[]; originalValues?: CheckView['values']; values: string; min: string; max: string; expr: string; table: string; toField: string;
};

export function ruleChoices(t: TranslateFn): Record<RuleKind, string> {
    return {
        not_null: t('studio_workspace.requiredField', 'No missing values'),
        unique: t('studio_workspace.uniqueValues', 'Unique key'),
        row_count: t('studio_workspace.countRange', 'Row count'),
        allowed_values: t('studio_workspace.allowedValues', 'Allowed values'),
        relationship: t('studio_workspace.existingReference', 'Value exists in another table'),
        expression: t('studio_workspace.qualityExpression', 'Custom condition'),
    };
}

function targetOf(inputs: RawTableInfo[], field: string, rule?: CheckView) {
    const target = rule?.table ? inputs.find((r) => r.id === rule.table || r.key === rule.table) : inputs[0];
    const fields = target?.fields ?? [];
    return {
        table: target?.id ?? '',
        toField: rule?.toField ?? fields.find((f) => f.key === field)?.key ?? fields[0]?.key ?? '',
    };
}

function ruleValues(rule?: CheckView) {
    return {
        min: rule?.min == null ? '' : String(rule.min), max: rule?.max == null ? '' : String(rule.max),
        expr: rule?.expr ?? '', values: rule?.values.map(String).join('\n') ?? '', originalValues: rule?.values,
    };
}

export function ruleDraft(table: ModelTableView, inputs: RawTableInfo[], rule?: CheckView): RuleDraft {
    const field = rule?.field || table.fields[0]?.key || '';
    return {
        kind: rule ? rule.kind as RuleKind : 'not_null', name: rule?.name ?? '',
        severity: rule?.severity === 'block' ? 'block' : 'warn', field, fields: rule?.fields.length ? rule.fields : [field],
        ...ruleValues(rule), ...targetOf(inputs, field, rule),
    };
}

function allowedList(d: RuleDraft) {
    const values = d.originalValues?.map(String).join('\n') === d.values
        ? d.originalValues : Array.from(new Set(d.values.split('\n').map((v) => v.trim()).filter(Boolean)));
    if (!d.field || !values?.length || values.length > 100 || values.some((v) => String(v).length > 500)) return null;
    return { field: d.field, values };
}

function limits(draft: RuleDraft) {
    const min = draft.min.trim() ? Number(draft.min) : undefined;
    const max = draft.max.trim() ? Number(draft.max) : undefined;
    if (min === undefined && max === undefined) return null;
    if ([min, max].some((v) => v !== undefined && (!Number.isSafeInteger(v) || v < 0))) return null;
    if (min !== undefined && max !== undefined && min > max) return null;
    return { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
}

function bodyOf(d: RuleDraft): Partial<QualityRule> | null {
    switch (d.kind) {
        case 'row_count': return limits(d);
        case 'not_null': return d.field ? { field: d.field } : null;
        case 'unique': return d.fields.length && d.fields.every(Boolean) && d.fields.length <= 8 ? { fields: d.fields } : null;
        case 'expression': return d.expr.trim() ? { expr: d.expr.trim() } : null;
        case 'relationship': return d.table && d.field && d.toField ? { field: d.field, table: d.table, toField: d.toField } : null;
        case 'allowed_values': return allowedList(d);
    }
}

export function qualityRule(draft: RuleDraft): QualityRule | null {
    const body = bodyOf(draft);
    return body ? { kind: draft.kind, severity: draft.severity, ...body, ...(draft.name.trim() && { name: draft.name.trim() }) } : null;
}
