// @typecheck
/**
 * The receipt store's schema ladder on a real Postgres (PGlite): a `cowork_receipts` table from before the keyring
 * gets `alg` and `pq_signature` from the store's own init, its signed rows become Ed25519 and its unsigned rows stay
 * without an algorithm; a second init changes nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/coworkReceipts.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { pg, store } = require('./coworkStore.testkit').coworkStoreOnPglite();
const { initDB, makeCoworkReceipts } = require('./coworkReceipts.mts');

/** The table as the version before the keyring made it. */
const TABLE_BEFORE = `CREATE TABLE cowork_receipts (
    schedule_id TEXT NOT NULL REFERENCES cowork_schedules(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    run_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    hash TEXT NOT NULL,
    signature TEXT,
    key_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (schedule_id, seq)
)`;

test('a table from before the keyring gets alg and pq_signature; signed rows become Ed25519, unsigned rows stay without', async () => {
    await pg.exec(TABLE_BEFORE);
    const s = /** @type {{ id: string }} */ (await store.createSchedule({ userId: 'ann', title: 'Radar', prompt: 'Read.', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() }));
    await pg.query(`INSERT INTO cowork_receipts (schedule_id, seq, run_id, payload_json, payload_hash, prev_hash, hash, signature, key_id) VALUES
        ($1, 1, 'run-1', '{}', 'p1', '', 'h1', NULL, NULL),
        ($1, 2, 'run-2', '{}', 'p2', 'h1', 'h2', 'sig-2', 'k-ed')`, [s.id]);

    await initDB();
    await initDB();
    const { rows } = await pg.query('SELECT seq, alg, pq_signature FROM cowork_receipts WHERE schedule_id = $1 ORDER BY seq', [s.id]);
    assert.deepStrictEqual(rows.map((r) => ({ ...r })), [{ seq: 1, alg: null, pq_signature: null }, { seq: 2, alg: 'Ed25519', pq_signature: null }]);
    const chain = await makeCoworkReceipts({ ready: initDB }).listReceipts(s.id);
    assert.deepStrictEqual(chain.map((r) => [r.alg, r.pqSignature, r.keyId]), [[null, null, null], ['Ed25519', null, 'k-ed']]);
});
