/**
 * Variants of a measure in a query: time comparisons and shares.
 *
 *   measures: ['revenue',
 *              { measure: 'revenue', variant: { accumulate: 'ytd', compare: 'previousYear', as: 'changePct', toDate: true } },
 *              { measure: 'revenue', share: 'total', ignore: ['customer.region'] },
 *              { measure: 'revenue', as: 'revenue_2' }]
 *
 *   accumulate  ytd | qtd | mtd (from the start of the fiscal year, fiscal quarter, month up to
 *               the period's last day), running (everything up to it), { rolling: { n, level } }
 *               (the n periods of a level that end with it)
 *   compare     previousPeriod (one period of the row's level back; with no date split, the
 *               range's own length) | previousYear
 *   as          value (the compared value) | change (now minus then) | changePct (that change as
 *               a fraction of then; empty when then is 0). Without compare: the value.
 *   toDate      the same days: a period that is not over yet is cut at today, and the period it
 *               is compared with is cut at the same day.
 *   share       total (of every row of the answer) | parent (of the rows that share every split
 *               but the last) | all (of everything the viewer may read, without the query's
 *               filters); `ignore` leaves the filters on those paths out of the whole it is a
 *               share of.
 *
 * A row of a date split, or the range when the query has no date split, is a period
 * [start, end]. A variant reads the facts in a window around it: the compiler joins the calendar
 * (gap-free), folds every measure once per window, computes the variants over those folds and
 * cuts the answer back to the periods asked for (measurePipeline.mts).
 */

import { fail } from './measureFilters.mts';
import { measureLimit, limitWords, rangeWords } from './measureLimits.mts';
import { periodStartSql, periodEndSql, shiftSql, LEVEL_RANK, type PeriodCalendar } from './calendarTable.mts';
import { expandTimeEntry, type TimeVariant } from './timeVariants.mts';

export type Accumulate = 'ytd' | 'qtd' | 'mtd' | 'running' | { rolling: { n: number; level: string } };
export type Compare = 'previousPeriod' | 'previousYear';
export type ShowAs = 'value' | 'change' | 'changePct';
export type Share = { of: 'total' | 'parent' | 'all'; ignore: string[] };

/** A window of the facts around a period: one fold per (base measure, window). */
export type Window = { accumulate: Accumulate | null; compare: Compare | null; toDate: boolean };

export type Entry = {
    /** The measure key. */
    key: string;
    /** The column the answer gives it. */
    alias: string;
    /** The window of its value (the current one), and the one it is compared with. */
    current: Window;
    compareWith: Window | null;
    as: ShowAs;
    share: Share | null;
    /** True for a plain measure key (or { measure } alone). */
    plain: boolean;
    /** The switch of the measure this entry is ({ measure, time }: timeVariants.mts), if any. */
    time?: TimeVariant;
};

const ACCUMULATE_WORDS: readonly string[] = Object.freeze(['ytd', 'qtd', 'mtd', 'running']);
const COMPARE_WORDS: readonly string[] = Object.freeze(['previousPeriod', 'previousYear']);
const AS_WORDS: readonly string[] = Object.freeze(['value', 'change', 'changePct']);
const SHARE_WORDS: readonly string[] = Object.freeze(['total', 'parent', 'all']);
const ROLLING_LEVELS: readonly string[] = Object.freeze(['day', 'week', 'month', 'quarter', 'year']);
const ENTRY_KEYS = new Set(['measure', 'as', 'variant', 'share', 'ignore']);
const VARIANT_KEYS = new Set(['accumulate', 'compare', 'as', 'toDate']);
const ALIAS_RE = /^[a-z_][a-z0-9_]{0,62}$/;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function accumulateOf(v: unknown, key: string): Accumulate | null {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string' && ACCUMULATE_WORDS.includes(v)) return v as Accumulate;
    if (isObject(v) && isObject(v.rolling) && Object.keys(v).length === 1) {
        const n = v.rolling.n;
        const level = v.rolling.level;
        if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > measureLimit('rollingPeriods')) fail(`"${key}": rolling.n is a whole number, ${rangeWords('rollingPeriods')}`);
        if (!ROLLING_LEVELS.includes(level as string)) fail(`"${key}": rolling.level is one of ${ROLLING_LEVELS.join(', ')}`);
        return { rolling: { n: n as number, level: level as string } };
    }
    return fail(`"${key}": variant.accumulate is one of ${ACCUMULATE_WORDS.join(', ')} or { rolling: { n, level } }`);
}

function accumulateWord(a: Accumulate | null): string {
    if (!a) return '';
    return typeof a === 'string' ? a : `rolling${a.rolling.n}${a.rolling.level}`;
}

/** The answer's column of an entry when it names none: the key and its variant words. */
function defaultAlias(key: string, current: Window, compare: Compare | null, as: ShowAs, share: Share | null): string {
    const parts = [key];
    const acc = accumulateWord(current.accumulate);
    if (acc) parts.push(acc);
    if (compare) parts.push(compare === 'previousYear' ? 'py' : 'pp');
    if (compare && as !== 'value') parts.push(as === 'change' ? 'change' : 'change_pct');
    if (share) parts.push(share.of === 'total' ? 'share' : `share_${share.of}`);
    return parts.join('_').toLowerCase().slice(0, 63);
}

function shareOf(e: Record<string, unknown>, key: string): Share | null {
    if (e.share === undefined) {
        if (e.ignore !== undefined) fail(`"${key}": ignore goes with share`);
        return null;
    }
    if (!SHARE_WORDS.includes(e.share as string)) fail(`"${key}": share is one of ${SHARE_WORDS.join(', ')}`);
    const ignore = e.ignore === undefined ? [] : e.ignore;
    if (!Array.isArray(ignore) || ignore.length > measureLimit('ignorePaths') || !ignore.every((p) => typeof p === 'string' && p)) fail(`"${key}": ignore is a list of ${limitWords('ignorePaths')} paths`);
    return { of: e.share as Share['of'], ignore: [...new Set(ignore as string[])] };
}

/** The `variant` of an entry, checked word by word. */
function variantOf(v: unknown, key: string): { accumulate: Accumulate | null; compare: Compare | null; as: ShowAs; toDate: boolean } {
    if (v !== undefined && !isObject(v)) fail(`"${key}": variant is { accumulate?, compare?, as?, toDate? }`);
    const variant = isObject(v) ? v : {};
    const vExtra = Object.keys(variant).filter((k) => !VARIANT_KEYS.has(k));
    if (vExtra.length) fail(`"${key}": a variant does not read ${vExtra.join(', ')}`);
    const accumulate = accumulateOf(variant.accumulate, key);
    if (variant.compare !== undefined && !COMPARE_WORDS.includes(variant.compare as string)) fail(`"${key}": variant.compare is one of ${COMPARE_WORDS.join(', ')}`);
    const compare = (variant.compare ?? null) as Compare | null;
    if (variant.as !== undefined && !AS_WORDS.includes(variant.as as string)) fail(`"${key}": variant.as is one of ${AS_WORDS.join(', ')}`);
    const as = (variant.as ?? 'value') as ShowAs;
    if (as !== 'value' && !compare) fail(`"${key}": variant.as "${as}" compares with a period; give variant.compare too`);
    if (variant.toDate !== undefined && typeof variant.toDate !== 'boolean') fail(`"${key}": variant.toDate is true or false`);
    return { accumulate, compare, as, toDate: variant.toDate === true };
}

/** One entry of `measures`: a key, { measure, time, as? } (timeVariants.mts), or { measure, as?, variant?, share?, ignore? }. */
export function parseEntry(raw: unknown): Entry {
    const { entry, time } = expandTimeEntry(raw);
    const parsed = parseVariantEntry(entry);
    return time ? { ...parsed, time } : parsed;
}

function parseVariantEntry(entry: unknown): Entry {
    if (typeof entry === 'string' && entry) {
        return { key: entry, alias: entry, current: { accumulate: null, compare: null, toDate: false }, compareWith: null, as: 'value', share: null, plain: true };
    }
    if (!isObject(entry) || typeof entry.measure !== 'string' || !entry.measure) return fail('each entry of measures is a measure key or { measure: <key>, variant?, share?, as? }');
    const key = entry.measure;
    const extra = Object.keys(entry).filter((k) => !ENTRY_KEYS.has(k));
    if (extra.length) fail(`"${key}": an entry of measures does not read ${extra.join(', ')}`);
    const { accumulate, compare, as, toDate } = variantOf(entry.variant, key);
    const share = shareOf(entry, key);
    const timed = !!(accumulate || compare || toDate);
    if (share && timed) fail(`"${key}": a share and a time variant go in separate entries`);
    const current: Window = { accumulate, compare: null, toDate };
    return {
        key, alias: aliasOf(entry.as, key, () => defaultAlias(key, current, compare, as, share)), current,
        compareWith: compare ? { accumulate, compare, toDate } : null, as, share, plain: !share && !timed,
    };
}

function aliasOf(given: unknown, key: string, fallback: () => string): string {
    const alias = given === undefined ? fallback() : given;
    if (typeof alias !== 'string' || !ALIAS_RE.test(alias)) fail(`"${key}": as names the column: lowercase letters, digits and _`);
    return alias as string;
}

/** Does the entry read a window of time (anything but the period itself)? */
export function isTimeVariant(e: Entry): boolean {
    return !!(e.current.accumulate || e.current.toDate || e.compareWith);
}

export function windowKey(w: Window): string {
    return `${accumulateWord(w.accumulate) || '-'}|${w.compare ?? '-'}|${w.toDate ? 'd' : '-'}`;
}

/** The windows a list of entries folds over, each once, the plain period first. */
export function windowsOf(entries: Entry[]): Window[] {
    const out = new Map<string, Window>([[windowKey({ accumulate: null, compare: null, toDate: false }), { accumulate: null, compare: null, toDate: false }]]);
    for (const e of entries) {
        out.set(windowKey(e.current), e.current);
        if (e.compareWith) out.set(windowKey(e.compareWith), e.compareWith);
    }
    return [...out.values()];
}

/**
 * The level one row's period is: a date split's level, a relative range's, or null for a range of
 * days (its previous period is the same number of days before it).
 */
export type PeriodLevel = string | null;

/**
 * The bounds of a window around the period in `p` (columns of the periods CTE: start `ps`, end
 * `pe`, and `pa`, the end cut at today), as SQL over those columns; `lo` null means no lower
 * bound (running).
 */
export function windowBounds(w: Window, p: { ps: string; pe: string; pa: string }, level: PeriodLevel, cal: PeriodCalendar): { lo: string | null; hi: string } {
    let start = p.ps;
    let anchor = w.toDate ? p.pa : p.pe;
    if (w.compare) {
        const back = w.compare === 'previousYear' ? 'year' : level;
        if (back === null) {
            const days = `(${p.pe} - ${p.ps} + 1)`;
            start = `(${p.ps} - ${days})`;
            anchor = `(${anchor} - ${days})`;
        } else {
            start = shiftSql(p.ps, back, -1);
            // A whole period ends where its own period ends (a February has 29 days in a leap
            // year); a period of days or weeks ends on the shifted day.
            const fine = level === null || (LEVEL_RANK[level] ?? 0) <= LEVEL_RANK.week;
            const whole = fine ? shiftSql(p.pe, back, -1) : periodEndSql(start, level as string, cal);
            // Only the period that holds today is cut: a period that is over, or has not begun, is compared whole.
            anchor = w.toDate ? `(CASE WHEN ${p.pa} < ${p.pe} AND ${p.pa} >= ${p.ps} THEN ${shiftSql(p.pa, back, -1)} ELSE ${whole} END)` : fine ? shiftSql(anchor, back, -1) : whole;
        }
    }
    const acc = w.accumulate;
    if (!acc) return { lo: start, hi: anchor };
    if (acc === 'running') return { lo: null, hi: anchor };
    if (acc === 'ytd') return { lo: periodStartSql(anchor, 'fiscalYear', cal), hi: anchor };
    if (acc === 'qtd') return { lo: periodStartSql(anchor, 'fiscalQuarter', cal), hi: anchor };
    if (acc === 'mtd') return { lo: periodStartSql(anchor, 'month', cal), hi: anchor };
    const { n, level: l } = acc.rolling;
    return { lo: shiftSql(periodStartSql(anchor, l, cal), l, -(n - 1)), hi: anchor };
}
