/**
 * The count of rows a refresh changed, as data-ready triggers hear it (refreshRun.mts): the next
 * table against the live one, in the swap's transaction.
 */

import { nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { PICTURE_PERIOD } from '../../core/dataEngine/recipeSteps/picture.mts';
import type { Run, SwapTable } from './shadowSwap.mts';

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/**
 * How many rows the next table changes against the live one: the rows it adds or holds otherwise
 * (by id and the declared fields; the time columns a grouping recipe writes anew do not count) and
 * the rows it no longer has. Every row of the next table when there is no live table yet, or when
 * the two cannot be compared. A picture in time keeps its older periods, so only the periods the
 * next table holds are compared (modelPicture.mts).
 */
export async function changedRows(run: Run, table: SwapTable, rows: number): Promise<number> {
    const next = qi(nextTableName(table.id));
    const live = qi(table.key);
    const { rows: present } = await run('SELECT to_regclass(?) IS NOT NULL AS present', [live]);
    if (present[0]?.present !== true) return rows;
    const cols = ['"id"', ...table.fields.map((f) => qi(f.key))].join(', ');
    const periods = table.picture ? ` AND l.${qi(PICTURE_PERIOD)} IN (SELECT ${qi(PICTURE_PERIOD)} FROM ${next})` : '';
    // A comparison that fails (a column the live table lacks, a type without equality) is undone alone: the swap goes on.
    await run('SAVEPOINT bf_changed_rows');
    try {
        const { rows: r } = await run(`SELECT (SELECT count(*) FROM (SELECT ${cols} FROM ${next} EXCEPT SELECT ${cols} FROM ${live}) AS d)`
            + ` + (SELECT count(*) FROM ${live} AS l WHERE NOT EXISTS (SELECT 1 FROM ${next} AS n WHERE n."id" = l."id")${periods}) AS n`);
        await run('RELEASE SAVEPOINT bf_changed_rows');
        return Number(r[0]?.n ?? rows);
    } catch {
        await run('ROLLBACK TO SAVEPOINT bf_changed_rows');
        return rows;
    }
}
