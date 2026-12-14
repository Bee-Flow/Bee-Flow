/**
 * App Studio data model — the history table of a model table (`_bf_hist_<tableId>`, written by
 * appStudio/warehouse/modelHistory.mts) goes with the setting that made it: a plan that switches
 * history off, or that removes the model table, drops it. Past values of people are then never kept
 * by a table nothing writes or reads any more. A retaining plan (a Solution-stage deploy) drops no
 * table, so it drops no history either. Step 7b of migrationPlan.js, after the dropped tables.
 */

import { historyTableName } from './warehouseWords.mts';

type Table = { id: string; layer?: string | null; history?: boolean };
type Ctx = { oldTables: Map<string, Table>; newTables: Map<string, Table>; inScope: (id: string) => boolean; retain: unknown; plan: string[] };

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** DROP TABLE of the history table of every model table that leaves the model or stops keeping history. */
export function dropHistoryTables(p: Ctx): void {
    if (p.retain) return;
    for (const [id, ot] of p.oldTables) {
        if (ot.layer !== 'model' || !p.inScope(id)) continue;
        const nt = p.newTables.get(id);
        // A table that leaves drops a history table left by an earlier setting too; one that stays only when history went off.
        if (nt ? (ot.history && !nt.history) : true) p.plan.push(`DROP TABLE IF EXISTS ${qi(historyTableName(id))}`);
    }
}
