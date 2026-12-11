/**
 * The number a tile (AppStat.tsx) shows of a measure. A measure without a split is one number. A
 * measure split by a date per month is a row per month, and the tile used to say "4 items": it now
 * shows the latest period's value with that period named under it, which is what such a tile can
 * truthfully show. A split that is no date (per region) has no one number to show: the tile says
 * so in a plain sentence instead of counting rows.
 *
 * The number is written in the language the person reads Bee Flow in, as the measure's panel and
 * its charts write it; a share or a change in % as a percentage.
 */
import useTranslation from '@/hooks/useTranslation';
import { measureFormatOptions, type MeasureColumnInfo } from '../measureBinding';
import { periodTitle } from './chartPeriodLabels';

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);

export interface MeasureStat {
    /** The number to show (undefined with `needsOne`). */
    value: unknown;
    /** The formatOptions it is written with. */
    options: Record<string, unknown> | undefined;
    /** The latest period the number is of, as its key ("2026-11"); null for a number of no period. */
    period: string | null;
    /** A split that is no date: no one number to show. */
    needsOne: boolean;
}

const PERCENT = Object.freeze({ percentScale: 'fraction', decimals: 1 });

/** The options of a measure column: a percentage for a share or a change in %, else its own format. */
function optionsOf(info: MeasureColumnInfo | undefined, appCurrency: string | undefined): Record<string, unknown> | undefined {
    if (!info) return undefined;
    return info.show ? { ...PERCENT } : measureFormatOptions(info.format, appCurrency);
}

/**
 * What a tile shows of a measures binding's resolved value; null for a binding that is no measures
 * binding (`columns` undefined). `measureFormat` is the format the resolver gave one plain number.
 */
export function measureStatOf(value: unknown, columns: Readonly<Record<string, MeasureColumnInfo>> | undefined, measureFormat: unknown, appCurrency: string | undefined): MeasureStat | null {
    if (!columns) return null;
    if (!Array.isArray(value)) return { value, options: measureFormatOptions(measureFormat, appCurrency), period: null, needsOne: false };
    const keys = Object.keys(columns);
    const by = keys.find((k) => columns[k].kind === 'by');
    const measure = keys.find((k) => columns[k].kind === 'measure');
    const rows = value.filter(isRow);
    const latest = [...rows].reverse().find((r) => measure && r[measure] !== null && r[measure] !== undefined);
    // The rows of a date split come oldest first (the read sorts by its splits): the last one with a number is the latest period.
    if (!by || !columns[by].level || !measure || !latest) return { value: undefined, options: undefined, period: null, needsOne: true };
    return { value: latest[measure], options: optionsOf(columns[measure], appCurrency), period: typeof latest[by] === 'string' ? latest[by] as string : null, needsOne: false };
}

/** The line under the tile's number: the period it is of ("Nov 2026, the latest period"). */
export function MeasureStatPeriod({ period }: { period: string | null }) {
    const { t, locale } = useTranslation();
    if (!period) return null;
    return (
        <div className="text-xs text-[var(--text-muted)] bfa-stat__period" data-app-stat-period="true">
            {t('studio_measures.stat_latest_period', '{period}, the latest period', { period: periodTitle(period, locale) })}
        </div>
    );
}
