/**
 * The two ways a connector sync writes one grain's rows into a table (connectorSync.js writeGrain
 * picks one), both through the record-write choke point as the owner:
 *
 *   'replace': the table is emptied and refilled in ONE transaction (writeRecordBatch's `before`),
 *              so a refill that fails leaves the old rows in place.
 *   'upsert':  every row by its key (actionExecutor/upsertByKey.mts), in chunks of SYNC_WRITE_CHUNK,
 *              every changed row however many.
 *
 * `beat` keeps the run's claim and throws when it was lost; it is called before every write.
 * Both answer where each row landed (`recordIdByRowIndex`, for the child tables' links) and the
 * rows they inserted (`newRecords`, for the mailbox hook).
 */

import { createRequire } from 'node:module';
import { keyText } from './actionExecutor/upsertByKey.mts';
import type { UpsertResult } from './actionExecutor/upsertByKey.mts';

const nodeRequire = createRequire(import.meta.url);
const { OWNER_FILTER } = nodeRequire('./connectorSyncKeys.js') as { OWNER_FILTER: unknown };
const { bestEffort } = nodeRequire('../utils/bestEffort.js') as { bestEffort: (where: string, err: unknown) => void };

/** Rows per upsert call (upsertByKey.mts asks for batches of about a thousand); the claim is beaten before each. */
export const SYNC_WRITE_CHUNK = 1000;

type Values = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string };
type Table = { key: string; [k: string]: unknown };
type Viewer = { id: string; role: string };
type Statement = { sql: string; params: unknown[] };
export type WriteDeps = {
    compileDeleteAll: (table: never, filter: never) => Statement;
    writeRecordBatch: (app: App, model: never, table: never, rows: Values[], opts: { viewer: Viewer; multiRow?: boolean; before?: Statement[] }) => Promise<string[]>;
    setRowCount: (appId: string, tableKey: string, count: number, ownerId: string) => Promise<unknown>;
    upsertRows: (app: App, model: never, table: never, rows: Values[], opts: { keyFields: string[]; viewer: Viewer }) => Promise<Pick<UpsertResult, 'inserted' | 'updated' | 'keyIds'>>;
};
export type GrainWrite = { inserted: number; updated: number; recordIdByRowIndex: Array<string | null>; newRecords: Array<{ id: string; values: Values }> };
type WriteCtx = { viewer: Viewer; deps: WriteDeps; beat: () => Promise<void> };

/**
 * 'replace': empty the table and write the rows, in ONE transaction. Only when there is something
 * to put back: a transient upstream hiccup returning zero rows must not empty a working table. The
 * inserts are joined into multi-row statements (`multiRow`), so the delete and a full run of rows
 * fit in the statements one transaction takes.
 */
export async function replaceGrain(app: App, model: unknown, table: Table, values: Values[], { viewer, deps, beat }: WriteCtx): Promise<GrainWrite> {
    const recordIdByRowIndex: Array<string | null> = new Array(values.length).fill(null);
    if (!values.length) return { inserted: 0, updated: 0, recordIdByRowIndex, newRecords: [] };
    await beat();
    const del = deps.compileDeleteAll(table as never, OWNER_FILTER as never);
    const ids = await deps.writeRecordBatch(app, model as never, table as never, values, { viewer, multiRow: true, before: [{ sql: del.sql, params: del.params }] });
    ids.forEach((id, i) => { recordIdByRowIndex[i] = id; });
    await deps.setRowCount(app.id, table.key, ids.length, app.userId).catch((e: unknown) => bestEffort('appStudio/connectorSync:writeGrain', e));
    return { inserted: ids.length, updated: 0, recordIdByRowIndex, newRecords: [] };
}

/**
 * 'upsert': every row by its key. The same key twice in one run: the FIRST occurrence is written
 * (upstream lists are newest-first far more often than not) and the later ones point at its
 * record, so a child link survives. A row without a key is inserted, as it always was.
 */
export async function upsertGrain(app: App, model: unknown, table: Table, values: Values[], { keyColumn, viewer, deps, beat }: WriteCtx & { keyColumn: string }): Promise<GrainWrite> {
    const keyOf = (v: Values): string => keyText(v[keyColumn]);
    const firsts: number[] = [];
    const keyless: number[] = [];
    const seen = new Set<string>();
    values.forEach((v, rowIndex) => {
        const key = keyOf(v);
        if (!key) keyless.push(rowIndex);
        else if (!seen.has(key)) { seen.add(key); firsts.push(rowIndex); }
    });

    const out: Omit<GrainWrite, 'recordIdByRowIndex'> = { inserted: 0, updated: 0, newRecords: [] };
    const idOfKey = new Map<string, string>();
    for (let i = 0; i < firsts.length; i += SYNC_WRITE_CHUNK) {
        await beat();
        const chunk = firsts.slice(i, i + SYNC_WRITE_CHUNK);
        const res = await deps.upsertRows(app, model as never, table as never, chunk.map((r) => values[r]), { keyFields: [keyColumn], viewer });
        const made = new Set(res.inserted || []);
        out.inserted += made.size;
        out.updated += res.updated || 0;
        for (const r of chunk) {
            const key = keyOf(values[r]);
            const id = res.keyIds?.get(key) || null;
            if (id) idOfKey.set(key, id);
            if (id && made.has(id)) out.newRecords.push({ id, values: values[r] });
        }
    }
    const recordIdByRowIndex: Array<string | null> = values.map((v) => idOfKey.get(keyOf(v)) || null);
    if (keyless.length) {
        await beat();
        const ids = await deps.writeRecordBatch(app, model as never, table as never, keyless.map((r) => values[r]), { viewer, multiRow: true });
        keyless.forEach((r, i) => {
            if (!ids[i]) return;
            recordIdByRowIndex[r] = ids[i];
            out.newRecords.push({ id: ids[i], values: values[r] });
            out.inserted += 1;
        });
    }
    return { ...out, recordIdByRowIndex };
}
