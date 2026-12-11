/**
 * The `config` table's pass of a master-key rotation: an envelope under the
 * OLD master is sealed again under the NEW one with its own key context, one
 * already under NEW is left alone, a plaintext row is sealed, and a row
 * neither master opens is counted.
 *
 * Run: cd server && node --test scripts/lib/rotateConfigTable.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { deriveKey, encrypt, tryDecrypt } = require('./masterKeyEnvelopes');
const { rotateConfigTable } = require('./rotateConfigTable');

const OLD = crypto.randomBytes(32).toString('hex');
const NEW = crypto.randomBytes(32).toString('hex');
const OTHER = crypto.randomBytes(32).toString('hex');

/** A config table in memory, answering the two statements the pass sends. */
function fakeClient(rows) {
    const table = new Map(rows.map((r) => [r.key, r.value]));
    return {
        table,
        async query(sql, params = []) {
            if (sql.startsWith('SELECT key, value FROM config')) return { rows: [...table].map(([key, value]) => ({ key, value })) };
            if (sql.startsWith('UPDATE config SET value')) { table.set(params[1], params[0]); return { rows: [] }; }
            throw new Error(`unexpected statement: ${sql}`);
        },
    };
}

test('re-seals under NEW, leaves NEW alone, seals plaintext and counts what neither master opens', async () => {
    const client = fakeClient([
        { key: 'smtp_password', value: encrypt('old secret', deriveKey(OLD, null), null) },
        { key: 'already', value: encrypt('new secret', deriveKey(NEW, null), null) },
        { key: 'plain', value: 'in the clear' },
        { key: 'broken', value: encrypt('lost', deriveKey(OTHER, null), null) },
        { key: 'empty', value: null },
    ]);
    const before = client.table.get('already');
    const counts = await rotateConfigTable(client, OLD, NEW);
    assert.deepEqual(counts, { rotated: 1, alreadyNew: 1, plaintext: 1, unreadable: 1 });
    const open = (key) => tryDecrypt(JSON.parse(client.table.get(key)), deriveKey(NEW, null));
    assert.equal(open('smtp_password'), 'old secret');
    assert.equal(open('plain'), 'in the clear');
    assert.equal(client.table.get('already'), before, 'a row already under NEW is not rewritten');
});
