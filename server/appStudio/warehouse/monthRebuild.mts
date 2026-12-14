/**
 * "Rebuild March" on a model table stored per month (monthParts.mts): when the period is whole months
 * of the date the table is stored by (a date field, not a date and time), each month is built as a
 * part of its own next to the live table, analysed, and swapped in for the month's old part
 * (DETACH, DROP, ATTACH, in the rebuild's transaction: periodRebuild.mts), instead of its rows being
 * deleted and written again. What the rebuild made outside those months (a row whose date moved out
 * of the period) goes in through the table as always, and the copies of those rows elsewhere go.
 * The counts are the ones the rebuild in place gives: the rows the period held and the copies outside
 * it as deleted, every row written as inserted.
 */

import { monthBounds, monthPartName, monthsFromTo, intoMonths, type MonthField } from './monthParts.mts';
import type { Run, SwapTable } from './shadowSwap.mts';

const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** The months a period covers when it is whole months of the date `by` (a date field), else null. */
export function wholeMonths(p: { field: string; from: string; to: string }, by: MonthField | null): string[] | null {
    if (!by || p.field !== by.key || by.type !== 'date' || p.from.slice(8) !== '01') return null;
    const after = new Date(`${p.to}T00:00:00Z`);
    after.setUTCDate(after.getUTCDate() + 1);
    if (Number.isNaN(after.getTime()) || after.getUTCDate() !== 1 || p.to < p.from) return null;
    return monthsFromTo(`${p.from.slice(0, 4)}${p.from.slice(5, 7)}`, `${p.to.slice(0, 4)}${p.to.slice(5, 7)}`);
}

/**
 * Swap the months of a period in (the header): `rows` is the table of the transaction that holds the
 * rows the period holds after the rebuild, `cols` the columns a refresh writes (without the org).
 */
export async function swapMonths(run: Run, table: SwapTable, o: { rows: string; cols: string[]; orgId: string | null; by: MonthField; months: string[] }): Promise<{ inserted: number; deleted: number }> {
    const live = qi(table.key);
    const col = qi(o.by.key);
    const list = o.cols.join(', ');
    const [from] = monthBounds(o.months[0], o.by.type);
    const [, to] = monthBounds(o.months[o.months.length - 1], o.by.type);
    const inside = (alias: string): string => `COALESCE("${alias}".${col} >= ${from} AND "${alias}".${col} < ${to}, false)`;
    let inserted = 0;
    let deleted = 0;
    const staged: Array<{ month: string; part: string }> = [];
    for (const month of o.months) {
        const part = monthPartName('rebuild', table.id, month);
        const [a, b] = monthBounds(month, o.by.type);
        await run(`DROP TABLE IF EXISTS ${qi(part)}`);
        await run(`CREATE TABLE ${qi(part)} (LIKE ${live} INCLUDING DEFAULTS)`);
        inserted += (await run(`INSERT INTO ${qi(part)} (${list}, "org_id") SELECT ${list}, ? FROM ${qi(o.rows)} AS "r" WHERE "r".${col} >= ${a} AND "r".${col} < ${b}`, [o.orgId])).changes;
        await run(`ANALYZE ${qi(part)}`);
        staged.push({ month, part });
    }
    deleted += (await run(`DELETE FROM ${live} AS "l" WHERE "l"."id" IN (SELECT "id" FROM ${qi(o.rows)}) AND NOT ${inside('l')}`)).changes;
    const after = await intoMonths(run, table, o.rows, o.months);
    inserted += (await run(`INSERT INTO ${live} (${list}, "org_id") SELECT ${list}, ? FROM ${qi(o.rows)} AS "r" WHERE NOT ${inside('r')}`, [o.orgId])).changes;
    for (const { month, part } of staged) {
        const old = monthPartName('live', table.id, month);
        if ((await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(old)])).rows[0]?.present === true) {
            deleted += Number((await run(`SELECT count(*) AS n FROM ${qi(old)}`)).rows[0]?.n ?? 0);
            await run(`ALTER TABLE ${live} DETACH PARTITION ${qi(old)}`);
            await run(`DROP TABLE ${qi(old)}`);
        }
        const [a, b] = monthBounds(month, o.by.type);
        await run(`ALTER TABLE ${live} ATTACH PARTITION ${qi(part)} FOR VALUES FROM (${a}) TO (${b})`);
        await run(`ALTER TABLE ${qi(part)} RENAME TO ${qi(old)}`);
    }
    await after?.();
    return { inserted, deleted };
}
