/**
 * The details rows of the rows a SET-BASED delete removes: a filter-mode delete_record
 * (bulkRecords.mts), a replace (replaceRecords.mts), the mailbox file import's own deletes
 * (deleteOwnRows, for mailboxFileImportWrite.mts: rows missing from the file, a file taken back).
 *
 * A details table (derive/deriveDetails.mts) links each of its rows to one row of its parent by
 * a single, unique relation with `onDelete: 'cascade'`. The one-record delete walks that rule
 * (cascadeDelete.mts). A set-based delete follows it here, without a walk: in the same batch,
 * before the parent's DELETE, a DELETE of the details rows whose link is IN the rows that
 * statement removes (its own WHERE, as a subquery). One details row per parent row, so the
 * cascade never outgrows the delete's own limit.
 *
 * Only such links are followed. A table that any other delete rule points at (restrict, setNull,
 * a cascade that is not one row per row, or a details table that a rule points at in turn) is
 * still refused by the set-based deletes (assertSetDeletable, 422 delete_rules): those walk.
 *
 * The rights of the person deleting hold for the details rows: the role must be allowed to delete
 * from the details table, and the details DELETE carries its delete row rule. A details row
 * outside that rule stays; the parent's DELETE then fails on the foreign key, and the whole
 * batch rolls back. The details rows are not recorded for record triggers.
 */

import { createRequire } from 'node:module';
import { assertNoDeleteRules, hasDeleteRules, rulesOnto } from './cascadeDelete.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Field = { key?: string; type?: string; unique?: unknown; relation?: { table?: string; many?: unknown; onDelete?: unknown } };
type Table = { id?: string; key?: string; name?: string; fields?: Field[]; source?: unknown };
type Statement = { sql: string; params: unknown[]; expectChanges?: boolean };
type App = { id: string; userId: string };
type Books = { bumpVersion(a: App, k: string): Promise<void>; bumpCount(a: App, k: string, n: number): Promise<void> };

/** Ids bound per DELETE of deleteOwnRows. */
const DELETE_CHUNK = 500;
/** Who deletes: their role and viewer (the delete row rule of the details table), or null for the owner's own bookkeeping. */
export type Deleter = { role: unknown; viewer: unknown } | null;
/** The statements to run before the parent's DELETE, and the details table each one deletes from. */
export type DetailsDeletes = { statements: Statement[]; tables: Table[] };

const { qi } = nodeRequire('../../core/dataEngine/queryCompilerCore') as { qi(name: string): string };
const rls = nodeRequire('../rlsGateway') as {
    assertCanWrite(table: Table, role: unknown, action: string): unknown;
    compileAccessFilter(table: Table, role: unknown, viewer: unknown, action: string): { where: string; params: unknown[] };
};

const NONE: DetailsDeletes = Object.freeze({ statements: [], tables: [] }) as DetailsDeletes;

/** A relation that makes its table a details table of the one it points at, deleted with it. */
function isDetailsCascade(field: Field | undefined): boolean {
    return !!field && field.type === 'relation' && field.relation?.many !== true && field.unique === true && field.relation?.onDelete === 'cascade';
}

/**
 * The details links onto `table` a set-based delete follows itself, or null when some other
 * delete rule points at it (that delete walks: cascadeDelete.mts). An empty list: no rule at all.
 */
export function detailsLinksOnto(model: unknown, table: Table): Array<{ child: Table; fk: string }> | null {
    if (!hasDeleteRules(model, table)) return [];
    const out: Array<{ child: Table; fk: string }> = [];
    for (const rule of rulesOnto(model, table)) {
        const field = (rule.child.fields || []).find((f) => f && f.key === rule.fk);
        if (!isDetailsCascade(field) || hasDeleteRules(model, rule.child)) return null;
        out.push({ child: rule.child, fk: rule.fk });
    }
    return out;
}

/** The set-based deletes refuse a table a delete rule other than a details link points at. */
export function assertSetDeletable(model: unknown, table: Table): void {
    if (detailsLinksOnto(model, table) === null) assertNoDeleteRules(model, table);
}

/**
 * The statements that delete the details rows of the rows `parent` (a compiled DELETE of `table`,
 * `DELETE FROM "<key>" WHERE …`) removes, to run before it in the same batch.
 */
export function detailsDeletes(model: unknown, table: Table, parent: Statement, who: Deleter): DetailsDeletes {
    const links = detailsLinksOnto(model, table);
    if (!links || !links.length) return NONE;
    const self = qi(table.key as string);
    const head = `DELETE FROM ${self} `;
    if (!parent.sql.startsWith(head)) throw new Error('detailsDeletes: not a DELETE of the table');
    const rows = `SELECT ${qi('id')} FROM ${self} ${parent.sql.slice(head.length)}`;
    const statements: Statement[] = [];
    for (const { child, fk } of links) {
        let scoped = '';
        let scopedParams: unknown[] = [];
        if (who) {
            rls.assertCanWrite(child, who.role, 'delete');
            const access = rls.compileAccessFilter(child, who.role, who.viewer, 'delete');
            scoped = ` AND (${access.where})`;
            scopedParams = access.params;
        }
        statements.push({
            sql: `DELETE FROM ${qi(child.key as string)} WHERE ${qi(fk)} IN (${rows})${scoped}`,
            params: [...parent.params, ...scopedParams],
        });
    }
    return { statements, tables: links.map((l) => l.child) };
}

const books = (): Books => nodeRequire('./bookkeeping.mts') as Books;

/** Data versions and row counts of the details tables, after the batch (`results`: those of `d.statements`). */
export async function bookkeepDetails(app: App, d: DetailsDeletes, results: Array<{ changes?: number } | null | undefined>): Promise<void> {
    if (!d.statements.length) return;
    for (const [i, t] of d.tables.entries()) {
        const n = Number(results[i] && (results[i] as Obj).changes) || 0;
        if (!n) continue;
        await books().bumpVersion(app, t.key as string);
        await books().bumpCount(app, t.key as string, 0 - n);
    }
}

/**
 * Delete exactly these rows of the app's own storage as its owner, with the bookkeeping a delete
 * does; the details rows of a details table go along, in the same batch. Answers how many of the
 * rows themselves were deleted.
 */
export async function deleteOwnRows(app: App, model: unknown, table: Table, ids: string[]): Promise<number> {
    const bulk = nodeRequire('../../core/dataEngine/queryCompilerBulk.mts') as { compileDeleteIds: (t: unknown, ids: string[], f: unknown[], a: unknown, o: Obj) => Statement };
    const { OWNER_ACCESS } = nodeRequire('../../core/dataEngine/accessFilter') as { OWNER_ACCESS: unknown };
    const db = nodeRequire('../../stores/studioAppDbStore') as {
        exec: (o: string, a: string, s: string, p: unknown[]) => Promise<{ changes?: number } | null>;
        batch: (o: string, a: string, s: Statement[]) => Promise<Array<{ changes?: number }>>;
    };
    let deleted = 0;
    for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
        const c = bulk.compileDeleteIds(table, ids.slice(i, i + DELETE_CHUNK), [], OWNER_ACCESS, {});
        const before = detailsDeletes(model, table, c, null);
        if (!before.statements.length) {
            deleted += Number((await db.exec(app.userId, app.id, c.sql, c.params))?.changes) || 0;
            continue;
        }
        const results = await db.batch(app.userId, app.id, [...before.statements, c]);
        deleted += Number(results[results.length - 1]?.changes) || 0;
        await bookkeepDetails(app, before, results);
    }
    if (deleted) {
        await books().bumpVersion(app, table.key as string);
        await books().bumpCount(app, table.key as string, 0 - deleted);
    }
    return deleted;
}
