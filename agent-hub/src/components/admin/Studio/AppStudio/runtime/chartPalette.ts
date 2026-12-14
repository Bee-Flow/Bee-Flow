/**
 * App Studio runtime — the categorical chart palette + shared value formatting.
 *
 * The palette is copied verbatim from the notebook ChartView
 * (src/editor/nodeviews/ChartView.jsx): blues / greens / warm / teal / pink,
 * with NO violet or indigo hues (hard house rule — see AppStudio.noPurple.test).
 * AppChart (and AppStat's sparkline) draw ONLY from here so a chart never emits
 * a banned colour, and the axes / grid / tooltip stay on platform tokens.
 */

// Categorical palette — no purple/violet/indigo by house rule.
export const CHART_COLORS = [
    '#3b82f6', // blue
    '#22c55e', // green
    '#f97316', // orange
    '#eab308', // yellow
    '#14b8a6', // teal
    '#ef4444', // red
    '#06b6d4', // cyan
    '#ec4899', // pink
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Nth palette colour, wrapping (and tolerant of negative indexes). */
export function chartColorAt(index: number) {
    const n = CHART_COLORS.length;
    const i = Number.isFinite(index) ? ((Math.trunc(index) % n) + n) % n : 0;
    return CHART_COLORS[i];
}

/**
 * A series' colour: an explicit #rrggbb literal on the series wins; anything
 * else (empty / a name / a bad value) falls back to the palette slot for its
 * index. We only honour a literal hex — role names could resolve to a banned
 * hue and there is no purple in the palette, so this can never emit one.
 */
export function resolveSeriesColor(color: unknown, index: number, palette: string[] | null = null) {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- HEX_RE is anchored with a fixed-length class: linear
    if (typeof color === 'string' && HEX_RE.test(color.trim())) return color.trim();
    // A brand palette (App Design v2, design.chartPalette:'brand') is derived
    // from the app's primary colour — charts then belong to the app instead of
    // looking like every other chart. Absent = the classic categorical set.
    if (Array.isArray(palette) && palette.length) {
        const n = palette.length;
        const i = Number.isFinite(index) ? ((Math.trunc(index) % n) + n) % n : 0;
        return palette[i];
    }
    return chartColorAt(index);
}

// Keep the platform axes and give the tick labels the same contrast as a table
// header, including in an app whose theme is darker than the editor.
import { CHART_AXIS as BASE_AXIS } from '@/components/shared/charts/chartChrome';
export { CHART_GRID_STROKE, CHART_TOOLTIP_STYLE } from '@/components/shared/charts/chartChrome';
export const CHART_AXIS = { ...BASE_AXIS, tick: { fill: 'var(--text-secondary)' } };

// A sparse series should read as bars even when it has just one category.
export const MAX_BAR_SIZE = 42;

/**
 * A number formatter for tick / tooltip values: makeValueFormatter(valueFormat, { app, options }?)
 * from the shared formatter (src/shared/format/valueFormat.mjs). `valueFormat` is the chart's
 * enum: 'number' | 'percent' | 'currency'. Non-finite input passes through untouched so
 * labels/strings still render. Without the second argument (or with no format and no
 * formatOptions in it) it is the formatter charts always had: EUR without decimals, the
 * viewer's own locale.
 */
export { makeValueFormatter } from '@shared/format/valueFormat.mjs';

// A neutral sample series used in edit mode when a chart has no bound data yet,
// so the canvas never shows an empty box. Deterministic (no randomness) so the
// preview is stable across renders.
export const PLACEHOLDER_XKEY = 'label';
export const PLACEHOLDER_SERIES_KEY = 'value';
export const PLACEHOLDER_DATA = [
    { label: 'Mon', value: 12 },
    { label: 'Tue', value: 18 },
    { label: 'Wed', value: 9 },
    { label: 'Thu', value: 22 },
    { label: 'Fri', value: 16 },
];

