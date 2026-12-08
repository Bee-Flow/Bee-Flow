/**
 * The `link` rules of one run (a file, a backfill job, a try-out): the value of a row's `from`
 * field becomes the id of the row of another table whose `matchField` holds that value.
 *
 * Set-based: deriveCompile.mts hands over the DISTINCT values of a batch, and a value met before
 * in the run is answered from memory, so a price list of 300,000 rows with forty suppliers asks
 * the database for forty values once. Values are compared as stored: trimmed, case kept.
 *
 * A value no row holds is CREATED (a row with only `matchField` filled, through writeRecordBatch:
 * field rules, quota, bookkeeping; no record trigger) unless the rule says `create: false`. The
 * ids of the rows a run created are kept per table in `added`, so a writer that takes its own
 * rows back can take these back too.
 *
 * When the lookup or the create fails, the error carries `found`: the ids of the values that
 * were known, so those rows keep their link (deriveCompile.mts leaves the others as they were).
 *
 * A DRY run creates nothing: a value that would be created answers PENDING_LINK, which is no
 * row's id, so a caller comparing with what is stored sees the row as changing.
 */

import { createRequire } from 'node:module';
import type { DeriveIo } from './deriveCompile.mts';
import type { DeriveTable, LinkRule, Obj } from './deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[] };
type Viewer = { id: string; role: string };

/** What a dry run answers for a linked row that does not exist yet. */
export const PENDING_LINK = '(new)';
/** Values kept in memory per rule; past it the memory starts again (the database is asked again). */
const MAX_REMEMBERED = 200_000;

export type LinkDeps = {
    writeRecordBatch?: (app: App, model: never, table: never, rows: Obj[], opts: { viewer: Viewer; multiRow?: boolean }) => Promise<unknown[]>;
    compileKeyIndex?: (table: never, column: string, keys: string[], filter: never) => { sql: string; params: unknown[] };
    query?: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
};

export type LinkResolver = {
    resolve: NonNullable<DeriveIo['link']>;
    /** The rows this run added, per linked table id (the caller's own map when it gave one). */
    added: Map<string, string[]>;
};

type Resolved = Required<LinkDeps>;

/** The ids of `values` that `known` holds. */
function answer(known: Map<string, string>, values: string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const v of values) { const id = known.get(v); if (id !== undefined) out.set(v, id); }
    return out;
}

function resolved(deps: LinkDeps): Resolved {
    return {
        writeRecordBatch: deps.writeRecordBatch || ((...a) => (nodeRequire('../actionExecutor/records') as { writeRecordBatch: Resolved['writeRecordBatch'] }).writeRecordBatch(...a)),
        compileKeyIndex: deps.compileKeyIndex || ((...a) => (nodeRequire('../queryCompiler') as { compileKeyIndex: Resolved['compileKeyIndex'] }).compileKeyIndex(...a)),
        query: deps.query || ((...a) => (nodeRequire('../../stores/studioAppDbStore') as { query: Resolved['query'] }).query(...a)),
    };
}

/** The link rules of one run over `model`'s tables. */
export function linkResolver(ctx: { app: App; model: Model }, opts: { dryRun?: boolean; deps?: LinkDeps; added?: Map<string, string[]> } = {}): LinkResolver {
    const { app, model } = ctx;
    const deps = resolved(opts.deps || {});
    const added = opts.added || new Map<string, string[]>();
    const memory = new Map<string, Map<string, string>>();
    const tableOf = (id: string): DeriveTable | null => ((model.tables || []) as DeriveTable[]).find((t) => t && t.id === id) || null;

    const lookUp = async (table: DeriveTable, rule: LinkRule, values: string[]): Promise<Map<string, string>> => {
        const { existingKeyMap } = nodeRequire('../connectorSyncKeys') as { existingKeyMap: (a: App, t: unknown, c: string, k: string[], d: unknown) => Promise<Map<string, unknown>> };
        const found = await existingKeyMap(app, table, rule.matchField, values, { compileKeyIndex: deps.compileKeyIndex, query: deps.query });
        return new Map([...found].map(([k, id]) => [k, String(id)]));
    };

    const create = async (table: DeriveTable, rule: LinkRule, values: string[]): Promise<Map<string, string>> => {
        const ids = await deps.writeRecordBatch(app, model as never, table as never, values.map((v) => ({ [rule.matchField]: v })), { viewer: { id: app.userId, role: 'owner' }, multiRow: true });
        const made = new Map(values.map((v, i) => [v, String(ids[i])]));
        const list = added.get(table.id) || [];
        list.push(...made.values());
        added.set(table.id, list);
        return made;
    };

    const remembered = (slot: string): Map<string, string> => {
        const had = memory.get(slot);
        if (had && had.size <= MAX_REMEMBERED) return had;
        const fresh = new Map<string, string>();
        memory.set(slot, fresh);
        return fresh;
    };

    const resolve = async (rule: LinkRule, values: string[]): Promise<Map<string, string>> => {
        const table = tableOf(rule.table);
        if (!table) throw new Error('the linked table does not exist');
        const known = remembered(`${rule.table}\u0000${rule.matchField}`);
        const asked = values.filter((v) => !known.has(v));
        try {
            if (asked.length) {
                const found = await lookUp(table, rule, asked);
                for (const [v, id] of found) known.set(v, id);
                const missing = asked.filter((v) => !found.has(v));
                if (missing.length && rule.create !== false) {
                    const made = opts.dryRun ? new Map(missing.map((v) => [v, PENDING_LINK])) : await create(table, rule, missing);
                    for (const [v, id] of made) known.set(v, id);
                }
            }
        } catch (e) {
            // The values that were found keep their link (deriveCompile.mts reads `found`).
            throw Object.assign(e instanceof Error ? e : new Error(String(e)), { found: answer(known, values) });
        }
        return answer(known, values);
    };

    return { resolve, added };
}
