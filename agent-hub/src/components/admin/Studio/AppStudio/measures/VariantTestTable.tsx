/**
 * "Check it against a number you know": the three latest months of a saved measure with every
 * switched-on variant beside it, read through the same compiler and calendar a chart reads them
 * with ({ measure, time } entries, timeVariantModel.ts). A number opens the rows behind it
 * (MeasureRowsPanel), read-only and under the same access as every read; the change in % is a ratio
 * and has no rows of its own.
 */
import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import { periodTitle } from '../runtime/components/chartPeriodLabels';
import { previewErrorText } from './useModelSave';
import type { Measure, MeasureModel } from './measuresModel';
import { calendarView } from './calendarModel';
import { calendarBuilding, readMeasureTable } from './measureApi';
import { figureDays, figureEntry, figureKey, figureName } from './timeVariantModel';
import type { TimeVariant } from './timeVariantModel';
import type { Drill } from './MeasureRowsPanel';

export interface VariantTestTableProps {
    appId: string;
    measure: Measure;
    model: MeasureModel | null | undefined;
    variants: readonly TimeVariant[];
    onDrill: (drill: Drill) => void;
}

const MONTH = 'month';
/** How often the table asks again while the app's calendar is being built. */
const CALENDAR_POLL_MS = 1500;

/** The read of the table: the measure and its figures per month, the latest three. */
function testTableRead(measure: Measure, variants: readonly TimeVariant[]): Record<string, unknown> | null {
    if (!measure.dateField) return null;
    return {
        kind: 'measures',
        measures: [measure.key, ...variants.map((v) => figureEntry(measure.key, v))],
        by: [{ date: measure.dateField, level: 'month', as: MONTH }],
        range: 'last12Months',
        sort: [{ by: MONTH, dir: 'desc' }],
        limit: 3,
    };
}

/** The rows behind one number of the table: the month's own rows, or the days its figure counts. */
function cellDrill(measure: Measure, period: string, v: TimeVariant | null, fiscalStartMonth: number): Record<string, unknown> | null {
    if (!v) return { measure: measure.key, by: [{ date: measure.dateField, level: 'month', as: MONTH }], at: { [MONTH]: period } };
    const days = figureDays(period, v, fiscalStartMonth);
    return days ? { measure: measure.key, range: days } : null;
}

export default function VariantTestTable({ appId, measure, model, variants, onDrill }: VariantTestTableProps) {
    const { t, locale } = useTranslation();
    const calendar = calendarView(model);
    const read = calendar ? testTableRead(measure, variants) : null;
    const answer = useQuery({
        queryKey: ['studio-measure-test-table', appId, JSON.stringify(read)],
        queryFn: ({ signal }) => readMeasureTable(appId, read as Record<string, unknown>, signal),
        enabled: !!read,
        retry: false,
        staleTime: 30_000,
        // A first measure of an app saves its calendar too, and the calendar table is built by a job right after: until
        // it is there the read answers that it is being built, and the table asks again instead of failing.
        refetchInterval: (q) => (calendarBuilding(q.state.error) ? CALENDAR_POLL_MS : false),
    });
    const waiting = answer.isLoading || calendarBuilding(answer.error);
    if (!read) return null;
    const columns: Array<{ key: string; v: TimeVariant | null; name: string }> = [
        { key: measure.key, v: null, name: measure.name || measure.key },
        ...variants.map((v) => ({ key: figureKey(measure.key, v), v, name: figureName(measure.name || measure.key, v, t) })),
    ];
    const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
    const rows = [...(answer.data?.rows ?? [])].reverse();
    return (
        <section className="flex flex-col gap-1" data-testid="variant-test-table">
            <h3 className="text-xs font-medium text-[var(--ui-text-muted)]">{t('studio_measures.tv_check', 'Check it against a number you know')}</h3>
            {answer.isError && !waiting ? <p className="text-sm text-[var(--ui-danger)]" role="alert">{previewErrorText(answer.error, t)}</p> : null}
            {waiting ? <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_measures.preview_loading', 'Counting…')}</p> : null}
            {rows.length ? (
                <table className="w-full text-sm">
                    <thead>
                        <tr>
                            <th scope="col" className="py-1 pr-3 text-left text-xs font-medium text-[var(--text-secondary)]">{t('studio_measures.tv_month', 'Month')}</th>
                            {columns.map((c) => <th key={c.key} scope="col" className="py-1 pl-2 text-right text-xs font-medium text-[var(--text-secondary)]">{c.name}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r) => {
                            const period = String(r[MONTH] ?? '');
                            return (
                                <tr key={period} className="border-b border-[var(--border-default)] last:border-b-0">
                                    <td className="py-1 pr-3 text-[var(--text-secondary)]">{periodTitle(period, locale)}</td>
                                    {columns.map((c) => {
                                        const value = r[c.key];
                                        const text = typeof value === 'number' ? (c.v === 'changeLastYearPct' ? pct : plain).format(value) : '–';
                                        const drill = typeof value === 'number' ? cellDrill(measure, period, c.v, calendar?.fiscalYearStartMonth ?? 1) : null;
                                        return (
                                            <td key={c.key} className="py-1 pl-2 text-right tabular-nums text-[var(--text-primary)]">
                                                {drill ? (
                                                    <button type="button" className="tabular-nums hover:underline" data-testid="variant-cell"
                                                        aria-label={t('studio_measures.tv_open_rows', 'The rows behind {name} in {month}', { name: c.name, month: periodTitle(period, locale) })}
                                                        onClick={() => onDrill({ title: `${c.name} · ${periodTitle(period, locale)}`, read: drill })}>{text}</button>
                                                ) : text}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            ) : null}
        </section>
    );
}
