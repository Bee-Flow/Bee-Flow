/**
 * How a chart writes its numbers (AppChart.tsx). Two things a measure answer decides:
 *
 *   - a series shown as a change in % or a share holds fractions (0.25): it reads as a percentage on
 *     the axis and in the tooltip, never in the chart's own value format. A chart that kept the
 *     currency of the measure it showed before read "-€1, -€0, €0" for a change of -40%.
 *   - the numbers of a chart on measures are written in the language the person reads Bee Flow in,
 *     as the numbers of the measure's panel are (the app's format keeps its currency and decimals).
 *
 * Any other chart writes its numbers exactly as before.
 */
import useTranslation from '@/hooks/useTranslation';
import { makeValueFormatter } from '../chartPalette';
import { measureFormatOptions, type MeasureColumnInfo } from '../measureBinding';

type Fmt = (v: unknown) => string;

export interface ChartFormatInput {
    valueFormat?: string;
    appFormat: unknown;
    formatOptions: unknown;
    unit: string | null;
    /** What a measure answer says about its columns; undefined for any other source. */
    columns: Readonly<Record<string, MeasureColumnInfo>> | undefined;
    seriesKeys: string[];
    /** The series of a combo chart drawn on the second (right) axis. */
    secondKeys?: string[];
}

export interface ChartFormatters {
    /** The value axis (and the labels on bars). */
    axis: Fmt;
    /** The tooltip: per series, as recharts hands it the series' data key. */
    tooltip: (value: unknown, name: unknown, item: { dataKey?: unknown } | undefined) => string;
    /** The second (right) axis of a combo chart: a count beside amounts reads as a plain number, never as euros. */
    second?: Fmt;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The app's format a chart reads: on measures (`columns` set), with the person's language; any other chart as it was. */
export function chartAppFormat(appFormat: unknown, columns: unknown, sessionLocale: string | undefined): unknown {
    return columns && sessionLocale ? { ...(isObj(appFormat) ? appFormat : {}), language: sessionLocale } : appFormat;
}

/** chartAppFormat in the language the person reads Bee Flow in. */
export function useChartAppFormat(appFormat: unknown, columns: unknown): unknown {
    return chartAppFormat(appFormat, columns, useTranslation().locale);
}

/** Inherit the saved measure's display only for an unformatted single series. */
function inheritedFormatter(input: ChartFormatInput): Fmt | null {
    if (input.valueFormat && input.valueFormat !== 'auto') return null;
    if (input.formatOptions || input.unit || input.seriesKeys.length !== 1) return null;
    const info = input.columns?.[input.seriesKeys[0]];
    if (!info?.format || info.kind !== 'measure' || info.show) return null;
    const app = input.appFormat;
    const options = measureFormatOptions(info.format, isObj(app) && typeof app.currency === 'string' ? app.currency : undefined);
    const style = info.format.style;
    return makeValueFormatter(style === 'currency' || style === 'percent' ? style : 'number', { app, options });
}

/** The chart's formatters; `appFormat` is the one chartAppFormat answered. */
export function chartFormatters(input: ChartFormatInput): ChartFormatters {
    const inherited = inheritedFormatter(input);
    if (inherited) return { axis: inherited, tooltip: (v) => inherited(v) };
    const base = valueFormatters(input);
    const second = new Set(input.secondKeys ?? []);
    // An amount format on a chart whose second axis holds another kind of number (deals beside revenue): that axis is plain numbers.
    if (!second.size || input.valueFormat !== 'currency') return base;
    const plain = makeValueFormatter('number', { app: input.appFormat, options: input.formatOptions });
    return { ...base, second: plain, tooltip: (v, name, item) => (second.has(String(item?.dataKey ?? '')) ? plain(v) : base.tooltip(v, name, item)) };
}

function valueFormatters(input: ChartFormatInput): ChartFormatters {
    const { appFormat } = input;
    const format = !input.valueFormat || input.valueFormat === 'auto' ? 'number' : input.valueFormat;
    const base = makeValueFormatter(format, { app: appFormat, options: input.formatOptions });
    const valueFmt: Fmt = input.unit ? (v) => `${base(v)} ${input.unit}` : base;
    const percentKeys = new Set(input.seriesKeys.filter((k) => !!input.columns?.[k]?.show));
    if (!percentKeys.size) return { axis: valueFmt, tooltip: (v) => valueFmt(v) };
    const percentFmt = makeValueFormatter('percent', { app: appFormat, options: { percentScale: 'fraction' } });
    // Every series a percentage: so is the axis. Mixed: the axis keeps the values, each tooltip line its own.
    const allPercent = input.seriesKeys.length > 0 && input.seriesKeys.every((k) => percentKeys.has(k));
    return {
        axis: allPercent ? percentFmt : valueFmt,
        tooltip: (v, _name, item) => (percentKeys.has(String(item?.dataKey ?? '')) ? percentFmt(v) : valueFmt(v)),
    };
}
