/**
 * The steps over rows and the picture in time as sentences ("Running total of amount per customer,
 * by day", "A picture every month"). columnStepText.ts asks here for these kinds.
 */
type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function windowText(body: Record<string, unknown>, t: T): string {
    const order = (Array.isArray(body.order) ? body.order.filter(isObject) : []).map((o) => (o.desc === true
        ? t('studio_query.step.sort_desc', '{column}, highest first', { column: String(o.column ?? '') })
        : String(o.column ?? ''))).join(', ');
    const partition = Array.isArray(body.partition) ? body.partition.map(String).join(', ') : '';
    const values = { name: String(body.name ?? ''), column: String(body.column ?? ''), order };
    const what: Record<string, string> = {
        running_total: t('studio_time.step.running_total', 'New column {name}: the running total of {column} by {order}', values),
        rank: t('studio_time.step.rank', 'New column {name}: the rank by {order}', values),
        previous: t('studio_time.step.previous', 'New column {name}: {column} of the row before, by {order}', values),
        share: t('studio_time.step.share', 'New column {name}: {column} as a share of the total', values),
    };
    const text = what[String(body.fn)] ?? t('studio_warehouse.steps.unknown', 'A step this screen cannot show');
    return partition ? `${text}${t('studio_time.step.per', ', per {partition}', { partition })}` : text;
}

/** A step of one of these kinds as a sentence, or null for another kind. */
export function timeStepText(kind: string, body: unknown, t: T): string | null {
    if (!isObject(body)) return null;
    if (kind === 'window') return windowText(body, t);
    if (kind === 'picture') {
        const every: Record<string, string> = {
            day: t('studio_time.step.picture_day', 'A picture every day'),
            week: t('studio_time.step.picture_week', 'A picture every week'),
            month: t('studio_time.step.picture_month', 'A picture every month'),
        };
        return every[String(body.every)] ?? null;
    }
    return null;
}
