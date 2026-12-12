/**
 * The Activity list in words, without React: a run as one sentence with its counts, a problem's lead
 * sentence (studio_activity.problem.<headline>, server: appStudio/warehouse/activityWords.mts), and what
 * waiting rows have in common (studio_activity.pattern.<kind>). Every text goes through the dictionary.
 */
import type { ActivityItem, ActivityPattern, WaitingItem } from '@/api/studioWarehouseActivity';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;

const HEADLINE_EN: Record<string, string> = {
    sign_in: 'The sign-in to {name} no longer works.', no_answer: '{name} did not answer.', source_error: '{name} could not be read.',
    settings: 'The settings of {name} were not accepted.', column_gone: 'The column that identifies a row is no longer in {name}.',
    file_changed: 'The file of {name} no longer has the sheet or the column names the load expects.', file: 'The file of {name} cannot be found or read.',
    formula: 'A step of {name} no longer works, for example a formula or a column it uses.', key_not_unique: 'A key of {name} is no longer unique.',
    join_twice: 'A step of {name} links to rows that occur more than once, so rows would count twice.', held: 'New rows of {name} are waiting for you.',
    held_back: 'A check held back the new rows of {name}.', warned: 'A check of {name} failed; the new rows were used anyway.',
    quota: 'The loaded data of this app is full.', many_gone: '{name} suddenly lacks many rows, so no row was marked as deleted.',
    waits_for_you: '{name} waits for you before it loads.', turned_off: 'Loading is turned off for this app.', too_long: '{name} took too long and was stopped.',
    try_again: '{name} could not be refreshed this time.', gone: '{name} is no longer in the app.', cancelled: '{name} was cancelled.', failed: '{name} did not succeed.',
};

/** The lead sentence of a problem, about `name` (the source of a load, else the table). */
function headlineText(headline: string | null, name: string, t: T): string {
    const h = headline && Object.hasOwn(HEADLINE_EN, headline) ? headline : 'failed';
    return t(`studio_activity.problem.${h}`, HEADLINE_EN[h], { name });
}

/** What the run is about: a load by its source, a refresh by its table. */
const subjectOf = (item: Pick<ActivityItem, 'kind' | 'source' | 'table'>): string => (item.kind === 'load' && item.source ? item.source : item.table);

/** A run as one sentence: what happened to which table. */
export function itemSentence(item: ActivityItem, t: T): string {
    const name = subjectOf(item);
    switch (item.outcome) {
        case 'done': return item.kind === 'load'
            ? t('studio_activity.item.load_done', '{source} loaded into {table}.', { source: item.source ?? item.table, table: item.table })
            : t('studio_activity.item.refresh_done', '{table} was refreshed.', { table: item.table });
        case 'held': return item.waiting
            ? t('studio_activity.item.held_waiting', 'New rows of {table} are held and wait for you.', { table: item.table })
            : t('studio_activity.item.held', 'New rows of {table} were held.', { table: item.table });
        case 'running': return t('studio_activity.item.running', '{name} is running.', { name });
        case 'queued': return t('studio_activity.item.queued', '{name} waits for its turn.', { name });
        default: return headlineText(item.headline, name, t);
    }
}

/** Why the run started, when that is worth a word. */
export function triggerText(item: ActivityItem, t: T): string {
    if (item.trigger === 'approved') return t('studio_activity.item.approved', 'Let through by you.');
    if (item.trigger === 'published') return t('studio_activity.item.published', 'After publishing changes.');
    return '';
}

/** The counts of a run: rows read, then new, changed, gone and set aside (each only when there are any). */
export function countsText(item: ActivityItem, t: T): string {
    const parts = [t('studio_activity.item.rows', '{n} rows', { n: item.rows })];
    // A refresh counts what it changed only when the owner let held rows through; its other runs rebuild the whole table.
    if (item.kind === 'load' || item.trigger === 'approved') {
        if (item.inserted) parts.push(t('studio_activity.item.inserted', '{n} new', { n: item.inserted }));
        if (item.updated) parts.push(t('studio_activity.item.updated', '{n} changed', { n: item.updated }));
        if (item.deleted) parts.push(t('studio_activity.item.deleted', '{n} gone', { n: item.deleted }));
    }
    if (item.rejected) parts.push(t('studio_activity.item.rejected', '{n} in quarantine', { n: item.rejected }));
    return parts.join(' · ');
}

const known = (n: number | null | undefined): n is number => n !== null && n !== undefined;

/** A row count outside its check's range. */
function rowCountText(p: ActivityPattern, v: Record<string, string | number>, t: T): string {
    if (known(p.min) && known(p.max)) return t('studio_activity.pattern.row_count_between', 'The new table would have {n} rows; the check wants between {min} and {max}.', v);
    if (known(p.min)) return t('studio_activity.pattern.row_count_min', 'The new table would have {n} rows; the check wants at least {min}.', v);
    return t('studio_activity.pattern.row_count_max', 'The new table would have {n} rows; the check wants at most {max}.', v);
}

/** Why a value went to quarantine, in the reader's language. */
const whyText = (p: ActivityPattern, t: T): string => (p.code ? t(`studio_warehouse.reject.${p.code}`, p.reason ?? p.code) : (p.reason ?? ''));

const PATTERN_EN: Record<string, string> = {
    not_null: '{n} rows have an empty {field}.',
    unique: '{field} is no longer unique: {n} rows share their value with another row.',
    allowed_values: '{n} rows have a value in {field} that is not one of the allowed values.',
    expression: '{n} rows do not meet the check “{name}”.',
    relationship: '{n} rows have a value in {field} that is not in {table}.',
    quarantine: '{n} rows have a value in {field} that is {why}.',
};

/** What waiting rows have in common, as a sentence. */
export function patternText(p: ActivityPattern, t: T): string {
    const v = { n: p.n, field: p.field ?? '', name: p.name ?? '', table: p.table ?? '', min: p.min ?? '', max: p.max ?? '', why: p.kind === 'quarantine' ? whyText(p, t) : '' };
    if (p.kind === 'row_count') return rowCountText(p, v, t);
    return t(`studio_activity.pattern.${p.kind}`, PATTERN_EN[p.kind] ?? PATTERN_EN.not_null, v);
}

/** The title of something that waits. */
export function waitTitle(w: WaitingItem, t: T): string {
    if (w.kind === 'held') return t('studio_activity.held.title', '{table}: new rows are waiting for you', { table: w.table });
    if (w.kind === 'quarantine') return t('studio_activity.quarantine.title', '{table}: {n} rows in quarantine', { table: w.table, n: w.total });
    return headlineText(w.headline, w.runKind === 'load' && w.source ? w.source : w.table, t);
}

/** A time as a short date and time in `locale` ("12 Dec, 10:40"); empty without one. */
export function whenText(iso: string | null, locale: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try { return new Intl.DateTimeFormat(locale || undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d); } catch { return d.toISOString(); }
}
