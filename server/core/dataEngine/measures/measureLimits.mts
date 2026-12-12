/**
 * The limits of measures, every one a setting (docs/docs/self-hosting/env.md) with a generous
 * default, read fresh on every call; 0 means unlimited. A limit decides whether a data model is
 * valid, and each installation may set its own, so a save or an import above this installation's
 * limit is refused with a sentence that names the limit and its setting.
 *
 *   STUDIO_MEASURE_MAX_PER_APP              1000   measures in one data model
 *   STUDIO_MEASURE_MAX_PER_QUERY              16   measures one query asks for
 *   STUDIO_MEASURE_MAX_PATH_HOPS               4   relations one path follows
 *   STUDIO_MEASURE_MAX_CALC_DEPTH             10   levels of a calculation on a calculation
 *   STUDIO_MEASURE_CACHE_SECONDS             300   how long a cached answer is served
 *   STUDIO_MEASURE_CACHE_MAX_BYTES_PER_APP   256 MiB of cached answers per app
 *   STUDIO_MEASURE_CALENDAR_MAX_YEARS        200   years the app's calendar spans
 *   STUDIO_MEASURE_MAX_WHERE                  10   conditions in a measure's own `where`
 *   STUDIO_MEASURE_MAX_PER_FIELDS              4   fields or paths of `agg.per` (last/first per …)
 *   STUDIO_MEASURE_MAX_PARAMS                 16   parameters of a calculation
 *   STUDIO_MEASURE_MAX_IN_VALUES             200   values of one `in` / `notIn` condition
 *   STUDIO_MEASURE_MAX_BY                      8   splits of one query
 *   STUDIO_MEASURE_MAX_FILTERS                20   filters of one query
 *   STUDIO_MEASURE_MAX_SORT                    3   sort columns of one query
 *   STUDIO_MEASURE_MAX_ROLLING              1000   periods of a rolling variant
 *   STUDIO_MEASURE_MAX_TOP_N                1000   rows a top N keeps
 *   STUDIO_MEASURE_MAX_IGNORE                 20   paths a share ignores
 *   STUDIO_MEASURE_BUILDER_MAX_LISTED         40   measures the AI builder's data block names (the rest are counted)
 *   STUDIO_MEASURE_BUILDER_MAX_HINTED         20   measure keys a refused key's hint names
 *   STUDIO_MEASURE_BUILDER_READ_MAX_CHARS    200   characters of the line that says what a saved measure dataset reads
 *   STUDIO_REPORT_MAX_CONTEXT                 40   filters of a screen's report context one query follows
 *   STUDIO_REPORT_MAX_FILTER_VALUES         1000   values a dimension filter lists
 *   STUDIO_REPORT_DRILL_MAX_ROWS            1000   rows "Rows behind this number" lists
 *   STUDIO_REPORT_MATRIX_MAX_CELLS         20000   cells (rows x columns) of one matrix
 *   STUDIO_REPORT_EXPORT_MAX_ROWS         100000   rows of one export
 *   STUDIO_REPORT_EXPORT_MAX_BYTES      52428800   bytes of one export file (50 MiB)
 *   STUDIO_REPORT_DELIVERY_MAX_RECIPIENTS     50   recipients of one delivery
 *   STUDIO_REPORT_DELIVERY_MIN_INTERVAL_MINUTES 60 the shortest time between two deliveries of the same report to the same people
 *
 * The bounds of the expression parser (core/dataEngine/exprTree.mts: a measure's row expression
 * and its calculation) protect against a runaway parse, not only against size: 0 there means "up
 * to the hard ceiling", never off, and a value above the ceiling is read as the ceiling.
 *
 *   STUDIO_MEASURE_EXPR_MAX_LENGTH          2000   characters (ceiling 100000)
 *   STUDIO_MEASURE_EXPR_MAX_DEPTH             32   levels of nesting (ceiling 256: the parser recurses per level)
 *   STUDIO_MEASURE_EXPR_MAX_NODES            400   parts (ceiling 20000)
 *
 * The statement time-out of a measure query is STUDIO_MEASURE_STATEMENT_TIMEOUT_MS, read by the
 * app engine (stores/lib/appEngineLimits.mts).
 */

import { envCap } from '../../../utils/envNumber.mts';

type Env = Record<string, string | undefined>;

export const MEASURE_LIMITS = Object.freeze({
    perApp: Object.freeze({ env: 'STUDIO_MEASURE_MAX_PER_APP', fallback: 1000 }),
    perQuery: Object.freeze({ env: 'STUDIO_MEASURE_MAX_PER_QUERY', fallback: 16 }),
    pathHops: Object.freeze({ env: 'STUDIO_MEASURE_MAX_PATH_HOPS', fallback: 4 }),
    calcDepth: Object.freeze({ env: 'STUDIO_MEASURE_MAX_CALC_DEPTH', fallback: 10 }),
    cacheSeconds: Object.freeze({ env: 'STUDIO_MEASURE_CACHE_SECONDS', fallback: 300 }),
    cacheBytesPerApp: Object.freeze({ env: 'STUDIO_MEASURE_CACHE_MAX_BYTES_PER_APP', fallback: 256 * 1024 * 1024 }),
    calendarYears: Object.freeze({ env: 'STUDIO_MEASURE_CALENDAR_MAX_YEARS', fallback: 200 }),
    whereClauses: Object.freeze({ env: 'STUDIO_MEASURE_MAX_WHERE', fallback: 10 }),
    perFields: Object.freeze({ env: 'STUDIO_MEASURE_MAX_PER_FIELDS', fallback: 4 }),
    params: Object.freeze({ env: 'STUDIO_MEASURE_MAX_PARAMS', fallback: 16 }),
    inValues: Object.freeze({ env: 'STUDIO_MEASURE_MAX_IN_VALUES', fallback: 200 }),
    byEntries: Object.freeze({ env: 'STUDIO_MEASURE_MAX_BY', fallback: 8 }),
    filters: Object.freeze({ env: 'STUDIO_MEASURE_MAX_FILTERS', fallback: 20 }),
    sortColumns: Object.freeze({ env: 'STUDIO_MEASURE_MAX_SORT', fallback: 3 }),
    rollingPeriods: Object.freeze({ env: 'STUDIO_MEASURE_MAX_ROLLING', fallback: 1000 }),
    topN: Object.freeze({ env: 'STUDIO_MEASURE_MAX_TOP_N', fallback: 1000 }),
    ignorePaths: Object.freeze({ env: 'STUDIO_MEASURE_MAX_IGNORE', fallback: 20 }),
    builderListed: Object.freeze({ env: 'STUDIO_MEASURE_BUILDER_MAX_LISTED', fallback: 40 }),
    builderHinted: Object.freeze({ env: 'STUDIO_MEASURE_BUILDER_MAX_HINTED', fallback: 20 }),
    builderReadChars: Object.freeze({ env: 'STUDIO_MEASURE_BUILDER_READ_MAX_CHARS', fallback: 200 }),
    contextEntries: Object.freeze({ env: 'STUDIO_REPORT_MAX_CONTEXT', fallback: 40 }),
    filterValues: Object.freeze({ env: 'STUDIO_REPORT_MAX_FILTER_VALUES', fallback: 1000 }),
    drillRows: Object.freeze({ env: 'STUDIO_REPORT_DRILL_MAX_ROWS', fallback: 1000 }),
    matrixCells: Object.freeze({ env: 'STUDIO_REPORT_MATRIX_MAX_CELLS', fallback: 20_000 }),
    exportRows: Object.freeze({ env: 'STUDIO_REPORT_EXPORT_MAX_ROWS', fallback: 100_000 }),
    exportBytes: Object.freeze({ env: 'STUDIO_REPORT_EXPORT_MAX_BYTES', fallback: 50 * 1024 * 1024 }),
    deliveryRecipients: Object.freeze({ env: 'STUDIO_REPORT_DELIVERY_MAX_RECIPIENTS', fallback: 50 }),
    deliveryMinIntervalMinutes: Object.freeze({ env: 'STUDIO_REPORT_DELIVERY_MIN_INTERVAL_MINUTES', fallback: 60 }),
    exprLength: Object.freeze({ env: 'STUDIO_MEASURE_EXPR_MAX_LENGTH', fallback: 2000, ceiling: 100_000 }),
    exprDepth: Object.freeze({ env: 'STUDIO_MEASURE_EXPR_MAX_DEPTH', fallback: 32, ceiling: 256 }),
    exprNodes: Object.freeze({ env: 'STUDIO_MEASURE_EXPR_MAX_NODES', fallback: 400, ceiling: 20_000 }),
});

export type MeasureLimitName = keyof typeof MEASURE_LIMITS;

/**
 * The limit, Infinity when the setting is 0 (unlimited). A limit with a ceiling (a bound against a
 * runaway parse) never goes past it: 0 and any larger value read as the ceiling.
 */
export function measureLimit(name: MeasureLimitName, env: Env = process.env): number {
    const limit: { env: string; fallback: number; ceiling?: number } = MEASURE_LIMITS[name];
    const n = envCap(limit.env, limit.fallback, env);
    const ceiling = limit.ceiling ?? Infinity;
    return n === 0 ? ceiling : Math.min(n, ceiling);
}

/**
 * "from 1 to 200 (STUDIO_MEASURE_MAX_IN_VALUES on this installation)", or "1 or more" when the
 * setting is 0: the words of a refusal that also refuses nothing at all (an empty list, n = 0).
 */
export function rangeWords(name: MeasureLimitName, env: Env = process.env): string {
    const max = measureLimit(name, env);
    return max === Infinity ? '1 or more' : `from 1 to ${max} (${MEASURE_LIMITS[name].env} on this installation)`;
}

/** "at most 1000 (STUDIO_MEASURE_MAX_PER_APP on this installation)": the words of a refusal. */
export function limitWords(name: MeasureLimitName, env: Env = process.env): string {
    return `at most ${measureLimit(name, env)} (${MEASURE_LIMITS[name].env} on this installation)`;
}
