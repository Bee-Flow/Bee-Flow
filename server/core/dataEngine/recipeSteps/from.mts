/**
 * `{ from: "<table id or key>" }`: the rows of one table of the same app, as they are: a raw table,
 * another model table (a model table on a model table), or an app table with its own storage. The
 * first step of every recipe, and only there. Rows the source deleted (a raw table's tombstones) are
 * left out, and so is every row the table's access predicate for the reader does not give.
 *
 * The read takes only the columns a later step or the output reads (column pruning, compilePlan.mts),
 * and the filters a later step moved here (filter pushdown): a filter on a column that passes
 * unchanged is part of the first read, where an index on the table serves it.
 *
 * Lineage: every readable field of the table, passed as it is; the rows are the table's own (their
 * ids are kept, and so is the creator of an app table's row). LAYER: core/, pure.
 */

import { pushedWhere } from './filter.mts';
import { columnKeysOf, columnTypeOf, inputRowsSql, isKept, readableFields } from './shared.mts';
import type { Shape, StepKind } from './types.mts';

export const fromStep: StepKind = {
    kind: 'from',
    check(body, before, ctx) {
        if (before !== null) return [`${ctx.where}: "from" is the first step of a recipe, and only there`];
        if (typeof body !== 'string' || !body) return [`${ctx.where}.from must name a table of this app`];
        return ctx.inputTable(body) ? [] : [`${ctx.where}.from names ${JSON.stringify(body)}, which a recipe cannot read: a recipe reads only this app's own raw tables, model tables and app tables`];
    },
    lineage(body, _before, ctx): Shape {
        const table = ctx.inputTable(body);
        if (!table) return { columns: [], rowReads: [], inputs: [], rowPreserving: true };
        return {
            columns: readableFields(table).map((f) => ({ key: f.key, type: columnTypeOf(f.type), reads: [{ table: table.id, field: f.key }], how: 'pass' })),
            rowReads: [],
            inputs: [table.id],
            rowPreserving: true,
        };
    },
    compile(body, _before, _from, ctx) {
        const table = ctx.inputTable(body);
        if (!table) throw new Error('from: no table');
        const columns = columnKeysOf(table).filter((k) => isKept(ctx, k));
        const rows = inputRowsSql(table, columns, ctx.access(table));
        const pushed = ctx.pushed?.length ? pushedWhere(ctx.pushed, fromStep.lineage(body, null, ctx)) : null;
        return pushed ? { sql: `${rows.sql} AND ${pushed.sql}`, params: [...rows.params, ...pushed.params], columns } : { ...rows, columns };
    },
};
