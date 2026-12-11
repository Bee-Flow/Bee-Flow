/**
 * Under the calendar's years: the date fields of the app's data that reach outside them
 * (calendarSpan.ts), in one plain sentence, so a person widens the years before a split by date
 * shows rows without a period. Nothing when every date fits, or before the numbers are read.
 */
import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import useTranslation from '@/hooks/useTranslation';
import type { MeasureModel } from './measuresModel';
import { coveredYears, datedFields, outsideSpan, spanRead } from './calendarSpan';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The earliest and latest date of each field, by read id; a field whose read failed is left out. */
function useDateSpans(appId: string | null | undefined, model: MeasureModel | null | undefined) {
    const fields = datedFields(model);
    const query = useQuery({
        queryKey: ['studio-calendar-span', appId, fields.map((f) => `${f.tableId}.${f.field}`).join(',')],
        enabled: !!appId && fields.length > 0,
        staleTime: 60_000,
        retry: false,
        queryFn: async ({ signal }) => {
            const body = await apiJson<'POST /api/studio-apps/{id}/data/batch', { results?: unknown }>('POST /api/studio-apps/{id}/data/batch', {
                params: { id: String(appId) }, body: { reads: fields.map(spanRead) }, init: { signal },
            });
            const answers: Record<string, Obj | undefined> = {};
            for (const r of Array.isArray(body.results) ? body.results.filter(isObject) : []) {
                const rows = r.ok === true && isObject(r.data) && Array.isArray(r.data.rows) ? r.data.rows.filter(isObject) : [];
                if (typeof r.id === 'string') answers[r.id] = rows[0];
            }
            return answers;
        },
    });
    return { fields, answers: query.data };
}

export default function CalendarDataSpan({ appId, model, firstYear, lastYear }: { appId: string | null | undefined; model: MeasureModel | null | undefined; firstYear: string; lastYear: string }) {
    const { t } = useTranslation();
    const { fields, answers } = useDateSpans(appId, model);
    if (!answers) return null;
    const years = coveredYears(firstYear, lastYear);
    const outside = outsideSpan(fields, answers, years);
    if (!outside.length) return null;
    const list = outside.map((o) => t('studio_measures.calendar_span_field', '{field} ({first} to {last})', { field: o.label, first: o.first, last: o.last })).join(', ');
    return (
        <p className="text-sm text-[var(--text-primary)]" role="status" data-testid="calendar-span">
            {t('studio_measures.calendar_span_outside', 'The calendar covers {from} to {to}, but these dates of the app reach outside it: {list}. A split by date shows the rows outside those years without a period: widen the years to include them.', { from: years.from, to: years.to, list })}
        </p>
    );
}
