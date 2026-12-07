/**
 * The Bee Flow catalogue's Chart: bar, line, area, pie and donut, drawn as plain SVG on the product's chart palette
 * (--chart-1..8, the same slots as every chart in the app; ../../shared/charts/chartChrome.ts) with its own small
 * geometry (./chartGeometry.ts) instead of a charting library in the chat.
 *
 * The look follows the house chart rules: a group of bars fills about 60 % of its band (a bar at most 48 px wide, a
 * 4 px rounded data end), 2 px lines with an end dot ringed in the card colour, an area as a 10 % wash, hairline grid
 * with a slightly stronger zero line when values go below it, text in the text colours (never in a series colour), a
 * legend from two series up and the unit once, quietly, at the end of that row. Figures are written in the chart's own
 * locale or the person's, with a real minus sign. Hovering a point shows its values in the row above the plot. A
 * screen reader gets the chart's name and every value in a table (the chart's text alternative).
 */
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { chartSeriesVar } from '@/components/shared/charts/chartChrome';
import useMeasuredBox from '@/components/shared/charts/useMeasuredBox';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { areaPath, barLayout, barPath, linearScale, linePath, niceTicks, slicePath, valueExtent, type ChartSeries, type Ring } from './chartGeometry';
import { figureLocale, formatChartValue, formatTick, toNumber } from './format';
import type { NodeProps } from './nodeProps';
import { evalProp, evalText, propString, useA2uiEnv, type A2uiEnv, type NodeAt } from './renderEnv';

const MAX_SERIES = 8;
const MAX_POINTS = 120;
const KINDS = ['bar', 'line', 'area', 'pie', 'donut'];
const PLOT_HEIGHT = 220;
const PIE_SIZE = 176;
/** A pie shows this many slices; the rest fold into one "Other" slice, so no colour repeats. */
const MAX_SLICES = 8;

interface ChartData {
    kind: string;
    labels: string[];
    series: ChartSeries[];
    unit: string;
    stacked: boolean;
}

function seriesOf(env: A2uiEnv, at: NodeAt, value: unknown, count: number): ChartSeries[] {
    if (!Array.isArray(value)) return [];
    const out: ChartSeries[] = [];
    for (const raw of value.slice(0, MAX_SERIES)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const s = raw as Record<string, unknown>;
        const values = evalProp(env, at, s.values);
        if (!Array.isArray(values)) continue;
        out.push({
            name: evalText(env, at, s.name),
            values: Array.from({ length: count }, (_, i) => toNumber(values[i])),
        });
    }
    return out;
}

function chartDataOf(env: A2uiEnv, at: NodeAt, c: NodeProps['c']): ChartData | null {
    const kind = propString(c, 'kind', 'bar');
    const rawLabels = evalProp(env, at, c.labels);
    if (!KINDS.includes(kind) || !Array.isArray(rawLabels) || rawLabels.length === 0) return null;
    const labels = rawLabels.slice(0, MAX_POINTS).map(l => evalText(env, at, l));
    const series = seriesOf(env, at, c.series, labels.length);
    if (series.length === 0) return null;
    return { kind, labels, series, unit: evalText(env, at, c.unit), stacked: c.stacked === true };
}

/** A small round swatch of a series colour, beside text that names it. */
function Swatch({ color }: { color: string }) {
    return (
        <svg aria-hidden="true" className="size-2.5 shrink-0" viewBox="0 0 10 10">
            <circle cx="5" cy="5" r="5" fill={color} />
        </svg>
    );
}

/**
 * The row above a line, area or bar chart: the legend, and while a point is hovered, its label and values; the unit
 * once, at the end.
 */
function Readout({ data, active, locale, seriesName }: { data: ChartData; active: number | null; locale: string; seriesName: (i: number) => string }) {
    const many = data.series.length > 1;
    const value = (v: number | null) => (v === null ? '–' : formatChartValue(v, locale));
    return (
        <div aria-hidden="true" className={cx(TEXT_XS, 'flex min-h-4 min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[var(--ui-text-muted)]')}>
            {active !== null && <span className="font-medium text-[var(--ui-text)]">{data.labels[active]}</span>}
            {(many || active !== null) && data.series.map((s, k) => (
                <span key={k} className="inline-flex min-w-0 items-center gap-1.5">
                    <Swatch color={chartSeriesVar(k)} />
                    {many && <span className="min-w-0 truncate">{seriesName(k)}</span>}
                    {active !== null && <span className="text-[var(--ui-text)]">{value(s.values[active])}</span>}
                </span>
            ))}
            {data.unit && <span data-chart-unit="" className="ml-auto text-[var(--ui-text-subtle)]">{data.unit}</span>}
        </div>
    );
}

interface Frame {
    width: number;
    left: number;
    right: number;
    top: number;
    bottom: number;
    y: (v: number) => number;
    x: (i: number) => number;
    /** The horizontal room of one label: a bar's band, or the distance between two points. */
    step: number;
    ticks: number[];
}

function frameOf(data: ChartData, width: number, locale: string): Frame {
    const ticks = niceTicks(...valueExtent(data.series, data.kind, data.stacked));
    const widest = Math.max(...ticks.map(v => formatTick(v, locale).length));
    const left = Math.round(widest * 7 + 10);
    const right = 8;
    const top = 8;
    const bottom = PLOT_HEIGHT - 24;
    const plotW = Math.max(40, width - left - right);
    const n = data.labels.length;
    const bars = data.kind === 'bar';
    const step = bars ? plotW / n : n > 1 ? plotW / (n - 1) : plotW;
    const x = (i: number) => (bars ? left + step * (i + 0.5) : n > 1 ? left + step * i : left + plotW / 2);
    return { width, left, right, top, bottom, ticks, step, x, y: linearScale(ticks[0], ticks[ticks.length - 1], bottom, top) };
}

function Axes({ frame, data, locale }: { frame: Frame; data: ChartData; locale: string }) {
    const { ticks, y, x, left, width, right, bottom } = frame;
    const every = Math.max(1, Math.ceil(data.labels.length / Math.max(2, Math.floor((width - left - right) / 72))));
    const anchor = (i: number) => (data.kind === 'bar' || data.labels.length === 1 ? 'middle' : i === 0 ? 'start' : i === data.labels.length - 1 ? 'end' : 'middle');
    const short = (l: string) => (l.length > 14 ? `${l.slice(0, 13)}…` : l);
    return (
        <g className="fill-[var(--ui-text-muted)]" fontSize={12}>
            {ticks.map(v => (
                <g key={v}>
                    <line x1={left} x2={width - right} y1={y(v)} y2={y(v)} shapeRendering="crispEdges" className="stroke-[var(--ui-border)]" />
                    <text x={left - 8} y={y(v)} dy="0.32em" textAnchor="end">{formatTick(v, locale)}</text>
                </g>
            ))}
            {data.labels.map((l, i) => (i % every === 0 ? <text key={i} x={x(i)} y={bottom + 18} textAnchor={anchor(i)}>{short(l)}</text> : null))}
        </g>
    );
}

/** Bars side by side per label, or stacked with the card colour as the gap between segments. */
function Bars({ frame, data }: { frame: Frame; data: ChartData }) {
    const { width: barW, gap, group } = barLayout(frame.step, data.series.length, data.stacked);
    const zero = frame.y(0);
    const marks = data.labels.flatMap((_, i) => {
        let up = 0;
        let down = 0;
        return data.series.map((s, j) => {
            const v = s.values[i] ?? 0;
            if (!data.stacked) {
                const x = frame.x(i) - group / 2 + j * (barW + gap);
                return { key: `${j}:${i}`, j, d: barPath(x, barW, zero, frame.y(v)) };
            }
            const from = v >= 0 ? up : down;
            const to = from + v;
            if (v >= 0) up = to; else down = to;
            const outermost = !data.series.slice(j + 1).some(t => Math.sign(t.values[i] ?? 0) === Math.sign(v) && (t.values[i] ?? 0) !== 0);
            return { key: `${j}:${i}`, j, d: barPath(frame.x(i) - barW / 2, barW, frame.y(from), frame.y(to), outermost ? 4 : 0) };
        });
    });
    return (
        <g>
            {marks.filter(m => m.d).map(m => (
                <path key={m.key} data-mark="bar" d={m.d} fill={chartSeriesVar(m.j)} stroke={data.stacked ? 'var(--ui-bg-surface)' : undefined} strokeWidth={data.stacked ? 1 : undefined} />
            ))}
        </g>
    );
}

type Point = readonly [number, number];

/** Each line's points and the floor under its area: the baseline, or for a stacked area the series below it. */
function lineLayers(data: ChartData, frame: Frame): Array<{ j: number; pts: Array<Point | null>; bottom: Point[] }> {
    const stack = data.kind === 'area' && data.stacked;
    const base = data.labels.map(() => 0);
    const layers: Array<{ j: number; pts: Array<Point | null>; bottom: Point[] }> = [];
    data.series.forEach((s, j) => {
        const bottom = base.map((b, i): Point => [frame.x(i), frame.y(stack ? b : 0)]);
        const pts = s.values.map((v, i): Point | null => (v === null && !stack ? null : [frame.x(i), frame.y((stack ? base[i] : 0) + (v ?? 0))]));
        if (stack) s.values.forEach((v, i) => { base[i] += v ?? 0; });
        layers.push({ j, pts, bottom });
    });
    return layers;
}

/** Lines, and for an area the 10 % wash under each (stacked: each on top of the one before). */
function Lines({ frame, data, active }: { frame: Frame; data: ChartData; active: number | null }) {
    const layers = lineLayers(data, frame);
    return (
        <g>
            {data.kind === 'area' && layers.map(l => <path key={`a${l.j}`} data-mark="area" d={areaPath(l.pts, l.bottom)} fill={chartSeriesVar(l.j)} fillOpacity={0.1} />)}
            {layers.map(l => (
                <path key={`l${l.j}`} data-mark="line" d={linePath(l.pts)} fill="none" stroke={chartSeriesVar(l.j)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {layers.map(l => {
                const at = active ?? lastIndex(l.pts);
                const p = at === null ? null : l.pts[at];
                return p ? <circle key={`d${l.j}`} data-mark="dot" cx={p[0]} cy={p[1]} r={4} fill={chartSeriesVar(l.j)} stroke="var(--ui-bg-surface)" strokeWidth={2} /> : null;
            })}
        </g>
    );
}

function lastIndex(points: ReadonlyArray<unknown>): number | null {
    for (let i = points.length - 1; i >= 0; i--) if (points[i]) return i;
    return null;
}

function CartesianPlot({ data, width, locale, label, active, setActive }: {
    data: ChartData; width: number; locale: string; label: string; active: number | null; setActive: (i: number | null) => void;
}) {
    const frame = frameOf(data, width, locale);
    const half = frame.step / 2;
    return (
        <svg role="img" aria-label={label} width="100%" height={PLOT_HEIGHT} viewBox={`0 0 ${width} ${PLOT_HEIGHT}`} className="block overflow-visible" onMouseLeave={() => setActive(null)}>
            <Axes frame={frame} data={data} locale={locale} />
            {active !== null && (data.kind === 'bar'
                ? <rect x={frame.x(active) - half} y={frame.top} width={half * 2} height={frame.bottom - frame.top} className="fill-[var(--ui-bg-hover)]" />
                : <line x1={frame.x(active)} x2={frame.x(active)} y1={frame.top} y2={frame.bottom} className="stroke-[var(--ui-border-strong)]" />)}
            {data.kind === 'bar' ? <Bars frame={frame} data={data} /> : <Lines frame={frame} data={data} active={active} />}
            {frame.ticks[0] < 0 && frame.ticks.includes(0) && (
                <line
                    data-mark="zero" x1={frame.left} x2={frame.width - frame.right} y1={frame.y(0)} y2={frame.y(0)}
                    shapeRendering="crispEdges" className="stroke-[var(--ui-border-strong)]"
                />
            )}
            {data.labels.map((_, i) => (
                <rect key={i} x={frame.x(i) - half} y={frame.top} width={half * 2} height={frame.bottom - frame.top} fill="transparent" onMouseEnter={() => setActive(i)} />
            ))}
        </svg>
    );
}

interface Slice { label: string; value: number }

function slicesOf(data: ChartData, other: string): Slice[] {
    const values = data.series[0].values;
    const all = data.labels.map((label, i) => ({ label, value: Math.max(0, values[i] ?? 0) })).filter(s => s.value > 0);
    if (all.length <= MAX_SLICES) return all;
    const rest = all.slice(MAX_SLICES - 1).reduce((sum, s) => sum + s.value, 0);
    return [...all.slice(0, MAX_SLICES - 1), { label: other, value: rest }];
}

function sliceArcs(slices: readonly Slice[], total: number, ring: Ring): string[] {
    const arcs: string[] = [];
    let angle = 0;
    for (const s of slices) {
        const next = angle + (s.value / total) * Math.PI * 2;
        arcs.push(slicePath(ring, angle, next));
        angle = next;
    }
    return arcs;
}

function PiePlot({ data, locale, label, active, setActive }: {
    data: ChartData; locale: string; label: string; active: number | null; setActive: (i: number | null) => void;
}) {
    const { t } = useTranslation();
    const slices = slicesOf(data, t('chat_a2ui.chart_other', 'Other'));
    const total = slices.reduce((sum, s) => sum + s.value, 0);
    if (total <= 0) return null;
    const ring = { cx: PIE_SIZE / 2, cy: PIE_SIZE / 2, outer: PIE_SIZE / 2 - 2, inner: data.kind === 'donut' ? (PIE_SIZE / 2 - 2) * 0.62 : 0 };
    const arcs = sliceArcs(slices, total, ring);
    const unit = data.unit ? ` ${data.unit}` : '';
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-x-8 gap-y-4" onMouseLeave={() => setActive(null)}>
            <svg role="img" aria-label={label} width={PIE_SIZE} height={PIE_SIZE} viewBox={`0 0 ${PIE_SIZE} ${PIE_SIZE}`} className="block shrink-0">
                {arcs.map((d, i) => (
                    <path
                        key={i} data-mark="slice" d={d} fill={chartSeriesVar(i)} stroke={slices.length > 1 ? 'var(--ui-bg-surface)' : undefined} strokeWidth={2}
                        opacity={active === null || active === i ? 1 : 0.4} onMouseEnter={() => setActive(i)}
                    />
                ))}
                {ring.inner > 0 && (
                    <text x={ring.cx} y={ring.cy} dy="0.35em" textAnchor="middle" fontSize={20} fontWeight={600} className="a2ui-figure fill-[var(--ui-text)]">
                        {formatTick(active === null ? total : slices[active].value, locale)}
                    </text>
                )}
            </svg>
            <ul aria-hidden="true" className={cx(TEXT_SM, 'm-0 flex min-w-0 list-none flex-col gap-1.5 p-0')}>
                {slices.map((s, i) => (
                    <li key={i} className={cx('flex min-w-0 items-center gap-2', active === i && 'font-medium')} onMouseEnter={() => setActive(i)}>
                        <Swatch color={chartSeriesVar(i)} />
                        <span className="min-w-0 truncate">{s.label}</span>
                        <span className="ml-auto pl-4 text-[var(--ui-text-muted)]">{Math.round((s.value / total) * 100)}%</span>
                        <span className="text-right">{formatChartValue(s.value, locale)}{unit}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** Every value of the chart as a table, for a screen reader: the chart's text alternative. */
function ChartTable({ data, locale, seriesName }: { data: ChartData; locale: string; seriesName: (i: number) => string }) {
    const { t } = useTranslation();
    const pie = data.kind === 'pie' || data.kind === 'donut';
    const series = pie ? data.series.slice(0, 1) : data.series;
    return (
        <table className="sr-only">
            <thead>
                <tr>
                    <th scope="col">{t('chat_a2ui.chart_label_column', 'Label')}</th>
                    {series.map((_, k) => <th key={k} scope="col">{seriesName(k)}</th>)}
                </tr>
            </thead>
            <tbody>
                {data.labels.map((l, i) => (
                    <tr key={i}>
                        <th scope="row">{l}</th>
                        {series.map((s, k) => <td key={k}>{s.values[i] === null ? '' : `${formatChartValue(s.values[i] ?? 0, locale)}${data.unit ? ` ${data.unit}` : ''}`}</td>)}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

export function A2uiChart({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const { t } = useTranslation();
    const [active, setActive] = useState<number | null>(null);
    const [boxRef, width] = useMeasuredBox();
    const data = chartDataOf(env, at, c);
    if (!data) return null;
    const seriesName = (k: number) => data.series[k].name || `${t('chat_a2ui.chart_series', 'Series')} ${k + 1}`;
    const label = shell.aria['aria-label'] || `${t('chat_a2ui.chart', 'Chart')}: ${data.series.map((_, k) => seriesName(k)).join(', ')}`;
    const pie = data.kind === 'pie' || data.kind === 'donut';
    const locale = figureLocale(evalText(env, at, c.locale), env.locale);
    return (
        <figure {...shell.aria} data-a2ui="Chart" data-kind={data.kind} className={cx('m-0 flex min-w-0 flex-col gap-3', shell.className)}>
            {!pie && <Readout data={data} active={active} locale={locale} seriesName={seriesName} />}
            <div ref={boxRef} className="w-full min-w-0">
                {pie
                    ? <PiePlot data={data} locale={locale} label={label} active={active} setActive={setActive} />
                    : <CartesianPlot data={data} width={width} locale={locale} label={label} active={active} setActive={setActive} />}
            </div>
            <ChartTable data={data} locale={locale} seriesName={seriesName} />
        </figure>
    );
}
