/**
 * Read columns as another type: a text as a number (with the decimal sign of the column), a date or
 * a date and time (with the order a date in digits is written in), or yes/no; any value as text.
 * A value that cannot be read becomes empty and is counted beside the step.
 */
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import Labeled from '../../Labeled';
import { DATE_ORDERS, DECIMAL_SIGNS, RETYPE_TARGETS, isTextColumn, type RetypeItem } from '../columnStepModel';
import type { StepDraft } from '../stepModel';
import { ColumnSelect, ROW, type SettingsProps } from './parts';

type Draft = Extract<StepDraft, { kind: 'retype' }>;
type T = ReturnType<typeof useTranslation>['t'];

function targetText(to: string, t: T): string {
    const words: Record<string, string> = {
        number: t('studio_query.retype.to_number', 'A number'), date: t('studio_query.retype.to_date', 'A date'), datetime: t('studio_query.retype.to_datetime', 'A date and time'),
        bool: t('studio_query.retype.to_bool', 'Yes or no'), text: t('studio_query.retype.to_text', 'Text'),
    };
    return words[to] ?? to;
}

function orderText(order: string, t: T): string {
    const words: Record<string, string> = {
        dmy: t('studio_query.retype.dmy', 'Day, month, year (31-12-2026)'), mdy: t('studio_query.retype.mdy', 'Month, day, year (12/31/2026)'), ymd: t('studio_query.retype.ymd', 'Year, month, day (2026-12-31)'),
    };
    return words[order] ?? order;
}

function ItemRow({ item, columns, disabled, onChange, onRemove }: { item: RetypeItem; columns: SettingsProps<Draft>['columns']; disabled?: boolean; onChange: (patch: Partial<RetypeItem>) => void; onRemove: (() => void) | null }) {
    const { t } = useTranslation();
    const text = isTextColumn(columns.find((c) => c.key === item.column)?.type);
    return (
        <div className={ROW}>
            <ColumnSelect label={t('studio_query.retype.column', 'Column')} value={item.column} columns={columns} disabled={disabled} onChange={(column) => onChange({ column })} />
            <Labeled label={t('studio_query.retype.to', 'Read as')}>
                {(id) => (
                    <Select id={id} value={item.to} disabled={disabled} onChange={(e) => onChange({ to: e.target.value })}>
                        {RETYPE_TARGETS.map((to) => <option key={to} value={to}>{targetText(to, t)}</option>)}
                    </Select>
                )}
            </Labeled>
            {text && item.to === 'number' ? (
                <Labeled label={t('studio_query.retype.decimal', 'Decimal sign')}>
                    {(id) => (
                        <Select id={id} value={item.decimal} disabled={disabled} onChange={(e) => onChange({ decimal: e.target.value })}>
                            {DECIMAL_SIGNS.map((d) => <option key={d} value={d}>{d === ',' ? t('studio_query.retype.comma', 'Comma (1.234,56)') : t('studio_query.retype.point', 'Point (1,234.56)')}</option>)}
                        </Select>
                    )}
                </Labeled>
            ) : null}
            {text && (item.to === 'date' || item.to === 'datetime') ? (
                <Labeled label={t('studio_query.retype.order', 'A date in digits is written as')}>
                    {(id) => (
                        <Select id={id} value={item.order} disabled={disabled} onChange={(e) => onChange({ order: e.target.value })}>
                            {DATE_ORDERS.map((o) => <option key={o} value={o}>{orderText(o, t)}</option>)}
                        </Select>
                    )}
                </Labeled>
            ) : null}
            {onRemove ? <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>{t('studio_query.retype.remove', 'Remove this column')}</Button> : null}
        </div>
    );
}

export default function RetypeSettings({ draft, onChange, columns, disabled }: SettingsProps<Draft>) {
    const { t } = useTranslation();
    const set = (i: number, patch: Partial<RetypeItem>) => onChange({ ...draft, items: draft.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
    const next = (): RetypeItem => ({ column: columns.find((c) => !draft.items.some((i) => i.column === c.key))?.key ?? '', to: 'number', decimal: ',', order: 'dmy' });
    return (
        <div className="flex flex-col gap-2">
            {draft.items.map((item, i) => (
                <ItemRow key={i} item={item} columns={columns} disabled={disabled} onChange={(patch) => set(i, patch)}
                    onRemove={draft.items.length > 1 ? () => onChange({ ...draft, items: draft.items.filter((_x, j) => j !== i) }) : null} />
            ))}
            <div><Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...draft, items: [...draft.items, next()] })}>{t('studio_query.retype.another', 'Read another column')}</Button></div>
            <p className="text-xs text-[var(--text-tertiary)]">{t('studio_query.retype.hint', 'Month names may be Dutch or English (31 dec 2026, 3 mrt 2026). A value that cannot be read becomes empty; the step counts how many.')}</p>
        </div>
    );
}
