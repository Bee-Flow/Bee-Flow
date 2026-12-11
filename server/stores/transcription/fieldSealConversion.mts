/**
 * Meeting notes written before their title, tags, action items, decisions and questions were sealed
 * (stores/transcriptCrypto.js): those five columns are sealed under the organisation's key where the organisation
 * encrypts transcripts, and every note gets the clear action counters the lists read (action_items_total /
 * action_items_open). migrations/transcript-fields-seal-2026-12.js runs it from boot.
 *
 * Per organisation: one that encrypts transcripts has its notes with any of the five columns still in clear sealed;
 * every organisation (and a note without one) has its notes without counters counted. What is left is read from the
 * data (a column that is not an envelope, a counter that is NULL), so a rerun picks up where the last one stopped.
 * Each row is written compare-and-set on the columns it read: a note that changed in between is left for the next
 * run. An organisation whose key cannot be had now (refuseWrites) is counted as waiting.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface Db {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
}
interface Ctx { key: Buffer | null; encrypt: boolean; refuseWrites?: boolean }
interface Crypto {
    resolveTranscriptCrypto: (orgId: string | null) => Promise<Ctx>;
    PLAINTEXT_CONTEXT: Ctx;
    decryptRow: (row: Row, ctx: Ctx) => Row;
    encryptRow: (id: string, values: Record<string, string>, ctx: Ctx) => Record<string, string>;
    actionCounts: (items: unknown) => { total: number; open: number };
}
export interface ConversionOut { converted: number; waiting: number; failed: number; remaining: number }

const BATCH = 200;
const COLUMNS = ['title', 'tags', 'action_items', 'decisions', 'questions'] as const;
const JSON_COLUMNS = new Set<string>(['tags', 'action_items', 'decisions', 'questions']);
/** A row of an organisation that encrypts: anything still in clear, or no counters. */
const CLEAR = `(action_items_total IS NULL OR LEFT(COALESCE(title, '{'), 1) <> '{'
                OR jsonb_typeof(tags) <> 'object' OR jsonb_typeof(action_items) <> 'object'
                OR jsonb_typeof(decisions) <> 'object' OR jsonb_typeof(questions) <> 'object')`;
const UNCOUNTED = 'action_items_total IS NULL';

const defaultDb = (): Db => nodeRequire('../../db.js') as Db;
const defaultCrypto = (): Crypto => nodeRequire('../transcriptCrypto.js') as Crypto;
const changed = (r: unknown): boolean => Number((r as { rowCount?: number } | null)?.rowCount ?? 1) > 0;
const isEnvelopeText = (v: unknown): boolean => typeof v === 'string' && v.startsWith('{') && v.includes('"_bfenc"');

const orgClause = (orgId: string | null, at: number): string => (orgId === null ? 'organization_id IS NULL' : `organization_id = $${at}`);

/** The sealed columns and counters of one row, or null when it needs nothing. */
function rowWrites(row: Row, ctx: Ctx, crypto: Crypto): Record<string, unknown> | null {
    const id = String(row.id);
    const opened = crypto.decryptRow({ id, ...Object.fromEntries(COLUMNS.map((c) => [c, row[c]])) }, ctx);
    const writes: Record<string, unknown> = {};
    if (ctx.encrypt && ctx.key) {
        const clear: Record<string, string> = {};
        for (const col of COLUMNS) {
            const stored = row[col];
            if (stored === null || stored === undefined || isEnvelopeText(stored)) continue;
            clear[col] = String(stored);
        }
        Object.assign(writes, crypto.encryptRow(id, clear, ctx));
    }
    if (row.action_items_total === null || row.action_items_total === undefined) {
        const counts = crypto.actionCounts(opened.action_items);
        writes.action_items_total = counts.total;
        writes.action_items_open = counts.open;
    }
    return Object.keys(writes).length ? writes : null;
}

async function writeRow(db: Db, row: Row, writes: Record<string, unknown>): Promise<boolean> {
    const params: unknown[] = [];
    const sets = Object.entries(writes).map(([col, value]) => {
        params.push(value);
        return `${col} = $${params.length}${JSON_COLUMNS.has(col) ? '::jsonb' : ''}`;
    });
    const where = COLUMNS.map((col) => {
        params.push(row[col] ?? null);
        return `${col}${JSON_COLUMNS.has(col) ? '::text' : ''} IS NOT DISTINCT FROM $${params.length}`;
    });
    params.push(row.id);
    return changed(await db.run(
        `UPDATE transcriptions SET ${sets.join(', ')} WHERE id = $${params.length} AND ${where.join(' AND ')}`, params));
}

async function convertOrg(db: Db, crypto: Crypto, orgId: string | null, out: ConversionOut): Promise<void> {
    const ctx = orgId ? await crypto.resolveTranscriptCrypto(orgId) : crypto.PLAINTEXT_CONTEXT;
    const sealing = !!(ctx.encrypt && ctx.key);
    if (ctx.refuseWrites) {
        const r = await db.getOne(`SELECT COUNT(*)::int AS n FROM transcriptions WHERE ${orgClause(orgId, 1)} AND ${CLEAR}`, orgId === null ? [] : [orgId]);
        out.waiting += Number(r?.n) || 0;
        return;
    }
    const predicate = sealing ? CLEAR : UNCOUNTED;
    let after = '';
    for (;;) {
        const params: unknown[] = orgId === null ? [after] : [after, orgId];
        const rows = await db.getAll(
            `SELECT id, title, tags::text AS tags, action_items::text AS action_items, decisions::text AS decisions,
                    questions::text AS questions, action_items_total
               FROM transcriptions
              WHERE id > $1 AND ${orgClause(orgId, 2)} AND ${predicate}
              ORDER BY id LIMIT ${BATCH}`, params);
        for (const row of rows) {
            try {
                const writes = rowWrites(row, ctx, crypto);
                if (writes && await writeRow(db, row, writes)) out.converted += 1;
            } catch {
                out.failed += 1;
            }
        }
        if (rows.length < BATCH) return;
        after = String((rows[rows.length - 1] as Row).id);
    }
}

/** Notes still to go: in clear on an organisation that encrypts, or without counters anywhere. */
export async function remainingTranscriptFields(db: Db = defaultDb(), crypto: Crypto = defaultCrypto()): Promise<number> {
    let n = 0;
    for (const { org } of await db.getAll('SELECT DISTINCT organization_id AS org FROM transcriptions')) {
        const orgId = (org as string | null) ?? null;
        const ctx = orgId ? await crypto.resolveTranscriptCrypto(orgId) : crypto.PLAINTEXT_CONTEXT;
        const predicate = ctx.encrypt || ctx.refuseWrites ? CLEAR : UNCOUNTED;
        const r = await db.getOne(`SELECT COUNT(*)::int AS n FROM transcriptions WHERE ${orgClause(orgId, 1)} AND ${predicate}`, orgId === null ? [] : [orgId]);
        n += Number(r?.n) || 0;
    }
    return n;
}

/** Seal the five columns where they are still in clear, and give every note its counters. */
export async function convertTranscriptFields(db: Db = defaultDb(), crypto: Crypto = defaultCrypto()): Promise<ConversionOut> {
    const out: ConversionOut = { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    for (const { org } of await db.getAll('SELECT DISTINCT organization_id AS org FROM transcriptions')) {
        await convertOrg(db, crypto, (org as string | null) ?? null, out);
    }
    out.remaining = await remainingTranscriptFields(db, crypto);
    return out;
}
