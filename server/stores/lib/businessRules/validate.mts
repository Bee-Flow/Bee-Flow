/** Reject ambiguous, partial and externally backed rules before saving a design. */
import {
    category, fieldOf, isNumeric, owned, settingsOf, settingsSchema, singleRelation,
    type Approval, type Comparison, type Field, type Model, type Rule, type Table,
} from './schema.mts';

function statusHas(f: Field | undefined, values: string[]) {
    if (new Set(values).size !== values.length || category(f) !== 'text') return false;
    if (f?.type !== 'select') return true;
    const allowed = new Set((Array.isArray(f.options) ? f.options : []).map(o => {
        if (o && typeof o === 'object') {
            const item = o as { value?: unknown; label?: unknown };
            return String(item.value ?? item.label ?? '');
        }
        return String(o);
    }));
    return values.every(v => allowed.has(v));
}

function comparisonError(model: Model, t: Table, r: Comparison) {
    const actual = category(fieldOf(t, r.field));
    if (!actual) return 'Choose a stored field that can be compared.';
    if (actual !== 'numeric' && !['eq', 'ne'].includes(r.op)) return 'Use equals or differs for a non-numeric field.';
    if (r.kind === 'related') {
        const parent = owned(model, singleRelation(fieldOf(t, r.relation)));
        if (!parent || category(fieldOf(parent, r.relatedField)) !== actual) {
            return 'Choose a single relation to an app table and a matching related field.';
        }
    } else {
        if ((r.value === undefined) === !r.otherField) return 'Choose either a value or a second field.';
        if (r.otherField && category(fieldOf(t, r.otherField)) !== actual) return 'Choose two fields of the same type.';
        if (!r.otherField && (actual === 'numeric') !== (typeof r.value === 'number')) return 'Choose a value of the same type as the field.';
    }
}

function approvalError(model: Model, t: Table, r: Approval) {
    if (!statusHas(fieldOf(t, r.status), [r.pending, r.approved, r.released])) return 'Choose three distinct values of the status field.';
    if (!!r.field === !!r.lines) return 'Choose either an amount or a set of related amounts.';
    if (!r.lines) return isNumeric(fieldOf(t, r.field)) ? undefined : 'Choose a stored numeric amount.';
    const lines = owned(model, r.lines.tableId);
    if (!lines || lines === t || singleRelation(fieldOf(lines, r.lines.relation)) !== t.id) return 'Choose a detail table with a single relation to this table.';
    if (!isNumeric(fieldOf(lines, r.lines.field))) return 'Choose a stored numeric amount in the detail table.';
}

function totalError(t: Table, r: Extract<Rule, { kind: 'total' }>) {
    if (!isNumeric(fieldOf(t, r.field))) return 'Choose a stored number to sum.';
    const group = fieldOf(t, r.group);
    if (r.group && category(group) !== 'text' && !singleRelation(group)) return 'Group by a text, select or single relation field.';
}

function ruleError(model: Model, r: Rule) {
    const t = owned(model, r.tableId);
    if (!t) return 'Use a table stored in this app. A linked table must enforce rules at its source.';
    if ('roles' in r) {
        const roles = new Set(['owner', ...(Array.isArray(model.roles) ? model.roles.map(role => role?.key) : [])]);
        if (r.roles.some(role => !roles.has(role))) return 'Choose an existing role.';
    }
    switch (r.kind) {
        case 'approval': return approvalError(model, t, r);
        case 'total': return totalError(t, r);
        case 'transition':
            if (!statusHas(fieldOf(t, r.field), [r.from, r.to])) return 'Choose two distinct values of the status field.';
            return;
        default: return comparisonError(model, t, r);
    }
}

function fixtures(rule: Rule, model: Model) {
    for (const example of rule.examples ?? []) {
        if (!example.rows[rule.tableId]?.length) return 'Each example needs a proposed record in the table this rule checks.';
        for (const [table, rows] of Object.entries(example.before ?? {}).concat(Object.entries(example.rows))) {
            if (!owned(model, table)) return 'Every example must use a table in this app.';
            if (new Set(rows.map(r => r.id)).size !== rows.length) return 'Use a different id for each example record.';
        }
    }
}

function errorsIn(model: Model, rules: Rule[]) {
    const errors: string[] = [];
    const ids = new Set<string>();
    const parents = new Set<string>();
    for (const rule of rules) {
        if (ids.has(rule.id)) errors.push('Give each business rule its own id.');
        ids.add(rule.id);
        if (rule.kind === 'approval') {
            if (parents.has(rule.tableId)) errors.push('Use one approval rule per table.');
            parents.add(rule.tableId);
        }
        const reason = ruleError(model, rule) || fixtures(rule, model);
        if (reason) errors.push(rule.name + ': ' + reason);
    }
    return errors;
}

export function businessRuleErrors(model: unknown): string[] {
    const input = settingsOf(model);
    if (input === undefined) return [];
    const parsed = settingsSchema.safeParse(input);
    if (!parsed.success) return parsed.error.issues.slice(0, 10).map(i => 'businessRules.' + i.path.join('.') + ': ' + i.message);
    const m = model as Model;
    if (!Array.isArray(m.tables)) return ['A business rule needs app tables.'];
    return [...errorsIn(m, parsed.data.active), ...errorsIn(m, parsed.data.draft ?? [])];
}
