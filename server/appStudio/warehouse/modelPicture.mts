/**
 * The refresh of a picture in time (a model table whose recipe ends in a `picture` step,
 * core/dataEngine/recipeSteps/picture.mts): the next table the refresh filled holds the picture of
 * THIS period, and instead of taking the live table's place it is laid into it, in the swap's
 * transaction (shadowSwap.mts swapIn hands it here):
 *
 *   1. the live table is locked against writers (readers go on reading the old picture)
 *   2. the rows of the periods the next table holds go, and its rows come in: a rerun within a
 *      period replaces that period's picture, a new period adds one, older periods stay as they are
 *   3. retention: with STUDIO_WH_PICTURE_KEEP_PERIODS above 0 only that many latest periods stay
 *      (default 0: every period is kept)
 *   4. the next table is dropped; the answer carries the rows the live table holds now
 *
 * The first refresh, with no live table yet, is an ordinary swap. A refresh in parts or a period
 * rebuild never runs on such a table: a picture step is a step that needs every row at once
 * (recipeIncremental.mts), and refreshRun.mts refuses a period rebuild of a picture.
 */

import { nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { PICTURE_PERIOD } from '../../core/dataEngine/recipeSteps/picture.mts';
import { envInt } from '../../utils/envNumber.mts';
import type { Run, SwapTable } from './shadowSwap.mts';

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** How many periods a picture keeps (0: all of them). */
export function pictureKeepPeriods(): number {
    return envInt('STUDIO_WH_PICTURE_KEEP_PERIODS', 0, { min: 0 });
}

async function columnsOf(run: Run, name: string): Promise<string[]> {
    const { rows } = await run('SELECT a.attname AS name FROM pg_catalog.pg_attribute a WHERE a.attrelid = to_regclass(?) AND a.attnum > 0 AND NOT a.attisdropped', [qi(name)]);
    return rows.map((r) => String(r.name));
}

export type PictureOutcome = { swapped: true; rows: number } | { swapped: false; reason: 'changed' };

/** Lay the next table's picture into the live table (the header); the live table exists. */
export async function appendPicture(run: Run, table: SwapTable): Promise<PictureOutcome> {
    const next = qi(nextTableName(table.id));
    const live = qi(table.key);
    await run(`LOCK TABLE ${live} IN SHARE ROW EXCLUSIVE MODE`);
    const have = new Set(await columnsOf(run, table.key));
    const cols = await columnsOf(run, nextTableName(table.id));
    if (cols.some((c) => !have.has(c))) return { swapped: false, reason: 'changed' };
    const period = qi(PICTURE_PERIOD);
    const list = cols.map(qi).join(', ');
    await run(`DELETE FROM ${live} WHERE ${period} IN (SELECT DISTINCT ${period} FROM ${next})`);
    await run(`INSERT INTO ${live} (${list}) SELECT ${list} FROM ${next}`);
    const keep = pictureKeepPeriods();
    if (keep > 0) {
        await run(`DELETE FROM ${live} WHERE ${period} < (SELECT min(p) FROM (SELECT DISTINCT ${period} AS p FROM ${live} ORDER BY p DESC LIMIT ${Math.floor(keep)}) AS "k")`);
    }
    await run(`DROP TABLE ${next}`);
    const { rows } = await run(`SELECT count(*) AS n FROM ${live}`);
    return { swapped: true, rows: Number(rows[0]?.n ?? 0) };
}
