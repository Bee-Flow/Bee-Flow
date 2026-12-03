// The inputs of a Word template's form, one per field: a text box, a list of rows with a box per column (rows can be
// added and taken away), or a tick for a yes/no choice. The field's explanation from the template sits under its label.

import { Plus, X } from 'lucide-react';
import { useId } from 'react';
import type { WordField } from '@/api/queries/wordTemplates';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, TextField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { labelOfKey, withRow, type WordRow, type WordValue, type WordValues } from './wordFieldValues';

const LABEL = cx('font-medium text-[var(--ui-text)]', TEXT_SM);
const HELP = cx('text-[var(--ui-text-muted)]', TEXT_XS);

function TextInput({ field, value, onChange }: { field: Extract<WordField, { kind: 'text' }>; value: string; onChange: (v: string) => void }) {
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{labelOfKey(field.key)}</label>
            {field.help && <span id={`${id}-help`} className={HELP}>{field.help}</span>}
            <TextField id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={field.help ? `${id}-help` : undefined} data-testid={`word-field-${field.key}`} />
        </div>
    );
}

function YesNoInput({ field, value, onChange }: { field: Extract<WordField, { kind: 'yesno' }>; value: boolean; onChange: (v: boolean) => void }) {
    const id = useId();
    return (
        <div className="flex items-start gap-2">
            <Checkbox id={id} checked={value} onChange={(e) => onChange(e.target.checked)} className="mt-0.5" data-testid={`word-field-${field.key}`} />
            <label htmlFor={id} className="flex flex-col">
                <span className={LABEL}>{labelOfKey(field.key)}</span>
                {field.help && <span className={HELP}>{field.help}</span>}
            </label>
        </div>
    );
}

function ListInput({ field, rows, onChange }: { field: Extract<WordField, { kind: 'list' }>; rows: WordRow[]; onChange: (rows: WordRow[]) => void }) {
    const { t } = useTranslation();
    const set = (at: number, key: string, cell: string) => onChange(rows.map((row, i) => (i === at ? { ...row, [key]: cell } : row)));
    return (
        <fieldset className="flex min-w-0 flex-col gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-3" data-testid={`word-field-${field.key}`}>
            <legend className={cx('px-1', LABEL)}>{labelOfKey(field.key)}</legend>
            {field.help && <span className={HELP}>{field.help}</span>}
            {rows.map((row, at) => (
                <div key={at} role="group" aria-label={t('documents_templates.fill.row', 'Row {n}', { n: at + 1 })} className="flex items-end gap-2">
                    <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
                        {field.columns.map((c) => (
                            <label key={c.key} className="flex min-w-0 flex-col gap-1">
                                <span className={HELP}>{labelOfKey(c.key)}</span>
                                <TextField value={row[c.key] ?? ''} onChange={(e) => set(at, c.key, e.target.value)} title={c.help || undefined} />
                            </label>
                        ))}
                    </div>
                    <IconButton icon={X} size="sm" label={t('documents_templates.fill.remove_row', 'Remove row {n}', { n: at + 1 })}
                        disabled={rows.length === 1} onClick={() => onChange(rows.filter((_, i) => i !== at))} />
                </div>
            ))}
            <span><Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange(withRow(rows, field.columns))}>{t('documents_templates.fill.add_row', 'Add a row')}</Button></span>
        </fieldset>
    );
}

/** Every field of the template, in the order the document has them. */
export default function WordFieldInputs({ fields, values, onChange }: { fields: readonly WordField[]; values: WordValues; onChange: (key: string, value: WordValue) => void }) {
    return (
        <div className="flex flex-col gap-4" data-testid="word-fields">
            {fields.map((f) => {
                const v = values[f.key];
                if (f.kind === 'list') return <ListInput key={f.key} field={f} rows={Array.isArray(v) ? v : []} onChange={(rows) => onChange(f.key, rows)} />;
                if (f.kind === 'yesno') return <YesNoInput key={f.key} field={f} value={v === true} onChange={(b) => onChange(f.key, b)} />;
                return <TextInput key={f.key} field={f} value={typeof v === 'string' ? v : ''} onChange={(s) => onChange(f.key, s)} />;
            })}
        </div>
    );
}
