/** Observe real transaction contention without assuming either writer wins a timing race. */
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { Pool } from 'pg';
import { postgresSkipReason } from './requirePostgres.js';

export async function pgRacePool(t: TestContext, label: string) {
    const connectionString = process.env.CORE_DATABASE_URL;
    if (!connectionString) {
        t.skip(postgresSkipReason(label, Error('Set CORE_DATABASE_URL for a disposable database')));
        return null;
    }
    const pool = new Pool({ connectionString, max: 3, connectionTimeoutMillis: 2500 });
    t.after(() => pool.end());
    try {
        await pool.query('SELECT 1');
        return pool;
    } catch (e) {
        t.skip(postgresSkipReason(label, e));
        return null;
    }
}

/** Two checked-out connections plus the observer, with an explicit failure on a missing wait. */
export async function waitForLock(observer: Pool, first: number, second: number) {
    const until = Date.now() + 5000;
    do {
        const { rows } = await observer.query<{ blocked: boolean }>(
            'SELECT $1::integer = ANY(pg_blocking_pids($2::integer)) AS blocked', [first, second],
        );
        if (rows[0].blocked) return;
        await new Promise<void>(resolve => setImmediate(resolve));
    } while (Date.now() < until);
    assert.fail('The second writer never waited for the first transaction');
}
