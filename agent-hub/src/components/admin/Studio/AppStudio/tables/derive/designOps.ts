/**
 * Edits of the split wizard's draft (its tables and its rules) from the field editor: a field's
 * name and type, a rule swapped for another kind, a field removed with the rules that fill it,
 * and a field added by hand with a rule that looks for it in the column.
 */
import { addFieldToTable, MULTI_TARGET_KINDS, newRule, ruleTargets } from './deriveModel';
import type { DeriveKind, DeriveRule } from './deriveModel';
import type { ModelField, ModelTable } from '../tablesManagerModel';

/** The wizard's draft: its copy of the tables (with the fields it made) and its rules. */
export interface Design {
    tables: ModelTable[];
    rules: DeriveRule[];
}

function patchField(design: Design, tableId: string, key: string, patch: (f: ModelField) => ModelField): Design {
    return {
        ...design,
        tables: design.tables.map((tb) => (tb.id !== tableId ? tb : { ...tb, fields: (tb.fields || []).map((f) => (f.key === key ? patch(f) : f)) })),
    };
}

export function renameField(design: Design, tableId: string, key: string, name: string): Design {
    return patchField(design, tableId, key, (f) => ({ ...f, name }));
}

/** A new type; a choice field starts with no options (the rules' values become its options on apply). */
export function setFieldType(design: Design, tableId: string, key: string, type: string): Design {
    return patchField(design, tableId, key, (f) => {
        const { options: _drop, ...rest } = f;
        return type === 'select' || type === 'multiselect' ? { ...rest, type, options: Array.isArray(f.options) ? f.options : [] } : { ...rest, type };
    });
}

export function replaceRule(design: Design, rule: DeriveRule): Design {
    return { ...design, rules: design.rules.map((r) => (r.id === rule.id ? rule : r)) };
}

/** The rule as a fresh rule of `kind`, keeping its id, source, field and condition. */
export function setRuleKind(design: Design, ruleId: string, kind: DeriveKind): Design {
    const old = design.rules.find((r) => r.id === ruleId);
    if (!old || old.kind === kind) return design;
    const fresh = newRule(kind, old.from || '', ruleTargets(old)[0] || '');
    return replaceRule(design, { ...fresh, id: old.id, ...(old.when ? { when: old.when } : {}) });
}

/** The rules that fill `key` go; a field the wizard made goes too (`before` is the table as it was). */
export function removeField(design: Design, tableId: string, key: string, before: ModelTable | undefined): Design {
    const rules = design.rules.flatMap((r) => {
        if (MULTI_TARGET_KINDS.includes(r.kind)) {
            const targets = ruleTargets(r).filter((k) => k !== key);
            return targets.length ? [{ ...r, targets }] : [];
        }
        return r.target === key ? [] : [r];
    });
    const had = new Set((before?.fields || []).map((f) => f.key));
    const tables = had.has(key) ? design.tables : design.tables.map((tb) => (tb.id !== tableId ? tb : { ...tb, fields: (tb.fields || []).filter((f) => f.key !== key) }));
    return { tables, rules };
}

/** A text field named `name` and a pattern rule that fills it from `from`; answers the field's key. */
export function addHandField(design: Design, tableId: string, name: string, from: string): { design: Design; key: string | null } {
    const added = addFieldToTable(design.tables, tableId, { name, type: 'text' });
    const key = (added.field?.key as string | undefined) ?? null;
    if (!key) return { design, key: null };
    return { design: { tables: added.tables, rules: [...design.rules, newRule('regex', from, key)] }, key };
}

/** Another pattern rule for `key`, tried only where the rules before it found nothing, after the field's last rule. */
export function addFallbackRule(design: Design, key: string, from: string): Design {
    const rule = { ...newRule('regex', from, key), when: { field: key, op: 'isNull' as const } };
    const last = design.rules.reduce((at, r, i) => (ruleTargets(r).includes(key) ? i : at), design.rules.length - 1);
    return { ...design, rules: [...design.rules.slice(0, last + 1), rule, ...design.rules.slice(last + 1)] };
}
