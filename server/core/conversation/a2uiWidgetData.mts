/**
 * a2uiWidgetData.mts: the templates of the data widgets (show_table, show_chart, show_stats, show_timeline).
 * Each reads the model's input, builds components on the Bee Flow catalogue and keeps the figures in the data
 * model, so a later `replaceSurfaceId` call only has to send new data and components.
 */
import {
    Widget, WidgetInputError, objList, strList, str, num, required, readActions,
    type Obj,
} from './a2uiWidgetKit.mts';

const COLUMN_FORMATS = ['text', 'number', 'currency', 'date', 'percent'];
const CHART_KINDS = ['bar', 'line', 'area', 'pie', 'donut'];
const TRENDS = ['up', 'down', 'flat'];

function pick(v: unknown, allowed: string[], fallback: string): string {
    const s = str(v, 20);
    return allowed.includes(s) ? s : fallback;
}

/** show_table: {title, caption, columns [{key, label, align, format}], rows [[string|number]], currency} */
export function tableWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const columns = objList(input.columns, 'columns', 12).map((c, i) => ({
        key: required(str(c.key, 40), `columns[${i}].key`),
        label: str(c.label, 80) || str(c.key, 40),
        align: pick(c.align, ['start', 'end'], 'start'),
        format: pick(c.format, COLUMN_FORMATS, 'text'),
    }));
    if (columns.length === 0) throw new WidgetInputError('columns needs at least one column.');
    if (new Set(columns.map((c) => c.key)).size !== columns.length) throw new WidgetInputError('columns[].key must be unique.');
    const rawRows = Array.isArray(input.rows) ? input.rows.slice(0, 100) : [];
    w.data.rows = rawRows.map((row, r) => {
        if (!Array.isArray(row)) throw new WidgetInputError(`rows[${r}] must be an array with one value per column.`);
        const out: Obj = {};
        columns.forEach((c, i) => { out[c.key] = typeof row[i] === 'number' || typeof row[i] === 'string' ? row[i] : ''; });
        return out;
    });
    const currency = str(input.currency, 3).toUpperCase();
    const caption = str(input.caption, 300);
    const locale = localeOf(input.locale);
    const table = w.add('Table', { columns, rows: { '@path': '/rows' }, ...(currency ? { currency } : {}), ...(caption ? { caption } : {}), ...(locale ? { locale } : {}) });
    w.finish([w.title(title), table, w.buttons(readActions(input.actions), { widget: 'table', title })]);
    return w;
}

/** A BCP-47 tag the browser's Intl knows (nl-NL, en-GB), or '' (the reader's own locale then). */
function localeOf(v: unknown): string {
    const tag = str(v, 35);
    if (!tag) return '';
    try {
        return Intl.getCanonicalLocales(tag)[0] ?? '';
    } catch {
        return '';
    }
}

/** show_chart: {title, kind, labels, series [{name, values}], unit, note} */
export function chartWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const labels = strList(input.labels, 'labels', 120);
    const series = objList(input.series, 'series', 8).map((s, i) => ({
        name: required(str(s.name, 80), `series[${i}].name`),
        values: (Array.isArray(s.values) ? s.values.slice(0, 120) : []).map((x) => num(x) ?? 0),
    }));
    if (labels.length === 0 || series.length === 0) throw new WidgetInputError('labels and series need at least one entry each.');
    const bad = series.find((s) => s.values.length !== labels.length);
    if (bad) throw new WidgetInputError(`series "${bad.name}" has ${bad.values.length} values for ${labels.length} labels; give one value per label.`);
    const kind = pick(input.kind, CHART_KINDS, 'bar');
    w.data.labels = labels;
    w.data.values = series.map((s) => s.values);
    const unit = str(input.unit, 20);
    const chart = w.add('Chart', {
        kind, labels: { '@path': '/labels' },
        series: series.map((s, i) => ({ name: s.name, values: { '@path': `/values/${i}` } })),
        ...(unit ? { unit } : {}),
        ...(localeOf(input.locale) ? { locale: localeOf(input.locale) } : {}),
    });
    const note = str(input.note, 300);
    w.finish([w.title(title), chart, note ? w.caption(note) : null, w.buttons(readActions(input.actions), { widget: 'chart', title })]);
    return w;
}

/** show_stats: {title, stats [{label, value, unit, delta, trend}]} */
export function statsWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const stats = objList(input.stats, 'stats', 8);
    if (stats.length === 0) throw new WidgetInputError('stats needs at least one entry.');
    const ids = stats.map((s, i) => {
        const unit = str(s.unit, 20), delta = str(s.delta, 40), trend = str(s.trend, 10);
        return w.add('Stat', {
            label: required(str(s.label, 80), `stats[${i}].label`),
            value: required(str(s.value, 60), `stats[${i}].value`),
            ...(unit ? { unit } : {}),
            ...(delta ? { delta } : {}),
            ...(TRENDS.includes(trend) ? { trend } : {}),
        });
    });
    const grid = stats.length > 4 ? [w.row(ids.slice(0, 4)), w.row(ids.slice(4))] : [w.row(ids)];
    w.finish([w.title(title), ...grid, w.buttons(readActions(input.actions), { widget: 'stats', title })]);
    return w;
}

/** show_timeline: {title, events [{time, title, detail, icon}]} */
export function timelineWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const events = objList(input.events, 'events', 30).map((e, i) => {
        const detail = str(e.detail, 400), icon = str(e.icon, 30);
        return {
            time: required(str(e.time, 80), `events[${i}].time`),
            title: required(str(e.title, 160), `events[${i}].title`),
            ...(detail ? { text: detail } : {}),
            ...(icon ? { icon } : {}),
        };
    });
    if (events.length === 0) throw new WidgetInputError('events needs at least one entry.');
    w.data.events = events;
    w.finish([w.title(title), w.add('Timeline', { items: { '@path': '/events' } }), w.buttons(readActions(input.actions), { widget: 'timeline', title })]);
    return w;
}
