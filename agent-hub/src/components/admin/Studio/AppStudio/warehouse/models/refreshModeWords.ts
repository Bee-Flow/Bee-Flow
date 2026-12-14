/**
 * How a refresh ran, as the Refreshes tab says it: in parts over the rows that changed, whole with the
 * reason, or one period rebuilt (server: appStudio/warehouse/refreshParts.mts). A mode or reason this
 * screen does not know yet is shown in the server's own English.
 */
import type { RefreshMode } from '@/api/studioWarehouse';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;

/** The English of every reason a refresh ran whole, by its code. */
const WHOLE_REASONS: Readonly<Record<string, string>> = {
    recipe_invalid: 'the steps cannot run in parts',
    not_raw: 'the steps start from a table that keeps no record of what changed',
    union: 'a step adds the rows of another table',
    join_both: 'a step adds the rows of the table it brings columns from',
    join_not_raw: 'a step brings columns from a table that keeps no record of what changed',
    two_keys: 'two steps each make one row per key',
    unpivot_and_key: 'the steps turn columns into rows and make one row per key',
    unknown_step: 'a step needs every row at once',
    parts_off: 'refreshing in parts is off on this installation',
    first: 'the first refresh of this table',
    recipe_changed: 'its steps or fields changed since the last refresh',
    replaced: 'the table or a table it reads was rebuilt since the last refresh',
    held: 'new rows wait for your decision',
    erased: 'rows were erased since the last refresh',
    small: 'the table has {n} rows, fewer than refreshing in parts needs',
    load_running: 'a load of a table it reads was still running',
    joined_changed: '{table}, which it brings columns from, changed',
    many_changed: '{n} rows changed, too many to refresh in parts',
    parts_check: 'a check failed on the changed rows, so the new rows wait as a whole',
    approved: 'held rows were let through',
    storage: 'the table changes between being stored per month and stored whole, which only a whole refresh does',
};

/** "Stored per month, 36 parts." after the line of a refresh whose table is stored per month. */
function storageText(mode: RefreshMode, t: T, locale?: string): string {
    return mode.parts === undefined ? '' : ` ${t('studio_refresh.storage', 'Stored per month, {n} parts.', { n: mode.parts.toLocaleString(locale) })}`;
}

/** The line of a refresh: "In parts: 1,204 changed rows." / "Whole: the first refresh of this table." */
export function refreshModeText(mode: RefreshMode | null | undefined, t: T, locale?: string): string {
    if (!mode) return '';
    return `${modeText(mode, t, locale)}${storageText(mode, t, locale)}`;
}

function modeText(mode: RefreshMode, t: T, locale?: string): string {
    const n = (mode.n ?? 0).toLocaleString(locale);
    if (mode.mode === 'parts') return t('studio_refresh.mode.parts', 'In parts: {n} changed rows.', { n });
    if (mode.mode === 'period') return t('studio_refresh.mode.period', 'Rebuilt {from} to {to}: {n} rows.', { from: mode.from ?? '', to: mode.to ?? '', n });
    const english = mode.mode === 'whole' ? WHOLE_REASONS[mode.reason] : undefined;
    if (english === undefined) return mode.text;
    const reason = t(`studio_refresh.reason.${mode.reason}`, english, { n, table: mode.table ?? '' });
    return t('studio_refresh.mode.whole', 'Whole: {reason}.', { reason });
}
