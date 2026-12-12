/**
 * The rows that did not fit: the values the load of the raw data could not store (a wrong amount, a
 * date that is no date) and set aside instead of failing the load. For each: the row, the column,
 * the text that did not fit and why. They are the owner's to see, kept for a number of days, and
 * never sent anywhere.
 */
import useTranslation from '@/hooks/useTranslation';
import type { QuarantineView } from '@/api/studioWarehouseModels';

const CELL = 'max-w-[14rem] truncate px-2 py-1 text-left align-top';
const MUTED = 'text-xs text-[var(--text-tertiary)]';

export default function QuarantineList({ view, format }: { view: QuarantineView; format: (n: number) => string }) {
    const { t } = useTranslation();
    if (!view.total) return <p className={MUTED}>{t('studio_query.quarantine.none', 'No values were set aside when the raw data was loaded.')}</p>;
    const why = (code: string | null, reason: string) => (code ? t(`studio_warehouse.reject.${code}`, reason) : reason);
    const fields = [...new Set(view.groups.map((g) => g.field))].join(', ');
    return (
        <div className="flex flex-col gap-2" data-testid="quarantine">
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_query.quarantine.summary', '{n} values did not fit and were set aside when the raw data was loaded: {fields}. A row with a value that does not fit is not loaded.', { n: format(view.total), fields })}
            </p>
            <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
                <table className="w-full text-xs text-[var(--text-secondary)]">
                    <thead>
                        <tr className="border-b border-[var(--border-default)]">
                            <th scope="col" className="px-2 py-1.5 text-left">{t('studio_query.quarantine.row', 'Row')}</th>
                            <th scope="col" className="px-2 py-1.5 text-left">{t('studio_query.quarantine.column', 'Column')}</th>
                            <th scope="col" className="px-2 py-1.5 text-left">{t('studio_query.quarantine.value', 'What the source had')}</th>
                            <th scope="col" className="px-2 py-1.5 text-left">{t('studio_query.quarantine.why', 'Why it did not fit')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {view.rows.map((r) => (
                            <tr key={`${r.table}|${r.rowKey}|${r.field}`} className="border-t border-[var(--border-default)]">
                                <td className={CELL}>{r.rowKey}</td>
                                <td className={CELL}>{r.field}</td>
                                <td className={CELL}>{r.cell ?? ''}</td>
                                <td className={CELL}>{why(r.code, r.reason)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className={MUTED}>
                {view.truncated ? `${t('studio_query.quarantine.more', 'The first {n} are shown.', { n: format(view.rows.length) })} ` : ''}
                {view.keptDays > 0 ? t('studio_query.quarantine.kept', 'They are kept for {days} days.', { days: format(view.keptDays) }) : t('studio_query.quarantine.kept_always', 'They are kept until you erase them.')}
            </p>
        </div>
    );
}
