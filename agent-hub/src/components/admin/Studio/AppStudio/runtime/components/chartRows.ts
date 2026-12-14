/**
 * The rows a chart plots from its resolved value. A list of rows plots as it is. A measures
 * binding with one measure and no split resolves to that measure's one number (a stat tile reads
 * it so: measureBinding.measureValue); a chart plots it as one bar, named by the measure, under
 * the x-axis key it reads.
 */
import type { MeasureColumnInfo } from '../measureBinding';
import type { ChartRow } from './AppChart.types';

type Columns = Readonly<Record<string, MeasureColumnInfo>> | undefined;

/** The key and name of the one measure column of an answer, or null. */
function onlyMeasure(columns: Columns): { key: string; name: string } | null {
    const measures = Object.entries(columns ?? {}).filter(([, c]) => c.kind === 'measure');
    if (measures.length !== 1) return null;
    const [key, info] = measures[0];
    return { key, name: info.name || key };
}

export function chartRowsOf(value: unknown, xKey: string, columns: Columns): ChartRow[] {
    if (Array.isArray(value)) return value.filter((r): r is ChartRow => !!r && typeof r === 'object');
    const measure = onlyMeasure(columns);
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!measure || !Number.isFinite(number)) return [];
    return [{ [xKey]: measure.name, [measure.key]: number }];
}

/** A series of a measure answer is named by its measure, not by its key. */
export function measureSeriesLabel(key: string, label: string | undefined, columns: Columns): string | undefined {
    const info = columns?.[key];
    return info?.kind === 'measure' && info.name && (label === undefined || label === key) ? info.name : label;
}
