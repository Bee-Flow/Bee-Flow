/**
 * A measure's rule in plain words, for a person who reads it but does not change it here: a
 * condition the form cannot show ("Stage is not one of Won, Lost", "Customer › Region is North").
 * Field names, choice labels and yes/no in the reader's language; never a key or an operator.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { Measure, MeasureModel } from './measuresModel';
import type { ConditionField } from './conditionInput';
import { valueLabel } from './conditionInput';
import { tableByRef } from './measureEdit';
import { fnLabel } from './MeasureForm';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

interface Walked { names: string[]; field: ConditionField | undefined }

/** The names along a path from `tableRef` ("customer.region" → ["Customer", "Region"]) and the field it ends on. */
function walk(model: MeasureModel | null | undefined, tableRef: string, path: string): Walked {
    const names: string[] = [];
    let table = tableByRef(model, tableRef) as { fields?: ConditionField[] } | undefined;
    let field: ConditionField | undefined;
    for (const part of path.split('.')) {
        field = (Array.isArray(table?.fields) ? table.fields : []).find((f) => f.key === part);
        names.push(field?.name || part);
        table = field?.relation?.table ? tableByRef(model, field.relation.table) as { fields?: ConditionField[] } | undefined : undefined;
    }
    return { names, field };
}

function opWords(op: string, t: TranslateFn): string {
    switch (op) {
        case 'eq': return t('studio_measures.op_eq', 'is');
        case 'neq': return t('studio_measures.op_neq', 'is not');
        case 'gt': return t('studio_measures.op_gt', 'is more than');
        case 'gte': return t('studio_measures.op_gte', 'is at least');
        case 'lt': return t('studio_measures.op_lt', 'is less than');
        case 'lte': return t('studio_measures.op_lte', 'is at most');
        case 'in': return t('studio_measures.op_in', 'is one of');
        case 'notIn': return t('studio_measures.op_not_in', 'is not one of');
        case 'isNull': return t('studio_measures.op_is_null', 'is empty');
        case 'isNotNull': return t('studio_measures.op_is_not_null', 'is not empty');
        default: return op;
    }
}

/** One condition of a measure's `where` as a sentence; null for something that is no condition. */
function clauseSentence(clause: unknown, model: MeasureModel | null | undefined, tableRef: string, t: TranslateFn): string | null {
    if (!isObject(clause) || typeof clause.op !== 'string') return null;
    const path = typeof clause.path === 'string' ? clause.path : typeof clause.field === 'string' ? clause.field : null;
    if (!path) return null;
    const { names, field } = walk(model, tableRef, path);
    const yes = t('studio_measures.yes', 'Yes');
    const no = t('studio_measures.no', 'No');
    const values = Array.isArray(clause.value) ? clause.value : clause.value === undefined ? [] : [clause.value];
    const said = values.map((v) => valueLabel(field, v, yes, no)).join(', ');
    return [names.join(' › '), opWords(clause.op, t), said].filter(Boolean).join(' ');
}

/**
 * A measure's rule as a person reads it in the list and the panel: what it does with the rows and
 * of which field ("Adds up a number · Amount"), never `sum(amount)`. A calculation stays its
 * formula: that is how the builder wrote it.
 */
export function ruleInWords(m: Measure, model: MeasureModel | null | undefined, t: TranslateFn): string {
    if (typeof m.calc === 'string') return m.calc;
    const agg = m.agg || {};
    const does = fnLabel(agg.fn || 'count', t);
    if (agg.expr || !agg.field) return does;
    return `${does} · ${walk(model, m.table || '', agg.field).names.join(' › ')}`;
}

/** The roles a measure is hidden from, by their names; "public" is the visitors without an account. */
export function roleNames(keys: string[], model: MeasureModel | null | undefined, t: TranslateFn): string[] {
    const roles = (Array.isArray(model?.roles) ? model.roles : []) as Array<{ key?: string; label?: string; name?: string }>;
    return keys.map((roleKey) => {
        if (roleKey === 'public') return t('studio_measures.role_public', 'visitors without an account');
        const role = roles.find((one) => one.key === roleKey);
        return role?.label || role?.name || roleKey;
    });
}

/** The sentences of the conditions in `clauses` (the ones the form leaves as they are). */
export function clauseSentences(clauses: unknown[], measure: Measure, model: MeasureModel | null | undefined, t: TranslateFn): string[] {
    return clauses.map((c) => clauseSentence(c, model, measure.table || '', t)).filter((s): s is string => !!s);
}
