/**
 * The fields of a measure as a person changes them on the Models tab: its name, what it does with
 * the rows (adds up, counts, averages…), of which table and field, over which date field, and the
 * rows it counts (conditions on fields of its table, each value picked the way its field holds it:
 * ConditionValue.tsx). Plain words only; the saved shape is measureEdit.measureFromDraft. A table
 * the measure names by its id shows as that table (the list offers the tables by key).
 */
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Select, TextField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { Button } from '@/ui/Button';
import type { MeasureModel } from './measuresModel';
import type { FilterDraft, FilterOp, MeasureDraft } from './measureEdit';
import { MEASURE_FNS, dateFieldsOfTable, fieldsForFn, filterFieldsOf, measurableTables, tableByRef } from './measureEdit';
import type { ConditionField } from './conditionInput';
import { opsFor } from './conditionInput';
import ConditionValue from './ConditionValue';

export function fnLabel(fn: string, t: TranslateFn): string {
    switch (fn) {
        case 'sum': return t('studio_measures.fn_sum', 'Adds up a number');
        case 'count': return t('studio_measures.fn_count', 'Counts the rows');
        case 'countDistinct': return t('studio_measures.fn_count_distinct', 'Counts the different values');
        case 'avg': return t('studio_measures.fn_avg', 'Takes the average');
        case 'min': return t('studio_measures.fn_min', 'Takes the lowest value');
        case 'max': return t('studio_measures.fn_max', 'Takes the highest value');
        case 'last': return t('studio_measures.fn_last', 'Takes the latest value');
        case 'first': return t('studio_measures.fn_first', 'Takes the earliest value');
        case 'p50': return t('studio_measures.fn_p50', 'Takes the middle value');
        case 'p90': return t('studio_measures.fn_p90', 'Takes the value 90% of the rows stay under');
        default: return t('studio_measures.fn_other', 'Another rule');
    }
}

function opLabel(op: FilterOp, t: TranslateFn): string {
    switch (op) {
        case 'eq': return t('studio_measures.op_eq', 'is');
        case 'neq': return t('studio_measures.op_neq', 'is not');
        case 'gt': return t('studio_measures.op_gt', 'is more than');
        case 'gte': return t('studio_measures.op_gte', 'is at least');
        case 'lt': return t('studio_measures.op_lt', 'is less than');
        case 'lte': return t('studio_measures.op_lte', 'is at most');
        case 'isNull': return t('studio_measures.op_is_null', 'is empty');
        default: return t('studio_measures.op_is_not_null', 'is not empty');
    }
}

export function Labelled({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="flex flex-col gap-1">
            <span className="text-xs text-[var(--ui-text-muted)]">{label}</span>
            {children}
        </label>
    );
}

export interface MeasureFormProps {
    /** The app, for the rows a condition on a relation offers. */
    appId?: string | null;
    draft: MeasureDraft;
    model: MeasureModel | null | undefined;
    disabled?: boolean;
    onChange: (draft: MeasureDraft) => void;
}

const fieldName = (f: { key: string; name?: string }): string => f.name || f.key;

function FilterRow({ filter, index, appId = null, draft, model, disabled, onChange }: MeasureFormProps & { filter: FilterDraft; index: number }) {
    const { t } = useTranslation();
    const fields = filterFieldsOf(tableByRef(model, draft.table));
    const field = fields.find((f) => f.key === filter.field) as ConditionField | undefined;
    const set = (next: Partial<FilterDraft>) => onChange({ ...draft, filters: draft.filters.map((f, i) => (i === index ? { ...f, ...next } : f)) });
    // Another field: the comparison falls back to "is" where it does not fit, and a value of the old field is never kept.
    const pickField = (key: string) => {
        const next = fields.find((f) => f.key === key) as ConditionField | undefined;
        set({ field: key, value: '', op: opsFor(next, 'eq').includes(filter.op) ? filter.op : 'eq' });
    };
    const n = index + 1;
    return (
        <li className="flex items-center gap-2" data-testid="measure-filter">
            <Select aria-label={t('studio_measures.filter_field', 'Field of condition {n}', { n })} value={filter.field} disabled={disabled} wrapperClassName="flex-1" onChange={(e) => pickField(e.target.value)}>
                <option value="">{t('studio_measures.pick_field', 'Pick a field')}</option>
                {fields.map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
            </Select>
            <Select aria-label={t('studio_measures.filter_op', 'Comparison of condition {n}', { n })} value={filter.op} disabled={disabled} wrapperClassName="w-36" onChange={(e) => set({ op: e.target.value as FilterOp })}>
                {opsFor(field, filter.op).map((op) => <option key={op} value={op}>{opLabel(op, t)}</option>)}
            </Select>
            {filter.op === 'isNull' || filter.op === 'isNotNull' ? null : (
                <ConditionValue appId={appId} model={model} field={field} value={filter.value} label={t('studio_measures.filter_value', 'Value of condition {n}', { n })} disabled={disabled} onChange={(value) => set({ value })} />
            )}
            <IconButton icon={X} label={t('studio_measures.filter_remove', 'Remove condition {n}', { n })} disabled={disabled} onClick={() => onChange({ ...draft, filters: draft.filters.filter((_, i) => i !== index) })} />
        </li>
    );
}

export default function MeasureForm(props: MeasureFormProps) {
    const { draft, model, disabled = false, onChange } = props;
    const { t } = useTranslation();
    const table = tableByRef(model, draft.table);
    // Only the tables a measure may count; a measure saved on another one still shows its own.
    const offered = measurableTables(model);
    const tables = table && !offered.includes(table) ? [table, ...offered] : offered;
    const inputs = fieldsForFn(table, draft.fn);
    const dates = dateFieldsOfTable(table);
    // A new table or function keeps the field only when it can still read it.
    const pickTable = (ref: string) => {
        const next = tableByRef(model, ref);
        const field = fieldsForFn(next, draft.fn).some((f) => f.key === draft.field) ? draft.field : (fieldsForFn(next, draft.fn)[0]?.key ?? '');
        onChange({ ...draft, table: ref, field: draft.fn === 'count' ? '' : field, dateField: dateFieldsOfTable(next)[0]?.key ?? '', filters: [] });
    };
    const pickFn = (fn: string) => {
        const field = fn === 'count' ? '' : fieldsForFn(table, fn).some((f) => f.key === draft.field) ? draft.field : (fieldsForFn(table, fn)[0]?.key ?? '');
        onChange({ ...draft, fn, field });
    };
    return (
        <div className="flex flex-col gap-3" data-testid="measure-form">
            <Labelled label={t('studio_measures.name', 'Name')}>
                <TextField value={draft.name} disabled={disabled} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
            </Labelled>
            <Labelled label={t('studio_measures.table', 'Table')}>
                <Select value={table ? (table.key || table.id) : draft.table} disabled={disabled} onChange={(e) => pickTable(e.target.value)}>
                    {table ? null : <option value={draft.table}>{t('studio_measures.pick_table', 'Pick a table')}</option>}
                    {tables.map((tb) => <option key={tb.key || tb.id} value={tb.key || tb.id}>{tb.name || tb.key}</option>)}
                </Select>
                {offered.length ? null : <p className="text-xs text-[var(--ui-text-muted)]" data-testid="measure-no-tables">{t('studio_measures.no_measurable_tables', 'There is no table a measure can count yet. Make a model table from the loaded data first.')}</p>}
            </Labelled>
            <Labelled label={t('studio_measures.what_it_does', 'What it does with the rows')}>
                <Select value={draft.fn} disabled={disabled} onChange={(e) => pickFn(e.target.value)}>
                    {(MEASURE_FNS as readonly string[]).includes(draft.fn) ? null : <option value={draft.fn}>{fnLabel(draft.fn, t)}</option>}
                    {MEASURE_FNS.map((fn) => <option key={fn} value={fn}>{fnLabel(fn, t)}</option>)}
                </Select>
            </Labelled>
            {draft.fn === 'count' ? null : (
                <Labelled label={t('studio_measures.field', 'Of the field')}>
                    <Select value={draft.field} disabled={disabled} onChange={(e) => onChange({ ...draft, field: e.target.value })}>
                        <option value="">{t('studio_measures.pick_field', 'Pick a field')}</option>
                        {inputs.map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
                    </Select>
                    {table && !inputs.length ? (
                        <p className="text-xs text-[var(--ui-text-muted)]" data-testid="measure-no-fields">
                            {t('studio_measures.no_fields_for_fn', 'This table has no field this can read. Pick another table, or count the rows.')}
                        </p>
                    ) : null}
                </Labelled>
            )}
            <Labelled label={t('studio_measures.date_field', 'Date')}>
                <Select value={draft.dateField} disabled={disabled} onChange={(e) => onChange({ ...draft, dateField: e.target.value })}>
                    <option value="">{t('studio_measures.no_date', 'No date: one total')}</option>
                    {dates.map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
                </Select>
            </Labelled>
            <div className="flex flex-col gap-2">
                <span className="text-xs text-[var(--ui-text-muted)]">{t('studio_measures.where', 'Only rows where')}</span>
                {draft.filters.length ? (
                    <ul className="flex flex-col gap-2">
                        {draft.filters.map((f, i) => <FilterRow key={i} {...props} filter={f} index={i} />)}
                    </ul>
                ) : <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_measures.every_row', 'Every row of the table counts.')}</p>}
                <div>
                    <Button size="sm" variant="ghost" disabled={disabled || !table} onClick={() => onChange({ ...draft, filters: [...draft.filters, { field: '', op: 'eq', value: '' }] })}>
                        {t('studio_measures.filter_add', 'Add a condition')}
                    </Button>
                </div>
            </div>
        </div>
    );
}
