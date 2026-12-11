import { useState } from 'react';
import { boolValue, dateInputValue, listValue, optionPairs, type RowField } from './rowValues';
import { importableFields, type ImportTable } from './spreadsheetPaste';
import { isWholeNumberField, numberProblemText } from './numberInput';
import { numberDraft, readNumber } from '@/utils/localeNumber';
import useTranslation from '@/hooks/useTranslation';
import type { TableColumn } from '../inspector/aiFieldMatching';

/**
 * App Studio — the editor for ONE cell of ONE row, chosen by the column's type.
 *
 * A column the designer declared as a choice edits as a dropdown, a yes/no as a
 * checkbox and a date as a date picker — a text box for all of them would let a
 * value in that the column cannot hold. A typed value commits on blur or Enter
 * and Escape leaves it as it was (the idiom the runtime's data grid uses for
 * its inline edits); `live` commits every keystroke instead, which is what the
 * not-yet-sent draft row needs.
 */

const CELL_CLS = 'w-full rounded-md px-2 py-1 text-sm border bg-[var(--bg-primary)] '
    + 'border-[var(--border-default)] text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-hover)] '
    + 'focus:border-[var(--accent-primary)]';

const INPUT_TYPE: Record<string, string> = { date: 'date', datetime: 'datetime-local' };

/** A row of the table a relation cell points at. */
interface RelationRecord {
    id?: unknown;
    [key: string]: unknown;
}

/** The label a relation cell shows for a row of the table it points at. */
export function relationLabel(record: RelationRecord, targetTable: ImportTable | null | undefined, displayField?: string) {
    // The column the author picked on the relation, when this record has a value in it.
    const chosen = displayField ? record?.[displayField] : null;
    if (chosen != null && chosen !== '') return String(chosen);
    const textField = importableFields(targetTable?.fields)
        .find((f) => (f.type === 'text' || f.type === 'select') && record?.[f.key]);
    if (textField) return String(record[textField.key]);
    return String(record?.id ?? '');
}

interface ChoiceCellProps {
    field: RowField | null;
    value: string | number | null | undefined;
    onCommit: (value: string | null) => void;
    disabled: boolean;
    autoFocus: boolean;
    ariaLabel: string;
}

function ChoiceCell({ field, value, onCommit, disabled, autoFocus, ariaLabel }: ChoiceCellProps) {
    const options = optionPairs(field);
    const current = value == null ? '' : String(value);
    // A value that is no longer among the choices stays visible instead of
    // silently resetting to blank the next time the cell is touched.
    const extra = current && !options.some((o) => o.value === current) ? [{ value: current, label: current }] : [];
    return (
        <select
            className={CELL_CLS}
            value={current}
            autoFocus={autoFocus}
            disabled={disabled}
            aria-label={ariaLabel}
            onChange={(e) => onCommit(e.target.value === '' ? null : e.target.value)}
        >
            <option value="">—</option>
            {[...options, ...extra].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
    );
}

/**
 * Ticking a choice must not end the edit — a multi-select cell collects its
 * choices locally and hands the whole list over at once (onDone), unless the
 * caller wants every tick (onChange, the draft row).
 */
interface MultiChoiceCellProps {
    field: RowField | null;
    value: unknown;
    onChange?: ((picked: string[]) => void) | null;
    onDone?: ((picked: string[]) => void) | null;
    disabled: boolean;
    ariaLabel: string;
}

function MultiChoiceCell({ field, value, onChange, onDone, disabled, ariaLabel }: MultiChoiceCellProps) {
    const { t } = useTranslation();
    const options = optionPairs(field);
    const [picked, setPicked] = useState(() => listValue(value).map(String));
    const toggle = (v: string) => {
        const next = picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v];
        setPicked(next);
        onChange?.(next);
    };
    return (
        <div
            className="flex flex-col gap-1 rounded-md border p-1.5 border-[var(--border-default)] bg-[var(--bg-primary)]"
            role="group"
            aria-label={ariaLabel}
        >
            {options.length === 0 ? (
                <span className="text-xs text-[var(--text-tertiary)]">{t('studio_apps_tables.cell.no_choices', 'This column has no choices yet.')}</span>
            ) : options.map((o) => (
                <label key={o.value} className="inline-flex items-center gap-1.5 text-xs cursor-pointer text-[var(--text-primary)]">
                    <input
                        type="checkbox"
                        className="accent-[var(--accent-primary)]"
                        checked={picked.includes(o.value)}
                        disabled={disabled}
                        onChange={() => toggle(o.value)}
                    />
                    {o.label}
                </label>
            ))}
            {onDone ? (
                <button
                    type="button"
                    onClick={() => onDone(picked)}
                    className="mt-0.5 self-start rounded-md border px-2 py-0.5 text-xs border-[var(--border-default)] text-[var(--text-secondary)]"
                >
                    {t('studio_apps_tables.cell.done', 'Done')}
                </button>
            ) : null}
        </div>
    );
}

interface TypedCellProps {
    field: TableColumn & RowField;
    value?: string | number | null;
    onCommit: (value: unknown) => void;
    onCancel?: () => void;
    /** A typed number that cannot be read: its sentence, and null once it reads again. */
    onProblem?: (problem: string | null) => void;
    disabled: boolean;
    live: boolean;
    autoFocus: boolean;
    label: string;
}

/**
 * A number is typed as text and read the way the person's language writes numbers
 * (@/utils/localeNumber): a browser number box reads "12,5" its own way and stored 125.
 * What cannot be read is never committed: the cell says why, under it, naming the field.
 */
/** The bounds a number field's rules give it, for the keypad and a screen reader. */
function boundsOf(field: TypedCellProps['field']): { min: number | undefined; max: number | undefined } {
    const rules = (field as { validation?: { min?: unknown; max?: unknown } }).validation;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    return { min: num(rules?.min), max: num(rules?.max) };
}

function TypedCell({ field, value, onCommit, onCancel, onProblem, disabled, live, autoFocus, label }: TypedCellProps) {
    const { t, resolvedLocale } = useTranslation();
    const isNumber = field.type === 'number';
    const whole = isWholeNumberField(field);
    const [draft, setDraft] = useState(() => {
        if (field.type === 'date' || field.type === 'datetime') return dateInputValue(value, field.type);
        return isNumber ? numberDraft(value, resolvedLocale) : (value ?? '');
    });
    const [problem, setProblem] = useState<string | null>(null);
    // While typing in the new-row line the problem is held back until the cell is left ("-" on its way to "-5").
    const [left, setLeft] = useState(!live);
    const say = (next: string | null) => { setProblem(next); onProblem?.(next); };
    const { min, max } = boundsOf(field);
    const shown = left ? problem : null;

    const emit = (raw: string | number) => {
        if (!isNumber) { onCommit(raw === '' ? null : raw); return; }
        const read = readNumber(raw, resolvedLocale, { integer: whole });
        if (!read.ok) { say(numberProblemText(t, read.problem, String(raw).trim(), label, resolvedLocale)); return; }
        say(null);
        onCommit(read.value);
    };

    return (
        <span className="flex flex-col gap-0.5">
            <input
                className={CELL_CLS}
                type={isNumber ? 'text' : (INPUT_TYPE[field.type] || 'text')}
                // A phone's decimal keypad has no minus key: only for a field that cannot go below zero.
                inputMode={isNumber ? (min !== undefined && min >= 0 ? (whole ? 'numeric' : 'decimal') : 'text') : undefined}
                role={isNumber ? 'spinbutton' : undefined}
                aria-valuemin={isNumber ? min : undefined}
                aria-valuemax={isNumber ? max : undefined}
                value={draft ?? ''}
                autoFocus={autoFocus}
                disabled={disabled}
                aria-label={label}
                aria-invalid={shown ? true : undefined}
                spellCheck={false}
                onChange={(ev) => {
                    setDraft(ev.target.value);
                    if (live) { setLeft(false); emit(ev.target.value); }
                }}
                onBlur={live ? () => setLeft(true) : () => emit(draft)}
                onKeyDown={(ev) => {
                    if (ev.key === 'Enter') { ev.preventDefault(); ev.currentTarget.blur(); }
                    if (ev.key === 'Escape') { ev.preventDefault(); say(null); onCancel?.(); }
                }}
            />
            {shown ? <span className="text-xs text-[var(--error)]" role="alert">{shown}</span> : null}
        </span>
    );
}

interface RowCellEditorProps {
    field: TableColumn & RowField;
    value?: string | number | null;
    onCommit: (value: unknown) => void;
    onCancel?: () => void;
    /** A typed value that cannot be read (a number): its sentence, null once it reads (the draft row holds its Add). */
    onProblem?: (problem: string | null) => void;
    relationRows?: RelationRecord[] | null;
    relationTable?: ImportTable | null;
    disabled?: boolean;
    live?: boolean;
    autoFocus?: boolean;
}

export default function RowCellEditor({
    field, value, onCommit, onCancel, onProblem, relationRows, relationTable,
    disabled = false, live = false, autoFocus = false,
}: RowCellEditorProps) {
    const label = `${field.name || field.key}`;

    if (field.type === 'bool') {
        return (
            <input
                type="checkbox"
                className="accent-[var(--accent-primary)]"
                checked={boolValue(value)}
                disabled={disabled}
                aria-label={label}
                onChange={(e) => onCommit(e.target.checked)}
            />
        );
    }
    if (field.type === 'select') {
        return <ChoiceCell field={field} value={value} onCommit={onCommit} disabled={disabled} autoFocus={autoFocus} ariaLabel={label} />;
    }
    if (field.type === 'multiselect') {
        return (
            <MultiChoiceCell
                field={field}
                value={value}
                onChange={live ? onCommit : null}
                onDone={live ? null : onCommit}
                disabled={disabled}
                ariaLabel={label}
            />
        );
    }
    if (field.type === 'relation') {
        const choices = (relationRows || []).map((r) => ({ value: String(r.id), label: relationLabel(r, relationTable, (field as { relation?: { displayField?: string } | null }).relation?.displayField) }));
        return (
            <ChoiceCell
                field={{ ...field, options: choices }}
                value={value}
                onCommit={onCommit}
                disabled={disabled}
                autoFocus={autoFocus}
                ariaLabel={label}
            />
        );
    }
    return (
        <TypedCell
            field={field}
            value={value}
            onCommit={onCommit}
            onCancel={onCancel}
            onProblem={onProblem}
            disabled={disabled}
            live={live}
            autoFocus={autoFocus}
            label={label}
        />
    );
}
