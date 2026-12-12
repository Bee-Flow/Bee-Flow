import { useMemo } from 'react';
import { CartesianGrid, Legend, Tooltip, XAxis, YAxis } from 'recharts';
import {
    CHART_AXIS, CHART_GRID_STROKE, CHART_TOOLTIP_STYLE,
    PLACEHOLDER_DATA, PLACEHOLDER_SERIES_KEY, PLACEHOLDER_XKEY,
} from '../chartPalette';
import { chartFormatters, useChartAppFormat } from './measureChartFormat';
import useMeasuredBox from '@/components/shared/charts/useMeasuredBox';
import { brandPalette } from '../appDesign';
import { localeDateArgs } from '../appFormat';
import { chartFormatWithScale } from '../fieldScales';
import { resolveBinding } from '../resolveBinding';
import { useRuntime } from '../RuntimeContext';
import { isFill } from '../styleResolver.helpers';
import { EmptyText, ErrorText, SkeletonLines, useStickyBinding } from '../uiBits';
import { chartPlot, chartReferences, type ValueDomain } from './AppChartPlots';
import type { NodeProps } from './appNode.types';
import MeasureAsOf from './MeasureAsOf';
import useChartReport from './useChartReport';
import { chartHit } from './chartClick';
import { usableReferenceBands, usableReferenceLines } from './chartReferenceLists';
import { periodAxis } from './chartPeriodLabels';
import useCategoryLabels from './useCategoryLabels';
import { chartRowsOf, measureSeriesLabel } from './chartRows';
import useTranslation from '@/hooks/useTranslation';
import type { ChartRow, SeriesSpec, ChartProps } from './AppChart.types';
;

/** App Studio runtime — 'chart'. Spec: server/appStudio/componentSpecs.js. */

const MAX_SERIES = 12;
const MAX_SCAN_ROWS = 200; // enough to type a column without walking a full page
// Mirrors styleResolver.HEIGHT_PX — a height the inspector can pick must
// resolve here too, or the canvas silently falls back to md inside a cell the
// resolver already sized to the requested value.
const HEIGHT_MAP: Record<string, number> = { sm: 120, md: 200, lg: 320, xl: 620 };

/**
 * A column plots as a series when it holds at least one finite number and no
 * value that is plainly not one. Both halves matter: typing off the FIRST row
 * alone plots text columns as a flat zero line and drops any column that
 * happens to be null there. Exported for tests.
 */
export function deriveSeries(rows: ChartRow[], xKey: string, alsoExclude: string[] = []) {
    const sample = rows.filter((r) => r && typeof r === 'object').slice(0, MAX_SCAN_ROWS);
    const excluded = new Set([xKey, ...alsoExclude]);
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const row of sample) {
        for (const key of Object.keys(row)) {
            if (excluded.has(key) || seen.has(key)) continue;
            seen.add(key);
            keys.push(key);
        }
    }
    return keys
        .filter((key) => isNumericColumn(sample, key))
        .slice(0, MAX_SERIES)
        .map((key) => ({ key, label: key }));
}

// ── time axis ────────────────────────────────────────────────────────
// A time chart plots against a synthetic numeric column rather than rewriting
// xKey in place: the original value stays on the row, so an onRowClick payload
// and a tooltip both still see the date the author's data actually holds.
export const TIME_KEY = '__appChartT';

/**
 * Epoch millis for a cell, or null. Numbers are taken as epoch (seconds are
 * widened to millis — a Withings `modified` is seconds, a JS timestamp is
 * millis, and guessing wrong puts every point in 1970).
 */
export function parseTimeValue(value: unknown) {
    if (value == null || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value < 1e11 ? value * 1000 : value;
    }
    const t = Date.parse(String(value));
    return Number.isNaN(t) ? null : t;
}

/**
 * Rows with a parsed time column, oldest first. Unparseable rows are dropped
 * (a point with no date cannot be placed on a time axis) and the caller falls
 * back to a category axis when NOTHING parses, so a mis-set xKey renders the
 * data it has instead of an empty plot. Exported for tests.
 */
export function toTimeRows(rows: ChartRow[], xKey: string) {
    const out: (ChartRow & { [TIME_KEY]: number })[] = [];
    for (const row of rows) {
        const t = parseTimeValue(row[xKey]);
        if (t === null) continue;
        out.push({ ...row, [TIME_KEY]: t });
    }
    out.sort((a, b) => a[TIME_KEY] - b[TIME_KEY]);
    return out;
}

/**
 * Tick formatter matched to how much time the axis spans: a day of readings
 * wants clock times, a year wants months. One formatter for every span would
 * either repeat the same date on every tick or hide the time of day entirely.
 * Exported for tests.
 */
export function timeTickFormatter(spanMs: number, app: unknown = null) {
    const opts: Intl.DateTimeFormatOptions = spanMs < 2 * 86400_000
        ? { hour: '2-digit', minute: '2-digit' }
        : spanMs < 320 * 86400_000
            ? { day: 'numeric', month: 'short' }
            : { month: 'short', year: 'numeric' };
    return (v: unknown) => {
        const t = Number(v);
        if (!Number.isFinite(t)) return '';
        return new Date(t).toLocaleDateString(...localeDateArgs(app, opts)); // no app format: (undefined, opts)
    };
}

function timeLabelFormatter(v: unknown, app: unknown = null) {
    const t = Number(v);
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleString(...localeDateArgs(app, {
        day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }));
}

/**
 * Bar width for a TIME axis, where recharts has no category band to size from
 * and falls back to a width that ignores how many points there are — three
 * points in a 620px plot came out as 200px-wide bars hanging off both ends.
 *
 * Leaves ~40% of each slot as the gap, splits it across side-by-side series,
 * and clamps so a two-point chart is not two slabs and a 300-point one is not
 * invisible. Exported for tests.
 */
export function timeBarSize(plotWidth: number, pointCount: number, seriesCount: number = 1, stacked: boolean = false) {
    const w = Number(plotWidth) > 0 ? Number(plotWidth) : 600;
    const points = Math.max(1, Number(pointCount) || 1);
    const lanes = stacked ? 1 : Math.max(1, Number(seriesCount) || 1);
    const slot = (w * 0.6) / points;
    return Math.max(2, Math.min(48, Math.floor(slot / lanes)));
}

export { usableReferenceBands, usableReferenceLines } from './chartReferenceLists';

/*
 * A height preset sizes the grid CELL, and the chart has to fit INSIDE it —
 * title included. It used to give the plot the full preset height and then
 * put the title ABOVE that, so an `md` chart was 200px of plot plus ~28px of
 * heading inside a 200px cell. The cell scrolls (styleResolver pairs every
 * explicit height with overflow:auto), so every titled chart on the
 * dashboard grew a scrollbar and lost its bottom axis behind it. A chart you
 * have to scroll is a chart you cannot read: it must fit.
 *
 * So a sized chart lays out exactly like a filling one — column flex, title
 * takes what it needs, plot takes the rest. Only a chart with NO height at
 * all keeps a fixed box, because there is nothing to fit into.
 *
 * 'fill' used to fall through `HEIGHT_MAP[h] || HEIGHT_MAP.md` and silently
 * render 200px — a chart asked to fill a dashboard tile quietly ignored the
 * request. Exported for tests.
 */
export function chartFitOf(fill: boolean, heightToken: string | number, title: unknown, measuredHeight: number) {
    const fitted = fill || Boolean(heightToken && heightToken !== 'auto' && HEIGHT_MAP[heightToken]);
    // Before the first measurement, subtract the title rather than overshooting
    // and clipping the axis for a frame.
    const fallback = Math.max(40, (HEIGHT_MAP[heightToken] || HEIGHT_MAP.md) - (title ? 28 : 0));
    const height = fitted
        ? (measuredHeight > 0 ? measuredHeight : fallback)
        : (HEIGHT_MAP[heightToken] || HEIGHT_MAP.md);
    return { fitted, height };
}

function isNumericColumn(rows: ChartRow[], key: string) {
    let numeric = false;
    for (const row of rows) {
        const value = row[key];
        if (value == null || value === '') continue; // a gap, not a verdict
        if (typeof value === 'object' || typeof value === 'boolean') return false;
        if (!Number.isFinite(Number(value))) return false;
        numeric = true;
    }
    return numeric;
}


export default function AppChart({ node }: NodeProps<ChartProps>) {
    const { mode, runAction, actionState, dataState, scope, appDesign, appFormat } = useRuntime();
    const { t } = useTranslation();
    const props = node.props || {};
    const {
        chartType = 'bar', title = null, xKey = 'label', series = [],
        stacked = false, showLegend = true, showGrid = true, valueFormat = 'number',
        xType = 'category', yMin = null, yMax = null,
        referenceLines = [], referenceBands = [], unitLabel = null,
    } = props;
    // orientation (spec): only a BAR chart can lie down; every other type
    // silently ignores it. Horizontal bars read categories off the Y axis, so
    // the time-axis machinery (numeric X) steps aside for it below.
    const horizontal = chartType === 'bar' && props.orientation === 'horizontal';
    const resolved = resolveBinding(props.source, { actionState, dataState, scope });
    const { value: source, isLoading, error, errorCode } = useStickyBinding(resolved);
    const [wrapRef, width, measuredHeight] = useMeasuredBox();
    // One measure without a split resolves to its number: one bar (chartRows.ts).
    const rows = useMemo<ChartRow[]>(() => chartRowsOf(source, xKey, resolved.measureColumns), [source, xKey, resolved.measureColumns]);
    const onMeasures = !!props.source && typeof props.source === 'object' && (props.source as { kind?: unknown }).kind === 'measures';

    // Edit mode never shows a blank box: fall back to a built-in sample series. Not on measures:
    // made-up numbers there would read as the measure's own, so its empty state shows instead.
    const usingPlaceholder = rows.length === 0 && mode === 'edit' && !isLoading && !onMeasures;
    const baseData: ChartRow[] = usingPlaceholder ? PLACEHOLDER_DATA : rows;
    const baseXKey = usingPlaceholder ? PLACEHOLDER_XKEY : xKey;

    // A time axis needs a numeric x. Rows whose xKey does not parse as a date
    // are dropped — and if NONE parse (a mis-set xKey, or a placeholder whose
    // sample labels are words) the chart falls back to the category axis rather
    // than rendering an empty plot.
    const timeRows = useMemo(
        () => (xType === 'time' && !usingPlaceholder ? toTimeRows(baseData, baseXKey) : []),
        [xType, usingPlaceholder, baseData, baseXKey],
    );
    const isTime = xType === 'time' && timeRows.length > 0 && !horizontal;
    const data: ChartRow[] = isTime ? timeRows : baseData;
    const effectiveXKey = isTime ? TIME_KEY : baseXKey;
    // A chart on measures writes its numbers in the person's language (measureChartFormat.ts); period
    // categories ("2026-10", "2026-Q4") read in it on every plot (useCategoryLabels.ts).
    const chartFormat = useChartAppFormat(appFormat, resolved.measureColumns);
    const categories = useCategoryLabels(data.map((row) => row[effectiveXKey]), chartFormat);
    // A chart of a report: the menu of a clicked bar, the drill path, the rows behind a number (useChartReport.tsx).
    const report = useChartReport({ node, source: props.source, label: categories.title, columns: resolved.measureColumns });
    const activeSeries = useMemo<SeriesSpec[]>(() => {
        if (usingPlaceholder) return [{ key: PLACEHOLDER_SERIES_KEY, label: 'Sample' }];
        const configured = (Array.isArray(series) ? series : []).filter((s) => s && s.key);
        if (configured.length) return configured.slice(0, MAX_SERIES);
        // On a time axis the ORIGINAL date column is still on every row. If it
        // holds epoch numbers (Withings' `modified` does) it types as numeric
        // and would be auto-plotted as a series — a 1.7-billion-tall bar next
        // to an 81 kg one. Exclude it explicitly.
        return deriveSeries(data, effectiveXKey, isTime ? [baseXKey] : []).map((one) => ({ ...one, label: measureSeriesLabel(one.key, one.label, resolved.measureColumns) }));
    }, [usingPlaceholder, series, data, effectiveXKey, isTime, baseXKey, resolved.measureColumns]);

    // Brand palette (design.chartPalette:'brand') derives from the app's
    // primary colour; anything else keeps the classic categorical set.
    const palette = useMemo(
        () => (appDesign?.chartPalette === 'brand' && appDesign.primary ? brandPalette(appDesign.primary) : null),
        [appDesign?.chartPalette, appDesign?.primary],
    );

    // Charts used to be frozen: every recharts animation was hard-disabled, so
    // data appeared with a snap. They animate in the RUN view when the design
    // allows it — the edit canvas stays still (stable screenshots and tests),
    // and 'none' / the OS reduced-motion setting always win.
    const animate = mode === 'run'
        && appDesign?.motion !== 'none'
        && !(typeof window !== 'undefined' && window.matchMedia
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (error) return <ErrorText error={error} errorCode={errorCode} />;
    if (isLoading) return <SkeletonLines lines={4} />;
    if (rows.length === 0 && !usingPlaceholder) {
        return <EmptyText text={onMeasures
            ? t('studio_measures.chart_empty', 'This measure has no numbers to show yet.')
            : t('studio_apps_runtime.chart.empty', 'No chart data yet.')} />;
    }

    // recharts is driven by explicit pixels here (not ResponsiveContainer), so
    // 'fill' has to become a measured number: see chartFitOf.
    const fill = isFill(node);
    const { fitted, height } = chartFitOf(fill, node.style?.height ?? '', title, measuredHeight);
    // The unit rides on tick and tooltip alike (72 what?); a change in % reads as a percentage (measureChartFormat.ts).
    const unit = typeof unitLabel === 'string' && unitLabel.trim() ? unitLabel.trim() : null;
    const formats = chartFormatters({ valueFormat, appFormat: chartFormat, formatOptions: chartFormatWithScale(props.formatOptions, props.source, activeSeries.map((s) => String(s.key))), unit, columns: resolved.measureColumns, seriesKeys: activeSeries.map((one) => one.key), secondKeys: chartType === 'combo' ? activeSeries.filter((one) => one.yAxis === 'right').map((one) => one.key) : [] });
    const fmt = formats.axis;
    const isPie = chartType === 'pie' || chartType === 'donut';

    const grid = showGrid && !isPie
        ? <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID_STROKE} />
        : null;

    // ── cartesian axes, shared by line/area/bar ──────────────────────
    const spanMs = isTime && data.length > 1 ? Number(data[data.length - 1][TIME_KEY]) - Number(data[0][TIME_KEY]) : 0;
    // A line starts exactly at its first point; a BAR is centred on it, so with
    // an unpadded domain half of the first and last bars sit outside the plot.
    // Pad by half a slot for bars only — a padded line chart would start at an
    // arbitrary date before the first reading.
    const timePad = (chartType === 'bar' && data.length) ? (spanMs / Math.max(1, data.length - 1)) / 2 || 43200_000 : 0;
    const xAxis = isTime ? (
        <XAxis
            dataKey={TIME_KEY}
            type="number"
            scale="time"
            // 'dataMin'/'dataMax' rather than recharts' default padded domain:
            // a measurement history should start at the first reading, not at a
            // rounded tick before it.
            domain={timePad
                ? [(dataMin) => dataMin - timePad, (dataMax) => dataMax + timePad]
                : ['dataMin', 'dataMax']}
            tickFormatter={timeTickFormatter(spanMs, appFormat)}
            {...CHART_AXIS}
        />
    ) : (
        <XAxis dataKey={effectiveXKey} {...periodAxis(categories.label)} {...CHART_AXIS} />
    );

    const hasYMin = Number.isFinite(Number(yMin));
    const hasYMax = Number.isFinite(Number(yMax));
    const valueDomain: ValueDomain = [hasYMin ? Number(yMin) : 'auto', hasYMax ? Number(yMax) : 'auto'];
    const yAxis = (
        <YAxis
            tickFormatter={fmt}
            domain={valueDomain}
            // recharts reserves 60px for the y-axis, which a unit suffix
            // overruns: "132 mmHg" wrapped onto two lines and collided with the
            // plot. Widen by roughly the suffix, capped so a long unit cannot
            // eat the chart it is labelling.
            width={unit ? Math.min(60 + unit.length * 8, 120) : undefined}
            {...CHART_AXIS}
        />
    );

    const references = chartReferences({
        bands: usableReferenceBands(referenceBands),
        lines: usableReferenceLines(referenceLines),
        horizontal,
        pinned: hasYMin && hasYMax,
    });

    const tooltip = (
        <Tooltip
            contentStyle={CHART_TOOLTIP_STYLE}
            formatter={(v, name, item) => formats.tooltip(v, name, item)}
            labelFormatter={isTime ? (v) => timeLabelFormatter(v, appFormat) : categories.title}
        />
    );
    const legend = showLegend ? <Legend wrapperStyle={{ fontSize: 11 }} /> : null;

    // Clicking a point runs the wired action with that row; a chart that reads measures opens the menu of the bar instead.
    const menu = report.active && !node.onRowClick;
    const clickable = mode === 'run' && !usingPlaceholder && (!!node.onRowClick || menu);
    const emitRow = (row: unknown, at?: { x?: number; y?: number; series?: string | null }) => {
        if (!clickable || !row || typeof row !== 'object') return;
        const { [TIME_KEY]: _t, ...clean } = row as ChartRow;
        if (menu) report.onPoint(clean, at?.series ?? null, at?.x, at?.y);
        else if (node.onRowClick) runAction(node.onRowClick, { formValues: clean, item: clean });
    };
    const chartClick = clickable
        ? (state: Parameters<typeof chartHit>[0]) => { const hit = chartHit(state); emitRow(hit.payload ?? (Number.isInteger(hit.index) ? { ...data[hit.index] } : undefined), hit); }
        : undefined;

    // Bar width on a time axis (see the Bar in barPlot). Undefined on a category
    // axis, where recharts' own band sizing is right.
    const barSize = isTime ? timeBarSize(width, data.length, activeSeries.length, stacked) : undefined;

    const chart = chartPlot({
        chartType, horizontal, width, height, data, xKey: effectiveXKey, series: activeSeries, palette, animate, stacked,
        clickable, chartClick, emitRow, fmt, fmtSecond: formats.second, valueDomain, barSize, catLabel: categories.label,
        parts: { xAxis, yAxis, grid, references, tooltip, legend },
    });

    return (
        <div
            className={`w-full min-w-0${report.active ? ' relative' : ''}${fitted ? ' flex flex-col h-full min-h-0' : ''}${fill ? ' app-fill' : ''} bfa-chart__root`}
            data-app-chart={chartType}
            data-app-chart-orientation={horizontal ? 'horizontal' : undefined}
            data-app-chart-fitted={fitted || undefined}
            data-app-chart-xtype={isTime ? 'time' : 'category'}
        >
            {report.header}
            {title ? (
                <div className={`text-sm font-semibold mb-2${fitted ? ' shrink-0' : ''} text-[var(--text-primary)] bfa-chart__title`}>{title}</div>
            ) : null}
            {/* overflow-hidden, not auto: when the plot is momentarily larger
                than the room left (the frame before the first measurement) it
                gets clipped, never a scrollbar. The measurement that follows
                shrinks the plot to fit — the chart scales down rather than
                asking to be scrolled. */}
            <div
                ref={wrapRef}
                className={`w-full overflow-hidden${fitted ? ' flex-1 min-h-0' : ''} bfa-chart__plot`}
                style={fitted ? undefined : { height }}
            >
                {chart}
            </div>
            <MeasureAsOf asOf={usingPlaceholder ? null : resolved.asOf} skipped={resolved.contextSkipped} filteredBy={resolved.filteredBy} />
            {report.overlay}
        </div>
    );
}
