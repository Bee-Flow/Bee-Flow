// @typecheck strict
'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { encryptValue } = require('../../stores/configEncryption');
const { openEventDelivery } = require('../../stores/automationStore/eventDeliveries');
const { rotateAutomationEvents } = require('../rotateMasterKey');

const { pg, db } = pgliteDb();
const original = process.env.MASTER_ENCRYPTION_KEY;
const oldKey = randomBytes(32).toString('hex');
const newKey = randomBytes(32).toString('hex');
const source = { id: 'sub', automationId: 'a', userId: 'u', provider: 'nextcloud', eventType: 'notification' };
const binding = (org = '') => JSON.stringify(['sub', 'a', 'u', org || null, 'nextcloud', 'notification', null]);
const plain = (org = '') => JSON.stringify({ binding: binding(org), payload: { text: 'Résumé 🔔' } });

before(async () => {
    await pg.exec('CREATE TABLE automation_event_deliveries (id BIGINT PRIMARY KEY, sealed_payload TEXT NOT NULL)');
});
after(async () => {
    if (original == null) delete process.env.MASTER_ENCRYPTION_KEY;
    else process.env.MASTER_ENCRYPTION_KEY = original;
    await pg.close();
});

test('rotation resumes past bigserial ids and keeps account and organisation bindings intact', async () => {
    process.env.MASTER_ENCRYPTION_KEY = oldKey;
    const personal = encryptValue(plain());
    const company = encryptValue(plain('company'), 'company');
    await db.query(`INSERT INTO automation_event_deliveries
        SELECT n + 9007199254740992::bigint, CASE WHEN n % 2 = 0 THEN $1 ELSE $2 END
        FROM generate_series(1, 70) n`, [personal, company]);
    process.env.MASTER_ENCRYPTION_KEY = newKey;
    const already = encryptValue(plain('company'), 'company');
    await db.query('INSERT INTO automation_event_deliveries VALUES (1, $1)', [already]);
    assert.deepEqual(await rotateAutomationEvents(db, oldKey, newKey), { rotated: 70, alreadyNew: 1, unreadable: 0 });
    assert.deepEqual(await rotateAutomationEvents(db, oldKey, newKey), { rotated: 0, alreadyNew: 71, unreadable: 0 });
    const { rows } = await db.query('SELECT id::text, sealed_payload AS sealed FROM automation_event_deliveries');
    for (const { id, sealed } of rows) {
        const organizationId = BigInt(id) % 2n === 0n ? null : 'company';
        const result = openEventDelivery({ source: { ...source, organizationId }, sealed });
        assert.equal(result.text, 'Résumé 🔔');
        assert.throws(() => openEventDelivery({ source: { ...source, organizationId: 'different' }, sealed }));
    }
});

test('a concurrent change aborts rotation without replacing the newer event', async () => {
    process.env.MASTER_ENCRYPTION_KEY = oldKey;
    const first = encryptValue(plain());
    const changed = encryptValue(plain('company'), 'company');
    await db.query('TRUNCATE automation_event_deliveries');
    await db.query('INSERT INTO automation_event_deliveries VALUES (1, $1)', [first]);
    /** @type {Parameters<typeof rotateAutomationEvents>[0]} */
    const concurrent = {
        async query(sql, params) {
            if (sql.startsWith('UPDATE')) {
                await db.query('UPDATE automation_event_deliveries SET sealed_payload = $1', [changed]);
            }
            return db.query(sql, params);
        },
    };
    await assert.rejects(rotateAutomationEvents(concurrent, oldKey, newKey), /queue changed/);
    const { rows } = await db.query('SELECT sealed_payload FROM automation_event_deliveries');
    assert.equal(rows[0].sealed_payload, changed);
    assert.equal((await rotateAutomationEvents(db, oldKey, newKey)).rotated, 1);
});

test('damaged or unsealed events count against promotion and are never converted to valid deliveries', async () => {
    process.env.MASTER_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    const unknown = encryptValue(plain());
    const invalid = ['', plain(), 'null', unknown, JSON.stringify({ ...JSON.parse(unknown), authTag: '' })];
    await db.query('TRUNCATE automation_event_deliveries');
    await db.query('INSERT INTO automation_event_deliveries SELECT n, raw FROM unnest($1::text[]) WITH ORDINALITY t(raw, n)', [invalid]);
    const counts = await rotateAutomationEvents(db, oldKey, newKey);
    assert.deepEqual(counts, { rotated: 0, alreadyNew: 0, unreadable: invalid.length });
    const { rows } = await db.query('SELECT sealed_payload FROM automation_event_deliveries ORDER BY id');
    assert.deepEqual(rows.map((/** @type {{sealed_payload: string}} */ row) => row.sealed_payload), invalid);
});
