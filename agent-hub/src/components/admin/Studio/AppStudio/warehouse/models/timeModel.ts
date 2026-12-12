/**
 * What the screens of history, pictures in time and tables in between decide, without React (the
 * server checks the same in dataModel/modelTimeValidate.mts and says why in words):
 *
 *   historyChoice  whether a column of a model table can keep history (only a table of things, made
 *                  by an entity step, and never a column that identifies the thing), and the columns
 *                  and change date a switch saves
 *   pictureOf      the period of a table that is itself a picture in time, or null
 *   bridgeChoice   whether a table can be a table in between: exactly two links, to two other tables
 */
import type { ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import type { PictureEvery } from '@/api/studioWarehouseTime';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The key columns of the table's entity step, or null when it has none (no table of things). */
function entityKeyOf(table: ModelTableView): string[] | null {
    const step = table.steps.find((s) => s.kind === 'entity');
    if (!step || !isObject(step.body)) return null;
    return Array.isArray(step.body.key) ? step.body.key.map(String) : [];
}

export type HistoryChoice =
    | { can: false; why: 'not_things' | 'key' | 'not_field' }
    | { can: true; on: boolean; changedOn: string | null; dates: string[] };

/** Whether `column` of `table` can keep history, whether it does, and the date columns a change date may name. */
export function historyChoice(table: ModelTableView, column: string): HistoryChoice {
    const key = entityKeyOf(table);
    if (!key) return { can: false, why: 'not_things' };
    if (key.includes(column)) return { can: false, why: 'key' };
    if (!table.fields.some((f) => f.key === column)) return { can: false, why: 'not_field' };
    const dates = table.fields.filter((f) => (f.type === 'date' || f.type === 'datetime') && !key.includes(f.key)).map((f) => f.key);
    return { can: true, on: !!table.history?.columns.includes(column), changedOn: table.history?.changedOn ?? null, dates };
}

/** The history a switch of `column` saves: the other tracked columns stay, the change date too while any column is left. */
export function historyAfter(table: ModelTableView, column: string, on: boolean, changedOn: string | null): { columns: string[]; changedOn: string | null } {
    const now = table.history?.columns ?? [];
    const columns = on ? [...now.filter((c) => c !== column), column] : now.filter((c) => c !== column);
    return { columns, changedOn: columns.length ? changedOn : null };
}

/** The period of a table that is a picture in time (its last step), or null. */
export function pictureOf(table: ModelTableView): PictureEvery | null {
    const last = table.steps[table.steps.length - 1];
    if (!last || last.kind !== 'picture' || !isObject(last.body)) return null;
    const every = String(last.body.every);
    return every === 'day' || every === 'week' || every === 'month' ? every : null;
}

export type BridgeChoice = { can: false } | { can: true; on: boolean; names: [string, string] };

/** Whether `table` can be a table in between, and the names of the two tables its links point at. */
export function bridgeChoice(view: ModelTablesView, table: ModelTableView): BridgeChoice {
    const links = table.fields.map((f) => f.link?.table).filter((x): x is string => !!x);
    if (links.length !== 2 || links[0] === links[1] || links.includes(table.id)) return { can: false };
    const name = (id: string) => view.tables.find((x) => x.id === id)?.name ?? id;
    return { can: true, on: table.bridge === true, names: [name(links[0]), name(links[1])] };
}
