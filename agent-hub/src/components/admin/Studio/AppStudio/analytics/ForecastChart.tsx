import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { Forecast, Point } from './results';

export function dateFormatter(locale: string, interval: Forecast['interval']) {
    return new Intl.DateTimeFormat(locale, {
        timeZone: 'UTC', month: 'short', year: 'numeric', day: interval === 'month' ? undefined : 'numeric',
    });
}

function positions(points: Point[]) {
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    // Round ticks in data units. A fixed-size range for a constant series keeps all
    // coordinates finite, even for near-identical or very small measurements.
    const delta = Math.max(max - min, Math.abs(max) * 1e-8, 1e-300);
    const padding = min === max ? Math.max((Math.abs(max) || 1) / 10, 1e-300) : delta * 0.04;
    const raw = (max - min + 2 * padding) / 4;
    const factor = 10 ** Math.floor(Math.log10(raw));
    const step = ([1, 2, 2.5, 5].find((n) => n * factor >= raw) ?? 10) * factor;
    const first = Math.floor((min - padding) / step);
    const last = Math.ceil((max + padding) / step);
    const low = first * step;
    const high = last * step;
    const x = (index: number) => index / (points.length - 1) * 540 + 84;
    const y = (v: number) => 16 + 168 * ((high - v) / (high - low));
    const at = (index: number) => x(index) + ',' + y(points[index].value);
    const ticks = Array.from({ length: last - first + 1 }, (_, i) => (last - i) * step);
    return { x, y, at, ticks };
}

/** Values are also available in the two tables, including each point of the visible history. */
export default function ForecastChart({ data }: { data: Forecast }) {
    const { t, resolvedLocale } = useTranslation();
    const id = useId();
    const points = [...data.history, ...data.rows];
    const split = data.history.length - 1;
    const { x, y, at, ticks } = positions(points);
    const actual = data.history.map((_, i) => at(i)).join(' ');
    const future = points.slice(split).map((_, i) => at(i + split)).join(' ');
    const date = dateFormatter(resolvedLocale, data.interval);
    const magnitude = Math.max(...ticks.map(Math.abs));
    const scale = new Intl.NumberFormat(resolvedLocale, {
        notation: magnitude >= 100000 ? 'compact' : magnitude < 0.001 ? 'scientific' : 'standard',
        maximumSignificantDigits: 5,
    });
    const dates = [0, Math.floor((points.length - 1) * 0.5), points.length - 1];
    return <figure className="sa-chart">
        <svg viewBox="0 0 640 224" aria-hidden="true">
            <defs>
                <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                    <stop stopColor="var(--sa-blue)" stopOpacity=".17" />
                    <stop stopColor="var(--sa-blue)" offset="1" stopOpacity=".01" />
                </linearGradient>
            </defs>
            <rect x={x(split)} y={16} width={624 - x(split)} height={168} fill="var(--sa-green)" opacity=".07" />
            {ticks.map((v, i) => <g key={i}>
                <text x="74" y={y(v) + 4} textAnchor="end">{scale.format(v)}</text>
                <line x1="84" x2="624" y1={y(v)} y2={y(v)} stroke="currentColor" opacity=".14" strokeDasharray="3 4" />
            </g>)}
            <polygon points={'84,184 ' + actual + ' ' + x(split) + ',184'} fill={'url(#' + id + ')'} />
            <polyline points={actual} stroke="var(--sa-blue)" />
            <polyline points={future} stroke="var(--sa-green)" strokeDasharray="6 6" />
            <circle cx={x(split)} cy={y(points[split].value)} r="4" fill="var(--sa-blue)" />
            {data.rows.map((p, i) => <circle key={i} cx={x(i + split + 1)} cy={y(p.value)} r="3" fill="var(--sa-green)" />)}
            {dates.map((idx, i) => <text key={i} x={x(idx)} y="208" textAnchor={(['start', 'middle', 'end'] as const)[i]}>
                {date.format(new Date(points[idx].date + 'T00:00:00Z'))}
            </text>)}
        </svg>
        <figcaption><span>{t('studio_analysis.observed')}</span><span>{t('studio_analysis.forecast')}</span></figcaption>
    </figure>;
}
