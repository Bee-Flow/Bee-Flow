/**
 * The fields of a data test (./DataTestDrawer.tsx): the grids of rows a person gives and expects,
 * the counts, who asks and how a measure is split. Each grid is a small table of text boxes: a
 * box left empty is not given and not compared.
 */
import { Plus, X } from 'lucide-react';
import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, Select, TextField } from '@/ui/fields';
import type { Cells, Column, TotalForm } from './dataTestForm';

const LABEL = 'text-xs font-medium text-[var(--ui-text-muted)]';
const HELP = 'text-xs text-[var(--ui-text-subtle)]';

interface GridProps {
    label: string;
    help?: string;
    columns: Column[];
    rows: Cells;
    disabled?: boolean;
    onChange: (rows: Cells) => void;
    testId: string;
}

function GridCell({ column, row, value, disabled, onChange }: { column: Column; row: number; value: string; disabled?: boolean; onChange: (value: string) => void }) {
    const { t } = useTranslation();
    const label = `${column.name} ${row + 1}`;
    if (column.type === 'boolean') return (
        <Select aria-label={label} wrapperClassName="w-full min-w-[6rem]" value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
            <option value="">{t('studio_tests.data_empty', '(empty)')}</option>
            <option value="true">{t('studio_tests.sample_true', 'Yes')}</option>
            <option value="false">{t('studio_tests.sample_false', 'No')}</option>
        </Select>
    );
    return <TextField aria-label={label} className="w-full min-w-[6rem]" value={value} disabled={disabled}
        inputMode={column.type === 'number' ? 'decimal' : undefined} onChange={e => onChange(e.target.value)} />;
}

/** Rows of text boxes under their column names, with a way to add and remove a row. */
export function RowsGrid({ label, help, columns, rows, disabled, onChange, testId }: GridProps) {
    const { t } = useTranslation();
    const set = (r: number, c: number, value: string) => onChange(rows.map((row, i) => (i === r ? columns.map((_x, j) => (j === c ? value : row[j] ?? '')) : row)));
    const blank = () => columns.map(() => '');
    return (
        <section className="flex flex-col gap-1" data-testid={testId}>
            <h3 className={LABEL}>{label}</h3>
            {help ? <p className={HELP}>{help}</p> : null}
            {columns.length ? (
                <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                        <thead>
                            <tr>
                                {columns.map((c) => <th key={c.key} scope="col" className="px-1 pb-1 text-left font-medium text-[var(--ui-text-muted)]">{c.name}</th>)}
                                <th aria-hidden="true" className="w-8" />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row, r) => (
                                <tr key={r}>
                                    {columns.map((c, i) => (
                                        <td key={c.key} className="p-0.5">
                                            <GridCell column={c} row={r} value={row[i] ?? ''} disabled={disabled} onChange={value => set(r, i, value)} />
                                        </td>
                                    ))}
                                    <td className="p-0.5">
                                        <button
                                            type="button" disabled={disabled} aria-label={t('studio_tests.rows_remove', 'Remove row {n}', { n: r + 1 })}
                                            className="inline-flex size-7 items-center justify-center rounded text-[var(--ui-text-subtle)] hover:text-[var(--ui-danger)] disabled:opacity-50"
                                            onClick={() => onChange(rows.filter((_x, i) => i !== r))}
                                        >
                                            <X className="size-3.5" aria-hidden="true" />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : <p className={HELP}>{t('studio_tests.rows_no_columns', 'There are no columns to fill in here.')}</p>}
            <div>
                <Button size="sm" icon={Plus} onClick={() => onChange([...rows, blank()])} disabled={disabled || !columns.length}>{t('studio_tests.rows_add', 'Add a row')}</Button>
            </div>
        </section>
    );
}

interface CountProps { label: string; value: string; disabled?: boolean; onChange: (v: string) => void; help?: string }

/** A whole number a run must come to; left empty it is not checked. */
export function CountField({ label, value, disabled, onChange, help }: CountProps) {
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{label}</label>
            <TextField id={id} inputMode="numeric" className="w-32" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
            {help ? <p className={HELP}>{help}</p> : null}
        </div>
    );
}

/** What the test is about: a source, a model table or a measure, by its name. */
export function TargetField({ label, value, options, disabled, onChange }: { label: string; value: string; options: Array<{ key: string; name: string }>; disabled?: boolean; onChange: (v: string) => void }) {
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{label}</label>
            <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                {options.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}
            </Select>
        </div>
    );
}

/** Whether the order of the rows counts. */
export function OrderedField({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <label htmlFor={id} className="flex items-center gap-2 text-xs text-[var(--ui-text-muted)]">
            <Checkbox id={id} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
            {t('studio_tests.rows_ordered', 'The order of the rows counts')}
        </label>
    );
}

/** Who asks (a persona of the test data) and the field the answer is split by. */
export function QuestionFields({ as, splitBy, hidden, fields, disabled, onAs, onSplit, onHidden }: { as: string; splitBy: string; hidden: boolean; fields: Column[]; disabled?: boolean; onAs: (v: string) => void; onSplit: (v: string) => void; onHidden: (v: boolean) => void }) {
    const { t } = useTranslation();
    const asId = useId();
    const splitId = useId();
    const hiddenId = useId();
    return (
        <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-1">
                <label htmlFor={splitId} className={LABEL}>{t('studio_tests.measure_split', 'Split by')}</label>
                <Select id={splitId} value={splitBy} disabled={disabled} onChange={(e) => onSplit(e.target.value)}>
                    <option value="">{t('studio_tests.measure_no_split', 'No split: one number')}</option>
                    {fields.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
                </Select>
            </div>
            <div className="flex flex-col gap-1">
                <label htmlFor={asId} className={LABEL}>{t('studio_tests.measure_as', 'Asked by (a persona of the test data)')}</label>
                <TextField id={asId} className="w-56" value={as} disabled={disabled} onChange={(e) => onAs(e.target.value)} />
                <p className={HELP}>{t('studio_tests.measure_as_help', 'Left empty, the owner of the test copy asks and sees every measure.')}</p>
            </div>
            <label htmlFor={hiddenId} className="flex basis-full items-center gap-2 text-xs text-[var(--ui-text-muted)]">
                <Checkbox id={hiddenId} checked={hidden} disabled={disabled} onChange={(e) => onHidden(e.target.checked)} />
                {t('studio_tests.measure_hidden_check', 'This measure must stay hidden from this persona')}
            </label>
        </div>
    );
}

interface TotalsProps { totals: TotalForm[]; fields: Column[]; disabled?: boolean; onChange: (totals: TotalForm[]) => void }

/** The sums a recipe test checks: a number column, the column the sum is per group of, and the numbers. */
export function TotalsField({ totals, fields, disabled, onChange }: TotalsProps) {
    const { t } = useTranslation();
    const numbers = fields.filter((f) => f.type === 'number');
    const set = (i: number, patch: Partial<TotalForm>) => onChange(totals.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    return (
        <section className="flex flex-col gap-2" data-testid="totals">
            <h3 className={LABEL}>{t('studio_tests.sums_title', 'Sums per group')}</h3>
            <p className={HELP}>{t('studio_tests.sums_help', 'Check the sum of a column, whole or per group of another column. Per group, write one group per line as name = number.')}</p>
            {totals.map((row, i) => (
                <div key={i} className="flex flex-wrap items-start gap-2" data-testid="total-row">
                    <Select aria-label={t('studio_tests.sums_column', 'Sum of')} value={row.column} disabled={disabled} onChange={(e) => set(i, { column: e.target.value })}>
                        <option value="">{t('studio_tests.sums_column', 'Sum of')}</option>
                        {numbers.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
                    </Select>
                    <Select aria-label={t('studio_tests.sums_by', 'Per group of')} value={row.by} disabled={disabled} onChange={(e) => set(i, { by: e.target.value })}>
                        <option value="">{t('studio_tests.sums_no_group', 'The whole table')}</option>
                        {fields.filter((f) => f.type !== 'number').map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
                    </Select>
                    <textarea
                        aria-label={t('studio_tests.sums_is', 'Must be')} rows={row.by ? 3 : 1} value={row.is} disabled={disabled}
                        className="min-w-[10rem] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 py-1 text-xs"
                        onChange={(e) => set(i, { is: e.target.value })}
                    />
                    <button
                        type="button" disabled={disabled} aria-label={t('studio_tests.sums_remove', 'Remove sum {n}', { n: i + 1 })}
                        className="inline-flex size-7 items-center justify-center rounded text-[var(--ui-text-subtle)] hover:text-[var(--ui-danger)] disabled:opacity-50"
                        onClick={() => onChange(totals.filter((_x, j) => j !== i))}
                    >
                        <X className="size-3.5" aria-hidden="true" />
                    </button>
                </div>
            ))}
            <div>
                <Button size="sm" icon={Plus} onClick={() => onChange([...totals, { column: '', by: '', is: '' }])} disabled={disabled || !numbers.length}>{t('studio_tests.sums_add', 'Add a sum')}</Button>
            </div>
        </section>
    );
}
