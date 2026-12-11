/**
 * The value of one condition of a measure, picked the way its field holds values
 * (conditionInput.ts): a choice by its label, yes or no, a date, a number, a row of the related
 * table by its name, or plain text. What is stored is the key the field holds.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import useTranslation from '@/hooks/useTranslation';
import { Select, TextField } from '@/ui/fields';
import type { MeasureModel } from './measuresModel';
import type { ConditionField } from './conditionInput';
import { choicesOf, valueInputOf } from './conditionInput';
import { tableByRef } from './measureEdit';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** How many rows of a related table the list offers at once; the search finds the others. */
const RELATION_ROWS = 200;

interface RelatedTable { id?: string; key?: string; fields?: Array<{ key?: string; type?: string }> }

/** The field a row of `table` is named by: the relation's display field, else its first text field. */
function nameFieldOf(table: RelatedTable | undefined, displayField: string | undefined): string | null {
    const fields = Array.isArray(table?.fields) ? table.fields : [];
    if (displayField && fields.some((f) => f.key === displayField)) return displayField;
    return fields.find((f) => f.type === 'text' && typeof f.key === 'string')?.key ?? null;
}

/**
 * The reads of the choices: the first rows whose name holds the search, and the stored row by its
 * id, wherever it stands in the table. Only the name field is read.
 */
function relationReads(tableId: string, nameField: string | null, search: string, selected: string): Obj[] {
    const fields = nameField ? { fields: [nameField] } : {};
    const words = search.trim();
    const found = words && nameField ? { filters: [{ field: nameField, op: 'search', value: words }] } : {};
    const rows = { id: 'rows', kind: 'records', tableId, ...fields, limit: RELATION_ROWS, ...found };
    if (!selected) return [rows];
    return [rows, { id: 'selected', kind: 'records', tableId, ...fields, filters: [{ field: 'id', op: 'eq', value: selected }], limit: 1 }];
}

/** The rows of one answer as choices: their id, named by their name field. */
function choicesOfRows(result: unknown, nameField: string | null): Array<{ value: string; label: string }> {
    const rows = isObject(result) && isObject(result.data) && Array.isArray(result.data.rows) ? result.data.rows.filter(isObject) : [];
    return rows.filter((r) => r.id != null).map((r) => ({ value: String(r.id), label: nameField && r[nameField] != null && r[nameField] !== '' ? String(r[nameField]) : String(r.id) }));
}

/** The rows of the related table as choices, the stored one always among them. */
function useRelatedRows(appId: string | null, model: MeasureModel | null | undefined, field: ConditionField | undefined, search: string, selected: string) {
    const table = field?.relation?.table ? tableByRef(model, field.relation.table) as RelatedTable | undefined : undefined;
    const tableId = table?.id || table?.key || null;
    const nameField = nameFieldOf(table, field?.relation?.displayField);
    const words = useDebouncedValue(search, 300);
    return useQuery({
        queryKey: ['studio-measure-relation-rows', appId, tableId, nameField, words, selected],
        enabled: !!appId && !!tableId,
        staleTime: 60_000,
        queryFn: async ({ signal }) => {
            const body = await apiJson<'POST /api/studio-apps/{id}/data/batch', { results?: unknown }>('POST /api/studio-apps/{id}/data/batch', {
                params: { id: String(appId) }, body: { reads: relationReads(String(tableId), nameField, words, selected) }, init: { signal },
            });
            const results = Array.isArray(body.results) ? body.results : [];
            const found = choicesOfRows(results.find((r) => isObject(r) && r.id === 'rows'), nameField);
            const stored = choicesOfRows(results.find((r) => isObject(r) && r.id === 'selected'), nameField);
            return [...stored.filter((c) => !found.some((one) => one.value === c.value)), ...found];
        },
    });
}

export interface ConditionValueProps {
    appId: string | null;
    model: MeasureModel | null | undefined;
    field: ConditionField | undefined;
    value: string;
    label: string;
    disabled?: boolean;
    onChange: (value: string) => void;
}

/** The choices of a select with the stored value kept when it is no choice (a value typed before the list). */
function ChoiceSelect({ choices, value, label, disabled, onChange }: { choices: Array<{ value: string; label: string }>; value: string; label: string; disabled: boolean; onChange: (v: string) => void }) {
    const { t } = useTranslation();
    const known = value === '' || choices.some((c) => c.value === value);
    return (
        <Select aria-label={label} value={value} disabled={disabled} wrapperClassName="w-36" onChange={(e) => onChange(e.target.value)}>
            <option value="">{t('studio_measures.pick_choice', 'Pick a value')}</option>
            {known ? null : <option value={value}>{t('studio_measures.unknown_choice', '{value} (no choice of this field)', { value })}</option>}
            {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
    );
}

/** A row of the related table: a search over its name, and the rows it finds, the stored one first. */
function RelationSelect(props: ConditionValueProps) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const rows = useRelatedRows(props.appId, props.model, props.field, search, props.value);
    return (
        <span className="flex items-center gap-1">
            <TextField
                aria-label={t('studio_measures.relation_search', 'Search {label}', { label: props.label })}
                placeholder={t('studio_measures.relation_search_placeholder', 'Search')}
                value={search} disabled={!!props.disabled} className="w-24" onChange={(e) => setSearch(e.target.value)}
            />
            <ChoiceSelect choices={rows.data ?? []} value={props.value} label={props.label} disabled={!!props.disabled} onChange={props.onChange} />
        </span>
    );
}

export default function ConditionValue(props: ConditionValueProps) {
    const { t } = useTranslation();
    const { field, value, label, disabled = false, onChange } = props;
    const input = valueInputOf(field);
    if (input === 'choice') return <ChoiceSelect choices={choicesOf(field)} value={value} label={label} disabled={disabled} onChange={onChange} />;
    if (input === 'yesno') {
        const choices = [{ value: 'true', label: t('studio_measures.yes', 'Yes') }, { value: 'false', label: t('studio_measures.no', 'No') }];
        return <ChoiceSelect choices={choices} value={value} label={label} disabled={disabled} onChange={onChange} />;
    }
    if (input === 'relation') return <RelationSelect {...props} />;
    const type = input === 'date' ? 'date' : input === 'number' ? 'number' : 'text';
    return <TextField aria-label={label} type={type} value={value} disabled={disabled} className="w-36" onChange={(e) => onChange(e.target.value)} />;
}
