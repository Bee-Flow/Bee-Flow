/**
 * The raw table a source loads goes with its source, never on its own: the data model would keep a
 * source that loads into nothing. app_remove_table refuses it here, so every path that runs the
 * tool (the AI builder, the Studio MCP) answers the same sentence, before anything is saved. Pure.
 *
 *   REMOVE_IN_SOURCES                 where a person removes a source, with its raw table
 *   sourceTableRefusal(model, id, o)  the refusal for removing the raw table `id`; null for any other table
 */

import { loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const quoted = (t: unknown): string => `"${String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)}"`;

/** Where a person removes a source, with its raw table: the Sources tab, which asks the reason when the live app needs one. */
export const REMOVE_IN_SOURCES = 'The user removes it in Data → Sources: they open the source and choose "Remove source", which removes its raw table with it and asks a reason when the published app needs one.';

/**
 * The refusal of removing `tableId` when a source loads it, naming the table and the source as a
 * person knows them. `offerRemoveSource`: the caller may remove the source with app_remove_source
 * (the owner; the person confirms it on a card).
 */
export function sourceTableRefusal(model: unknown, tableId: unknown, opts: { offerRemoveSource?: boolean } = {}): { error: string } | null {
    if (typeof tableId !== 'string' || !tableId) return null;
    const source = loadSources(model).find((c) => isObj(c.load) && c.load.target === tableId);
    if (!source) return null;
    const tables = isObj(model) && Array.isArray(model.tables) ? model.tables.filter(isObj) : [];
    const table = tables.find((t) => t.id === tableId);
    const tableName = table ? (table.name || table.key || tableId) : tableId;
    const viaTool = opts.offerRemoveSource ? ` Or remove the source with app_remove_source { sourceId: "${String(source.id ?? '')}" }; the user confirms that on a card.` : '';
    return { error: `Not removed: the table ${quoted(tableName)} is the raw table of the source ${quoted(source.name || source.id)}, so it goes with its source. ${REMOVE_IN_SOURCES}${viaTool} Tell them, and do not retry app_remove_table.` };
}
