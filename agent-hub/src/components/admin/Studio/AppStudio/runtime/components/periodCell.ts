/**
 * A table or data grid cell of a measure answer. The answer describes its columns (`measureColumns`
 * of the resolved binding, runtime/measureBinding.ts): a split column with the level of its
 * periods, a measure shown as a share or a change in %, each with its name.
 *
 *   - a period key reads as the chart reads it (chartPeriodLabels.ts): "aug 2026", "jul – sep
 *     2026"; a key of the fiscal year ("FY2025-Q4") in words. It used to print as it came
 *     ("2026-08"), or as "1 Aug 2026" for a whole month once a date format was set by hand.
 *   - a share or a change in % reads as a percentage, never with the measure's currency.
 *   - a column without a label of its own is headed by its name: "Closed per month", "Won
 *     revenue", not `closed_on_month` and `won_revenue`.
 *
 * Only a column the answer describes: an ordinary table's text field that merely looks like a date
 * (a `birth_day` of "1985-04-12") stays exactly as it is.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { MeasureColumnInfo } from '../measureBinding';
import { periodTitle } from './chartPeriodLabels';

const FISCAL = /^FY(\d{4})(?:-(Q|P)(\d{1,2}))?$/;

/** A key of the fiscal year in words, or null when it is no such key. */
function fiscalText(value: string, level: string, t: TranslateFn): string | null {
    const m = FISCAL.exec(value);
    if (!m) return null;
    const year = m[1];
    const n = m[3] ? Number(m[3]) : null;
    if (level === 'fiscalYear' && !m[2]) return t('studio_measures.fiscal_year_key', 'Fiscal year {year}', { year });
    if (level === 'fiscalQuarter' && m[2] === 'Q') return t('studio_measures.fiscal_quarter_key', 'Quarter {n} of fiscal year {year}', { n, year });
    if (level === 'fiscalPeriod' && m[2] === 'P') return t('studio_measures.fiscal_period_key', 'Month {n} of fiscal year {year}', { n, year });
    return null;
}

/** The words of a cell of a split column at `level`, or null when the cell renders as before. */
export function periodCellText(value: unknown, format: string | undefined, level: string | undefined, locale: string | undefined, t: TranslateFn): string | null {
    if (typeof value !== 'string' || !level) return null;
    if (format && format !== 'text' && format !== 'date') return null;
    if (level.startsWith('fiscal')) return fiscalText(value, level, t);
    const text = periodTitle(value, locale);
    return text !== value ? text : null;
}

/** The formats a percentage of a measure overrides: none of its own, or a number's. A badge or a bar stays what it is. */
const NUMBER_FORMATS = new Set(['text', 'number', 'currency', 'percent']);

/** A share or a change in % (a fraction, 0.25) as a percentage, or null when the cell is no such number. */
export function percentCellText(value: unknown, format: string | undefined, percent: boolean | undefined, locale: string | undefined): string | null {
    if (!percent || value === null || value === undefined || value === '') return null;
    if (format && !NUMBER_FORMATS.has(format)) return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    try {
        return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(n);
    } catch {
        return `${(n * 100).toFixed(1)}%`;
    }
}

/** A level in the reader's words ("month", "fiscal quarter"). */
export function levelWord(level: string, t: TranslateFn): string {
    switch (level) {
        case 'day': return t('studio_measures.level_day', 'day');
        case 'week': return t('studio_measures.level_week', 'week');
        case 'quarter': return t('studio_measures.level_quarter', 'quarter');
        case 'year': return t('studio_measures.level_year', 'year');
        case 'fiscalPeriod': return t('studio_measures.level_fiscal_period', 'fiscal month');
        case 'fiscalQuarter': return t('studio_measures.level_fiscal_quarter', 'fiscal quarter');
        case 'fiscalYear': return t('studio_measures.level_fiscal_year', 'fiscal year');
        default: return t('studio_measures.level_month', 'month');
    }
}

/** The header of a measure answer's column: its field per its level, its measure and how it is shown; null without a name. */
export function measureColumnLabel(info: MeasureColumnInfo, t: TranslateFn): string | null {
    if (!info.name) return null;
    if (info.kind === 'by') return info.level ? t('studio_measures.column_by_date', '{field} per {level}', { field: info.name, level: levelWord(info.level, t) }) : info.name;
    if (info.show === 'changePct') return `${info.name} · ${t('studio_measures.show_change_pct_plain', 'The change in %')}`;
    if (info.show === 'share') return `${info.name} · ${t('studio_measures.show_share', 'Share of the total')}`;
    return info.name;
}

/** The columns of an answer, by key. */
export type MeasureColumns = Readonly<Record<string, MeasureColumnInfo>>;

/** A column as a measure answer describes it: the level of its periods, whether it is a percentage, and its header. */
export type MarkedColumn<C> = C & { periodLevel?: string; measurePercent?: boolean; measureFormat?: unknown };

/** Leave any explicit presentation alone. An unformatted measure inherits its saved unit. */
function inheritedDisplay(col: { format?: unknown; formatOptions?: unknown }, info: MeasureColumnInfo) {
    if (info.kind !== 'measure' || info.show || col.format || col.formatOptions) return {};
    const style = info.format?.style;
    const format = style === 'currency' || style === 'percent' ? style : 'number';
    return { format, measureFormat: info.format };
}

/**
 * The columns with what the answer says about them: `periodLevel` on a split, `measurePercent` on a
 * share or change in %, and a label of the answer's words where the column has none (or only its
 * key). The same list when the answer describes none of them.
 */
export function withMeasureColumns<C extends { key?: string; label?: string; format?: unknown; formatOptions?: unknown }>(cols: C[], info: MeasureColumns | undefined, t: TranslateFn): Array<MarkedColumn<C>> {
    if (!info || !cols.some((c) => typeof c.key === 'string' && info[c.key])) return cols;
    return cols.map((c) => {
        const own = typeof c.key === 'string' ? info[c.key] : undefined;
        if (!own) return c;
        const label = !c.label || c.label === c.key ? measureColumnLabel(own, t) : null;
        return {
            ...c,
            ...inheritedDisplay(c, own),
            ...(own.kind === 'by' && own.level ? { periodLevel: own.level } : {}),
            ...(own.show ? { measurePercent: true } : {}),
            ...(label ? { label } : {}),
        };
    });
}
