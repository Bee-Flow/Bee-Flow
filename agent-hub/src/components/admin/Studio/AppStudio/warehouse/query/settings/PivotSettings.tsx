/**
 * Values turned into columns: one row per the chosen columns, and a column per chosen value of another
 * column, filled from a third. The values are offered from the rows of the preview (at most the server's
 * cap), and one that the preview does not show can be typed; each chosen value gets the name of its new
 * column, which can be changed.
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, Select, TextField } from '@/ui/fields';
import Labeled from '../../Labeled';
import { pivotFnText } from '../../models/columnStepText';
import { PIVOT_FNS, toggleValue, typedValue, valuesInPreview, type PivotDraft, type PivotFn, type PivotValue } from '../pivotStepModel';
import { ColumnChecks, ColumnSelect, ROW, type SettingsProps } from './parts';

const MUTED = 'text-xs text-[var(--text-tertiary)]';

const same = (a: PivotValue, b: PivotValue): boolean => JSON.stringify(a) === JSON.stringify(b);

interface PivotSettingsProps extends SettingsProps<PivotDraft> {
    rows: ReadonlyArray<Record<string, unknown>>;
    /** The most values the step may list (0: no cap). */
    max: number;
}

function ValueChoice({ draft, onChange, rows, max, columns, disabled }: PivotSettingsProps) {
    const { t } = useTranslation();
    const [typed, setTyped] = useState('');
    const found = valuesInPreview(rows, draft.column, max);
    const offered = [...found, ...draft.columns.map((c) => c.value).filter((v) => !found.some((f) => same(f, v)))];
    const chosen = (v: PivotValue) => draft.columns.some((c) => same(c.value, v));
    const full = max > 0 && draft.columns.length >= max;
    const typedOk = typedValue(typed, columns.find((c) => c.key === draft.column)?.type);
    const addTyped = () => { if (typedOk !== null && !chosen(typedOk)) onChange(toggleValue(draft, typedOk, true)); setTyped(''); };
    return (
        <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-xs text-[var(--text-secondary)]">{t('studio_steps.pivot.values', 'Values that become columns')}</legend>
            <p className={MUTED}>{found.length ? t('studio_steps.pivot.found', 'Found in the preview (at most {n}).', { n: max || found.length }) : t('studio_steps.pivot.none_found', 'The preview shows no values of this column. Type one below.')}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1" data-testid="pivot-values">
                {offered.map((v) => (
                    <label key={JSON.stringify(v)} className="flex items-center gap-1.5 text-sm text-[var(--text-primary)]">
                        <Checkbox checked={chosen(v)} disabled={disabled || (full && !chosen(v))} onChange={(e) => onChange(toggleValue(draft, v, e.target.checked))} />
                        {String(v)}
                    </label>
                ))}
            </div>
            <div className={ROW}>
                <Labeled label={t('studio_steps.pivot.typed', 'Another value')}>
                    {(id) => <TextField id={id} value={typed} disabled={disabled || full} onChange={(e) => setTyped(e.target.value)} />}
                </Labeled>
                <Button size="sm" type="button" disabled={disabled || full || typedOk === null} onClick={addTyped}>{t('studio_steps.pivot.add_value', 'Add this value')}</Button>
            </div>
        </fieldset>
    );
}

export default function PivotSettings(props: PivotSettingsProps) {
    const { draft, onChange, columns, disabled } = props;
    const { t } = useTranslation();
    // A new column to split by starts without values: those of the old one are no values of it.
    // A column chosen to split by or to fill the new columns leaves the columns that make one row.
    const pickColumn = (column: string) => onChange({ ...draft, column, by: draft.by.filter((k) => k !== column), columns: column === draft.column ? draft.columns : [] });
    const pickValue = (value: string) => onChange({ ...draft, value, by: draft.by.filter((k) => k !== value) });
    return (
        <div className="flex flex-col gap-2">
            <ColumnChecks label={t('studio_steps.pivot.by', 'One row per')} value={draft.by} columns={columns.filter((c) => c.key !== draft.column && c.key !== draft.value)} disabled={disabled} onChange={(by) => onChange({ ...draft, by })} />
            <div className={ROW}>
                <ColumnSelect label={t('studio_steps.pivot.column', 'Column whose values become columns')} value={draft.column} columns={columns} disabled={disabled} blank="" onChange={pickColumn} />
                <ColumnSelect label={t('studio_steps.pivot.value', 'Column with the values')} value={draft.value} columns={columns} disabled={disabled} blank="" onChange={pickValue} />
                <Labeled label={t('studio_steps.pivot.fn', 'How to combine them')}>
                    {(id) => (
                        <Select id={id} value={draft.fn} disabled={disabled} onChange={(e) => onChange({ ...draft, fn: e.target.value as PivotFn })}>
                            {PIVOT_FNS.map((fn) => <option key={fn} value={fn}>{pivotFnText(fn, t)}</option>)}
                        </Select>
                    )}
                </Labeled>
            </div>
            {draft.column ? <ValueChoice {...props} /> : null}
            {draft.columns.map((c, i) => (
                <Labeled key={JSON.stringify(c.value)} label={t('studio_steps.pivot.name', 'Name of the column for {value}', { value: String(c.value) })}>
                    {(id) => <TextField id={id} value={c.name} disabled={disabled} onChange={(e) => onChange({ ...draft, columns: draft.columns.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />}
                </Labeled>
            ))}
            <p className={MUTED}>{t('studio_steps.pivot.hint', 'One row per chosen column, and a column per chosen value. A value that is not chosen is left out. A table with this step is refreshed whole.')}</p>
        </div>
    );
}
