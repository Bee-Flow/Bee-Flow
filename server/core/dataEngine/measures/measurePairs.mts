/**
 * Measures across a table in between and as it was then: the pieces measurePaths.mts (PathJoins)
 * joins with, kept apart so the path walk stays one file.
 *
 * A TABLE IN BETWEEN (`bridge: true`, modelTimeValidate.mts: a model table with two links, one row
 * per pair, a customer in a segment) may be crossed backwards: from the table one of its links points
 * at, a path names the table in between by its key and goes on from there
 * (`customer.customer_segment.segment.name`). That hop is one to many: its derived table holds each
 * pair once (DISTINCT), so a row of the fact table comes back once per segment of its customer, and
 * `crossesBridge` tells the compiler to count each fact row once per group (measureCompiler.mts):
 * revenue per segment counts a line in each segment of its customer, so the segments add up to more
 * than the total, and the total itself never counts a line twice.
 *
 * AS IT WAS THEN (`useHistory`): when a query reads a changing value "as it was then", the last hop
 * of a path whose column keeps history (`table.history`, appStudio/warehouse/modelHistory.mts) reads
 * the history table instead, the row that was valid on the fact row's date:
 *   ON __rid = <fk> AND (__vf IS NULL OR __vf <= <date>) AND (__vt IS NULL OR <date> < __vt)
 * Its periods never overlap, so this join does not multiply rows either.
 *
 * LAYER: core/, pure.
 */

import { historyTableName } from '../dataModel/warehouseWords.mts';
import type { AccessFilter, Field, Model, Table } from './measurePaths.mts';

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tablesOf = (model: Model | null | undefined): Table[] => (model && Array.isArray(model.tables) ? (model.tables as Table[]).filter((t) => t && typeof t === 'object') : []);

/** The field of the target a link of a model table matches on, or null for a relation on the id. */
export function linkKeyOf(field: Field): string | null {
    const on = field.relation?.on;
    return typeof on === 'string' && on ? on : null;
}

/** The column of `table` a link to it matches on: its `on`, or the id. */
export const matchedKey = (link: Field): string => linkKeyOf(link) ?? 'id';

/** The table in between that `part` names from `current`, with its link to `current`, or null. */
export function bridgeHop(model: Model | null | undefined, current: Table, part: string): { bridge: Table; field: Field } | null {
    const bridge = tablesOf(model).find((t) => t.bridge === true && t.layer === 'model' && (t.key === part || t.id === part));
    if (!bridge) return null;
    const field = (Array.isArray(bridge.fields) ? bridge.fields : []).find((f) => f && f.type === 'relation' && f.relation && f.relation.many !== true
        && (f.relation.table === current.id || f.relation.table === current.key));
    return field ? { bridge, field } : null;
}

/** The columns of a table that keep history (appStudio/warehouse/modelHistory.mts), empty for none. */
export function historyColumns(table: Table): string[] {
    const h = table.history as { columns?: unknown } | null | undefined;
    return h && typeof h === 'object' && Array.isArray(h.columns) ? h.columns.filter((c): c is string => typeof c === 'string') : [];
}

type JoinSql = { valueSql: string; fkSql: string };

/** The pairs of a table in between (`tableKey`), each once, keyed on its link back (the header). */
export function pairsJoinSql(tableKey: string, filter: AccessFilter, alias: string, sql: JoinSql & { pairsOn: string }): { sql: string; params: unknown[] } {
    return {
        sql: `LEFT JOIN (SELECT DISTINCT CAST(${sql.pairsOn} AS TEXT) AS ${qi('__rid')}, ${sql.valueSql} AS ${qi('__rv')} FROM ${qi(tableKey)} WHERE (${filter.where})) AS ${alias} ON ${alias}.${qi('__rid')} = ${sql.fkSql}`,
        params: [...filter.params],
    };
}

/** The row of the history table of table `of.id` (keyed on `of.keySql`) that was valid on the fact row's date `asOf` (the header). */
export function historyJoinSql(of: { id: string; keySql: string }, asOf: string, filter: AccessFilter, alias: string, sql: JoinSql): { sql: string; params: unknown[] } {
    const date = `CAST(${asOf} AS timestamptz)`;
    const at = (c: string): string => `${alias}.${qi(c)}`;
    return {
        sql: `LEFT JOIN (SELECT ${of.keySql} AS ${qi('__rid')}, ${sql.valueSql} AS ${qi('__rv')}, "_bf_valid_from" AS ${qi('__vf')}, "_bf_valid_to" AS ${qi('__vt')} FROM ${qi(historyTableName(of.id))} WHERE (${filter.where})) AS ${alias}`
            + ` ON ${at('__rid')} = ${sql.fkSql} AND (${at('__vf')} IS NULL OR ${at('__vf')} <= ${date}) AND (${at('__vt')} IS NULL OR ${date} < ${at('__vt')})`,
        params: [...filter.params],
    };
}
