/**
 * The small pieces the settings of a step are made of: a choice of one column, a choice of several,
 * a choice of a raw table, and the props every settings form takes. Names of columns are the plan's
 * own, shown as they are.
 */
import { Checkbox, Select } from '@/ui/fields';
import type { RecipeColumn } from '@/api/studioWarehouseModels';
import Labeled from '../../Labeled';
import type { RawTableInfo, StepDraft } from '../stepModel';

export interface SettingsProps<D extends StepDraft> {
    draft: D;
    onChange: (draft: D) => void;
    /** The columns of the step before: what the step may read. */
    columns: RecipeColumn[];
    rawTables: RawTableInfo[];
    disabled?: boolean;
}

export const ROW = 'flex flex-wrap items-end gap-2';

export function ColumnSelect({ label, value, columns, onChange, disabled, blank }: { label: string; value: string; columns: ReadonlyArray<{ key: string }>; onChange: (key: string) => void; disabled?: boolean; blank?: string }) {
    return (
        <Labeled label={label}>
            {(id) => (
                <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                    {blank !== undefined ? <option value="">{blank}</option> : null}
                    {columns.map((c) => <option key={c.key} value={c.key}>{c.key}</option>)}
                </Select>
            )}
        </Labeled>
    );
}

/** Several columns, each a checkbox: the chosen ones in the order the columns have. */
export function ColumnChecks({ label, value, columns, onChange, disabled }: { label: string; value: string[]; columns: ReadonlyArray<{ key: string }>; onChange: (keys: string[]) => void; disabled?: boolean }) {
    const toggle = (key: string, on: boolean) => onChange(columns.map((c) => c.key).filter((k) => (k === key ? on : value.includes(k))));
    return (
        <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-xs text-[var(--text-secondary)]">{label}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
                {columns.map((c) => (
                    <label key={c.key} className="flex items-center gap-1.5 text-sm text-[var(--text-primary)]">
                        <Checkbox checked={value.includes(c.key)} disabled={disabled} onChange={(e) => toggle(c.key, e.target.checked)} />
                        {c.key}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

/** A raw table chosen by name. */
export function TableSelect({ label, value, rawTables, onChange, disabled }: { label: string; value: string; rawTables: RawTableInfo[]; onChange: (id: string) => void; disabled?: boolean }) {
    return (
        <Labeled label={label}>
            {(id) => (
                <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                    {rawTables.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
            )}
        </Labeled>
    );
}
