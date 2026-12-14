/**
 * The words of the Speed panel: a question shape, a decision and a time as a person reads them. A shape names
 * columns and the kind of each condition, never a value. A summary table is named by its period and splits
 * ("a summary by month and Region"); its costs are estimates and say so.
 */
import type { QuestionShapeView, SpeedColumn, SpeedDecision } from '@/api/studioWarehouseSpeed';
import type useTranslation from '@/hooks/useTranslation';

export type T = ReturnType<typeof useTranslation>['t'];

/** A column in words: the field's name, or the name of a column every table has. */
export function columnText(c: SpeedColumn, t: T): string {
    if (c.name) return c.name;
    return t(`studio_speed.col.${c.key}`, c.key);
}

/** Columns as a person reads them: "Customer, then Order date". */
export function columnsText(cols: SpeedColumn[], t: T): string {
    const names = cols.map((c) => columnText(c, t));
    return names.slice(1).reduce((all, next) => t('studio_speed.then', '{first}, then {next}', { first: all, next }), names[0] ?? '');
}

const list = (cols: SpeedColumn[], t: T): string => cols.map((c) => columnText(c, t)).join(', ');

/** A duration in the reader's number format: "0.04 s", "2,1 s", "15 s". */
export function secondsText(ms: number | null, t: T, locale?: string): string {
    if (ms === null) return '';
    const s = ms / 1000;
    const digits = s < 0.1 ? 2 : s < 10 ? 1 : 0;
    const n = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(s);
    return t('studio_speed.seconds', '{n} s', { n });
}

function conditionText(f: QuestionShapeView['filters'][number], t: T): string {
    const col = columnText(f.col, t);
    switch (f.op) {
        case 'eq': return col;
        case 'range': return t('studio_speed.op.range', '{col} (a range)', { col });
        case 'null': return t('studio_speed.op.null', '{col} (empty)', { col });
        case 'notnull': return t('studio_speed.op.notnull', '{col} (filled)', { col });
        default: return t('studio_speed.op.other', '{col} (other condition)', { col });
    }
}

/** A question in plain words: "A measure filtered on Customer, Order date (a range), split by Product". */
export function questionText(q: QuestionShapeView | null, t: T): string {
    if (!q) return t('studio_speed.q.gone', 'A question no longer asked');
    const kind = q.kind === 'list' ? t('studio_speed.q.list', 'A list') : q.kind === 'aggregate' ? t('studio_speed.q.aggregate', 'A total') : t('studio_speed.q.measure', 'A measure');
    const parts = [
        q.filters.length ? t('studio_speed.q.filtered', 'filtered on {cols}', { cols: q.filters.map((f) => conditionText(f, t)).join(', ') }) : '',
        q.join.length ? t('studio_speed.q.through', 'through {cols}', { cols: list(q.join, t) }) : '',
        q.group.length ? t('studio_speed.q.split', 'split by {cols}', { cols: list(q.group, t) }) : '',
        q.sort.length ? t('studio_speed.q.sorted', 'sorted by {cols}', { cols: list(q.sort, t) }) : '',
    ].filter(Boolean);
    return parts.length ? `${kind} ${parts.join(', ')}` : t('studio_speed.q.whole', '{kind} over the whole table', { kind });
}

/** The index of a decision: "Customer, then Order date", "… (only the rows where Returned is filled)". */
export function indexText(d: SpeedDecision, t: T): string {
    if (!d.index) return '';
    const cols = columnsText(d.index.columns, t);
    if (!d.index.where) return cols;
    const col = columnText(d.index.where.col, t);
    return d.index.where.op === 'null'
        ? t('studio_speed.where_null', '{cols}, only the rows where {col} is empty', { cols, col })
        : t('studio_speed.where_notnull', '{cols}, only the rows where {col} is filled', { cols, col });
}

/** One text for a count of 1 (its key ends in `_one`), another for the rest. */
export function countText(t: T, key: string, en: { one: string; other: string }, n: number, vars: Record<string, unknown> = {}): string {
    return n === 1 ? t(`${key}_one`, en.one, vars) : t(key, en.other, { ...vars, n: n.toLocaleString() });
}

const num = (v: unknown): string => (typeof v === 'number' ? v.toLocaleString() : String(v ?? ''));

/** A period in words: "day", "month". */
function levelText(level: string, t: T): string {
    return t(`studio_speed.level.${level}`, level);
}

/** A summary by its period and splits: "a summary by month and Region", "a summary of the whole table". */
export function summaryByText(level: string | null, names: string[], t: T): string {
    const parts = [...(level ? [levelText(level, t)] : []), ...names];
    if (!parts.length) return t('studio_speed.sum.whole', 'a summary of the whole table');
    const joined = parts.length === 1 ? parts[0] : t('studio_speed.and', '{first} and {last}', { first: parts.slice(0, -1).join(', '), last: parts[parts.length - 1] });
    return t('studio_speed.sum.by', 'a summary by {parts}', { parts: joined });
}

/** The summary a decision proposes or made, in words; empty for an index decision. */
function decisionSummaryText(d: SpeedDecision, t: T): string {
    if (!d.summary) return '';
    return summaryByText(d.summary.date?.level ?? null, d.summary.by.map((c) => columnText(c, t)), t);
}

/** What a summary proposal costs and gains, every number an estimate: rows, refresh, answer time. */
export function summaryCostText(d: SpeedDecision, t: T, locale?: string): string {
    const x = d.detail ?? {};
    const parts: string[] = [];
    if (typeof x.estRows === 'number') parts.push(t('studio_speed.sum.rows', 'About {rows} rows (estimate).', { rows: num(x.estRows) }));
    if (typeof x.refreshSeconds === 'number') parts.push(t('studio_speed.sum.refresh', 'Adds about {s} to each refresh (estimate).', { s: secondsText(x.refreshSeconds * 1000, t, locale) }));
    if (typeof x.p50Ms === 'number' && typeof x.estMs === 'number') {
        parts.push(t('studio_speed.sum.faster', 'Questions like this from {before} to about {after} (estimate).', { before: secondsText(x.p50Ms, t, locale), after: secondsText(x.estMs, t, locale) }));
    }
    return parts.join(' ');
}

type Words = (ix: string, detail: Record<string, unknown>, t: T) => string;

/** The sentence per decision and reason (the server's speedLearn.mts names them). */
const DECISION_WORDS: Readonly<Record<string, Words>> = {
    'learned:slow_frequent': (ix, _d, t) => t('studio_speed.d.learned', 'Index made: {ix}.', { ix }),
    'proposed:over_limit': (ix, d, t) => countText(t, 'studio_speed.d.over_limit', { one: 'Proposed: {ix}. This table has its 1 automatic index already.', other: 'Proposed: {ix}. This table has its {n} automatic indexes already.' }, Number(d.limit), { ix }),
    'proposed:large_table': (ix, _d, t) => t('studio_speed.d.large_table', 'Proposed: {ix}. The table is large, so the index adds to every refresh.', { ix }),
    'proposed:assistant': (ix, _d, t) => t('studio_speed.d.assistant', 'Proposed by the assistant: {ix}.', { ix }),
    'proposed:summary': (ix, _d, t) => t('studio_speed.d.summary', 'Proposed: {ix}. Measures on this table read it in place of the table whenever it gives the same answer.', { ix }),
    'left:summary_exists': (_ix, d, t) => t('studio_speed.d.summary_exists', 'Left alone: the summary {name} answers it already.', { name: String(d.summary ?? '') }),
    'left:summary_pending': (_ix, _d, t) => t('studio_speed.d.summary_pending', 'Left alone: the same summary is proposed for another question.'),
    'left:summary_wide': (_ix, d, t) => t('studio_speed.d.summary_wide', 'Left alone: a summary would split by {n} columns, too many to stay small.', { n: num(d.columns) }),
    'left:summary_link': (_ix, _d, t) => t('studio_speed.d.summary_link', 'Left alone: it splits by a link, and a summary keeps plain values only.'),
    'left:summary_no_shrink': (_ix, d, t) => t('studio_speed.d.summary_no_shrink', 'Left alone: a summary would keep about {est} of the {rows} rows (estimate), too many to help.', { est: num(d.estRows), rows: num(d.rows) }),
    'left:summary_no_measures': (_ix, _d, t) => t('studio_speed.d.summary_no_measures', 'Left alone: no measure of this table adds up from a summary.'),
    'left:rare': (_ix, d, t) => t('studio_speed.d.rare', 'Left alone: asked {asked} times, {slow} of them slow.', { asked: num(d.asked), slow: num(d.slow) }),
    'left:small_table': (_ix, d, t) => t('studio_speed.d.small_table', 'Left alone: {rows} rows, reading the whole table is faster.', { rows: num(d.rows) }),
    'left:reads_most': (_ix, _d, t) => t('studio_speed.d.reads_most', 'Left alone: the question reads most of the table, an index would not help.'),
    'left:no_statistics': (_ix, _d, t) => t('studio_speed.d.no_statistics', 'Waiting for the statistics the next refresh gathers.'),
    'left:few_values': (ix, d, t) => t('studio_speed.d.few_values', 'Left alone: {col} has only {n} different values.', { col: ix || String(d.column ?? ''), n: num(d.distinct) }),
    'left:covered': (_ix, _d, t) => t('studio_speed.d.covered', 'An index of this table serves it already.'),
    'left:no_gain': (_ix, _d, t) => t('studio_speed.d.no_gain', 'An index did not make it twice as fast, so it goes at the next refresh.'),
    removed: (ix, _d, t) => t('studio_speed.d.removed', 'Removed by a person: {ix}. It is not made again for this question.', { ix }),
    dismissed: (ix, _d, t) => t('studio_speed.d.dismissed', 'Dismissed by a person: {ix}.', { ix }),
    pinned: (ix, _d, t) => t('studio_speed.d.pinned', 'Kept in the data model by a person: {ix}.', { ix }),
};

/** Why something was left alone, proposed or made, in one sentence. */
export function decisionText(d: SpeedDecision, t: T): string {
    const ix = indexText(d, t) || decisionSummaryText(d, t);
    const words = DECISION_WORDS[`${d.decision}:${d.reason}`] ?? DECISION_WORDS[d.decision];
    return words ? words(ix, d.detail ?? {}, t) : ix;
}

/** Why a learned index exists: the question, how often, the times before and after. */
export function learnedText(d: SpeedDecision | undefined, t: T, locale?: string): string {
    if (!d) return t('studio_speed.reason.learned', 'Learned from the questions asked of this table.');
    const q = questionText(d.question, t);
    const asked = num(d.asked ?? 0);
    if (d.p50After !== null && d.p50Before !== null) {
        return t('studio_speed.reason.learned_after', 'Made for “{q}”, asked {asked} times; it took {before}, now {after}.', { q, asked, before: secondsText(d.p50Before, t, locale), after: secondsText(d.p50After, t, locale) });
    }
    return t('studio_speed.reason.learned_before', 'Made for “{q}”, asked {asked} times, typically {before}.', { q, asked, before: secondsText(d.p50Before, t, locale) });
}
