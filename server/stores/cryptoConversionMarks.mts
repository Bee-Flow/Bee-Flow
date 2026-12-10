/**
 * Where a conversion of the encryption upgrade stands per subject (a person): the key it converts to, how far it got
 * (a keyset cursor) and whether it is done (crypto_conversion_marks). Used by stores/privateContentConversion.mts.
 *
 * A mark names the tier and a keyed fingerprint of the target key (never the key): when either changes (a tier
 * switch, a new key), the conversion starts over for that subject, which is how a tier switch re-encrypts without
 * anyone having to notice the switch itself.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
interface Db {
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
    exec: (sql: string) => Promise<unknown>;
}
const db = (): Db => nodeRequire('../db.js') as Db;

export const CONVERSION_MARKS_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS crypto_conversion_marks (
        job TEXT NOT NULL,
        subject TEXT NOT NULL,
        tier TEXT NOT NULL,
        key_mark TEXT NOT NULL,
        cursor TEXT NOT NULL DEFAULT '',
        done BOOLEAN NOT NULL DEFAULT FALSE,
        waiting INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (job, subject)
    )`,
]);

export interface ConversionMark {
    tier: string;
    keyMark: string;
    cursor: string;
    done: boolean;
    /** Rows the last pass could not open with any key it had (they wait for a session that has theirs). */
    waiting: number;
}

type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('CryptoConversionMarks', async () => {
    for (const sql of CONVERSION_MARKS_DDL) await db().exec(sql);
});

export async function getMark(job: string, subject: string): Promise<ConversionMark | null> {
    await initDB();
    const row = await db().getOne('SELECT tier, key_mark, cursor, done, waiting FROM crypto_conversion_marks WHERE job = $1 AND subject = $2', [job, subject]);
    if (!row) return null;
    return { tier: String(row.tier), keyMark: String(row.key_mark), cursor: String(row.cursor ?? ''), done: row.done === true, waiting: Number(row.waiting) || 0 };
}

export async function saveMark(job: string, subject: string, mark: ConversionMark): Promise<void> {
    await initDB();
    await db().run(
        `INSERT INTO crypto_conversion_marks (job, subject, tier, key_mark, cursor, done, waiting, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (job, subject) DO UPDATE SET tier = EXCLUDED.tier, key_mark = EXCLUDED.key_mark, cursor = EXCLUDED.cursor,
             done = EXCLUDED.done, waiting = EXCLUDED.waiting, updated_at = NOW()`,
        [job, subject, mark.tier, mark.keyMark, mark.cursor, mark.done, Math.max(0, Math.floor(mark.waiting))],
    );
}
