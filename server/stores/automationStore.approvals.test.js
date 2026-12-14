'use strict';

/**
 * Cross-session invariants require real row locks. Run only on the explicit
 * disposable PostgreSQL lane, never against a developer's existing queue.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const enabled = process.env.REQUIRE_POSTGRES === '1';
const approvalId = randomUUID();
const org = randomUUID();
const owner = randomUUID();
let pool, store;

before(async () => {
    if (!enabled) return;
    pool = require('../db').pool;
    store = require('./automationStore');
    await store.initDB();
    await pool.query(`INSERT INTO automation_approvals (id, organization_id, owner_id, status, step_id, source)
        VALUES ($1, $2, $3, 'pending', 'decision', 'app')`, [approvalId, org, owner]);
});

after(async () => {
    if (!pool) return;
    try { await pool.query('DELETE FROM automation_approvals WHERE id = $1', [approvalId]); }
    finally { await pool.end(); }
});

test('four pollers claim every pending Talk card once and send at most one explanation', { skip: !enabled }, async () => {
    const others = await pool.query(`SELECT 1 FROM automation_approval_deliveries d JOIN automation_approvals a ON d.approval_id = a.id
        WHERE d.channel = 'nc_talk' AND a.status = 'pending' LIMIT 1`);
    assert.equal(others.rows.length, 0, 'use a disposable database without outstanding Talk cards');
    await pool.query(`INSERT INTO automation_approval_deliveries
        (id, approval_id, organization_id, user_id, channel, external_ref)
        SELECT $1::text || '-' || n, $1, $2, $3, 'nc_talk', jsonb_build_object('roomToken', $2::text, 'messageId', n)
          FROM generate_series(1,503) AS n`, [approvalId, org, owner]);
    const poll = async () => {
        const ids = [];
        for (let i = 0; i < 50; i++) {
            const batch = await store.claimPendingTalkDeliveries(4);
            if (!batch.length) break;
            ids.push(...batch.map(d => d.id));
        }
        return ids;
    };
    const seen = (await Promise.all([poll(), poll(), poll(), poll()])).flat();
    assert.equal(seen.length, 503);
    assert.equal(new Set(seen).size, 503);
    assert.deepEqual(await store.claimPendingTalkDeliveries(), []);
    const hints = await Promise.all(Array.from({ length: 10 }, () => store.claimTalkNudge(seen[0])));
    assert.equal(hints.filter(Boolean).length, 1);
});
