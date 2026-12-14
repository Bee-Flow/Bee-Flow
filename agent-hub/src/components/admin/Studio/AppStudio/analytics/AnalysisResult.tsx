import type { ReactNode } from 'react';
import { ChartSpline, ChartScatter, ScanSearch, Waypoints, TriangleAlert } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import ForecastChart, { dateFormatter } from './ForecastChart';
import { isResult, type Forecast, type Point, type Result } from './results';
import './result.css';

type Prediction = Extract<Result, { kind: 'predict' }>;
type Outliers = Extract<Result, { kind: 'detect_anomalies' }>;
type Plan = Extract<Result, { kind: 'optimize' }>;

function useNumbers() {
    const { resolvedLocale } = useTranslation();
    const standard = new Intl.NumberFormat(resolvedLocale, { maximumFractionDigits: 2 });
    const small = new Intl.NumberFormat(resolvedLocale, { maximumSignificantDigits: 3 });
    return (v: number) => v && Math.abs(v) < 0.01 ? small.format(v) : standard.format(v);
}

function Metrics({ items }: { items: [string, string][] }) {
    const { t } = useTranslation();
    return <dl className="sa-metrics">{items.map(([name, value]) => <div key={name}>
        <dt>{t('studio_analysis.' + name)}</dt>
        <dd>{value}</dd>
    </div>)}</dl>;
}

function Rows({ headers, rows, numeric = [], title }: {
    headers: string[]; rows: ReactNode[][]; numeric?: string[]; title?: string;
}) {
    const { t } = useTranslation();
    return <div className="sa-scroll" role="region" aria-label={title ?? t('studio_analysis.result_table')}>
        <table>
            <thead><tr>{headers.map((h) => <th key={h} scope="col" data-number={numeric.includes(h)}>{t('studio_analysis.' + h)}</th>)}</tr></thead>
            <tbody>{rows.map((row, i) => <tr key={i}>
                {row.map((v, j) => <td key={headers[j]} data-number={numeric.includes(headers[j])}>{v}</td>)}
            </tr>)}</tbody>
        </table>
    </div>;
}

function Quality({ data }: { data: Forecast | Prediction }) {
    const { t, resolvedLocale } = useTranslation();
    const fmt = useNumbers();
    const forecast = data.kind === 'forecast';
    const relative = data.baselineMae ? 1 - data.mae / data.baselineMae : 0;
    const percent = new Intl.NumberFormat(resolvedLocale, { style: 'percent', maximumFractionDigits: 1 });
    return <>
        <Metrics items={[
            forecast ? ['model', t('studio_analysis.' + data.method)] : ['training', fmt(data.trainingCount)],
            ['mae', fmt(data.mae)], ['reference', fmt(data.baselineMae)],
        ]} />
        <p>{forecast ? t('studio_analysis.validation', { count: data.validationCount }) : t('studio_analysis.validation_cv')}</p>
        {relative >= 0.001 && relative < 0.9995 && <p className="sa-fit">{t('studio_analysis.relative_fit', { percent: percent.format(relative) })}</p>}
        {data.mae >= data.baselineMae && <p className="sa-caution"><TriangleAlert size={16} aria-hidden />{t('studio_analysis.baseline_warning')}</p>}
    </>;
}

function Outlook({ data }: { data: Forecast }) {
    const { t, resolvedLocale } = useTranslation();
    const fmt = useNumbers();
    const date = dateFormatter(resolvedLocale, data.interval);
    const rows = (items: Point[]) => items.map((p) => [date.format(new Date(p.date + 'T00:00:00Z')), fmt(p.value)]);
    const first = data.rows[0];
    const next = date.format(new Date(first.date + 'T00:00:00Z'));
    const series = t('studio_analysis.series', {
        aggregation: t('studio_analysis.' + data.aggregation),
        period: t('studio_analysis.' + data.interval).toLocaleLowerCase(resolvedLocale),
    });
    return <>
        <Quality data={data} />
        {data.filled > 0 && <p className="sa-caution">{t('studio_analysis.filled', { count: data.filled })}</p>}
        <div className="sa-series">
            <span>{series}</span>
            <span>{t('studio_analysis.next_estimate', { date: next })} <strong>{fmt(first.value)}</strong></span>
        </div>
        <ForecastChart data={data} />
        <Rows headers={['interval', 'forecast']} numeric={['forecast']} rows={rows(data.rows)} />
        <details>
            <summary>{t('studio_analysis.history', { visible: data.history.length, total: data.periods })}</summary>
            <Rows title={t('studio_analysis.observed')} headers={['interval', 'observed']} numeric={['observed']} rows={rows(data.history)} />
        </details>
    </>;
}

function Predictions({ data }: { data: Prediction }) {
    const { t } = useTranslation();
    const fmt = useNumbers();
    return <>
        <Quality data={data} />
        <Rows headers={['label', 'predicted', 'range']} numeric={['predicted']} rows={data.rows.map((r) =>
            [r.label, <strong className="sa-estimate">{fmt(r.value)}</strong>, r.outsideRange ? <strong className="sa-flag">{t('studio_analysis.outside')}</strong> : t('studio_analysis.within')])} />
        <details>
            <summary>{t('studio_analysis.model_inputs')}</summary>
            <Rows headers={['column', 'min', 'max', 'weight']} numeric={['min', 'max', 'weight']}
                rows={data.features.map((f) => [f.field, fmt(f.min), fmt(f.max), fmt(f.coefficient)])} />
        </details>
    </>;
}

function Anomalies({ data }: { data: Outliers }) {
    const { t } = useTranslation();
    const fmt = useNumbers();
    const grouped = data.rows.some((r) => r.group !== null);
    return <>
        <Metrics items={[['flagged', fmt(data.count)], ['checked', fmt(data.checked)], ['excluded', fmt(data.empty + data.small)]]} />
        {data.empty + data.small > 0 && <p>{t('studio_analysis.exclusion', { empty: data.empty, small: data.small })}</p>}
        {data.truncated && <p>{t('studio_analysis.truncated')}</p>}
        {data.count === 0 ? <p>{t('studio_analysis.no_flags')}</p> : <>
            <Rows headers={['label', ...(grouped ? ['group_name'] : []), 'value', 'direction', 'median', 'limits', 'score']}
                numeric={['value', 'median', 'score', 'limits']}
                rows={data.rows.map((r) => [r.label, ...(grouped ? [<>{r.group} <small>({fmt(r.groupSize)})</small></>] : []), fmt(r.value),
                    <strong className="sa-flag">{t('studio_analysis.' + r.direction)}</strong>,
                    fmt(r.median), fmt(r.lower) + ' – ' + fmt(r.upper), r.score === null ? t('studio_analysis.score_constant') : fmt(r.score)])} />
            <p>{grouped && <>{t('studio_analysis.group_size')} </>}{t('studio_analysis.review')}</p>
        </>}
    </>;
}

function Optimized({ data }: { data: Plan }) {
    const { t } = useTranslation();
    const fmt = useNumbers();
    switch (data.mode) {
        case 'budget': return <>
            <Metrics items={[['total_benefit', fmt(data.totalValue)], ['spent', fmt(data.spent)], ['remaining', fmt(data.remaining)]]} />
            {data.capacity > 0 && <label className="sa-allocated">
                {t('studio_analysis.cost_label', { value: fmt(data.spent), total: fmt(data.capacity) })}
                <progress max={data.capacity} value={data.spent} />
            </label>}
            {data.rows.length
                ? <Rows headers={['item', 'cost', 'benefit']} numeric={['cost', 'benefit']} rows={data.rows.map((r) => [r.label, fmt(r.cost), fmt(r.value)])} />
                : <p>{t('studio_analysis.nothing')}</p>}
        </>;
        case 'assignment': return <>
            <Metrics items={[['total_cost', fmt(data.totalCost)], ['assigned', fmt(data.rows.length)], ['unassigned', fmt(data.unassigned.length)]]} />
            {data.unassigned.length > 0 && <p className="sa-caution">{t('studio_analysis.unassigned')} · {data.unassigned.join(', ')}</p>}
            <Rows headers={['task', 'resource', 'cost']} numeric={['cost']} rows={data.rows.map((r) => [r.label, r.resource, fmt(r.cost)])} />
        </>;
        case 'route': return <>
            <Metrics items={[['total_km', fmt(data.totalKm)], ['stops', fmt(data.rows.length - 1)]]} />
            <p>{t('studio_analysis.distance')}</p>
            <Rows headers={['position', 'stop', 'leg']} numeric={['leg']} rows={data.rows.map((r, i) => [fmt(i + 1), r.label, fmt(r.km)])} />
        </>;
    }
}

function Details({ data }: { data: Result }) {
    switch (data.kind) {
        case 'forecast': return <Outlook data={data} />;
        case 'predict': return <Predictions data={data} />;
        case 'detect_anomalies': return <Anomalies data={data} />;
        case 'optimize': return <Optimized data={data} />;
    }
}

export default function AnalysisResult({ value, label }: { value: unknown; label?: string | null }) {
    const { t } = useTranslation();
    const data = isResult(value) ? value : null;
    const Icon = data ? { forecast: ChartSpline, predict: ChartScatter, detect_anomalies: ScanSearch, optimize: Waypoints }[data.kind] : ChartSpline;
    return <section className="sa-result" data-app-analysis={data?.kind ?? 'empty'}>
        <header>
            <h3><Icon size={18} aria-hidden />{label || t('studio_analysis.component')}</h3>
            {data && <span>{t('studio_analysis.row_count', { count: data.inputCount })}</span>}
        </header>
        {data ? <Details data={data} /> : <p>{value == null ? t('studio_analysis.no_result') : t('studio_analysis.bad_result')}</p>}
    </section>;
}
