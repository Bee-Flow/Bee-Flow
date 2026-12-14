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

test('concurrent votes on the last outstanding seats settle the panel exactly once', { skip: !enabled }, async t => {
    const voters = Array.from({ length: 8 }, () => randomUUID());
    const { decide } = require('../automation/approvalService');
    const events = [];
    t.mock.method(require('../automation/approvalEvents'), 'dispatchApprovalDecided', approval => { events.push(approval.id); });
    t.mock.method(require('../automation/approvalNotify'), 'notifyApproval', async () => {});
    await require('./userStore').initDB();
    await pool.query(`INSERT INTO users (id, username, status) SELECT voter, voter, 'active' FROM UNNEST($1::text[]) voter`, [voters]);
    try {
        await pool.query(`UPDATE automation_approvals
            SET stage = 'panel', approval_rule = 'all', approvers = $2
            WHERE id = $1`, [approvalId, JSON.stringify(voters.map(userId => ({ userId })))]);
        const approval = await store.getApproval(approvalId);
        const results = await Promise.all(voters.map(deciderId =>
            decide({ approval, run: null, deciderId, decision: 'approve' })));
        assert.deepEqual(results.map(r => r.code), voters.map(() => 200));
        assert.equal((await store.getApprovalVotes(approvalId)).length, voters.length);
        assert.equal((await store.getApproval(approvalId)).status, 'approved');
        assert.equal(results.filter(r => r.body.decision === 'approve').length, 1);
        assert.deepEqual(events, [approvalId]);
        assert.equal((await decide({ approval, run: null, deciderId: voters[0], decision: 'approve' })).code, 409);
        const audits = await pool.query(`SELECT decision FROM automation_approval_audit WHERE approval_id = $1`, [approvalId]);
        assert.equal(audits.rows.filter(a => a.decision === 'approved').length, 1);
    } finally {
        await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [voters]);
    }
});

test('a late voter cannot follow a handover and an aborted ballot writes nothing', { skip: !enabled }, async () => {
    const id = randomUUID();
    await pool.query(`INSERT INTO automation_approvals
        (id, organization_id, owner_id, status, step_id, source, stage)
        VALUES ($1, $2, $3, 'pending', 'decision', 'app', 'panel')`, [id, org, owner]);
    try {
        const data = { stage: 'panel', seatIndex: 0, voterId: owner, decision: 'approve' };
        await assert.rejects(store.withApprovalBallot(id, 'panel', async tx => {
            await tx.castApprovalVote(data);
            await tx.appendApprovalAudit({ decidedBy: owner, decision: 'vote_approved' });
            await tx.advanceApprovalStage({ from: 'panel', to: 'final' });
            throw new Error('transaction interrupted');
        }), /transaction interrupted/);
        assert.equal((await store.getApproval(id)).stage, 'panel');
        assert.deepEqual(await store.getApprovalVotes(id), []);
        assert.deepEqual(await store.getApprovalAudit(id), []);
        const ballots = await Promise.all(Array.from({ length: 10 }, () =>
            store.withApprovalBallot(id, 'panel', async tx => {
                await tx.castApprovalVote(data);
                return tx.advanceApprovalStage({ from: 'panel', to: 'final' });
            })));
        assert.equal(ballots.filter(Boolean).length, 1);
        assert.equal((await store.getApprovalVotes(id)).length, 1);
        assert.equal((await store.getApproval(id)).stage, 'final');
        await pool.query(`UPDATE automation_approvals SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
        assert.equal(await store.withApprovalBallot(id, 'final', () => assert.fail('expired vote')), null);
    } finally { await pool.query('DELETE FROM automation_approvals WHERE id = $1', [id]); }
});

async function withWait(kind, fn) {
    const automationId = randomUUID();
    await pool.query(`INSERT INTO automations (id, user_id, title, definition_json, version, is_active, is_draft,
                        needs_first_run_confirm, trigger_type) VALUES ($1, $2, 'Handoff', '{}'::jsonb, 3, TRUE, FALSE, TRUE, 'manual')`,
    [automationId, owner]);
    try {
        const args = { automationId, userId: owner, version: 3, triggerKind: 'manual', startedByUserId: owner };
        const { id } = await store.createRun(args);
        const status = kind === 'confirm' ? 'awaiting_confirm' : 'awaiting_form';
        await store.updateRun(id, { status, awaitingStepId: kind === 'form' ? 'page' : null });
        const child = kind === 'confirm' ? { ...args, handoff: { kind, id } }
            : { ...args, parentRunId: id, rootRunId: id, handoff: { kind, id, stepId: 'page' } };
        await fn({ id, child, status, automationId });
    } finally { await pool.query('DELETE FROM automations WHERE id = $1', [automationId]); }
}

for (const kind of ['confirm', 'form']) {
    test(`${kind}: duplicate answers create exactly one new run and close the original in the same commit`, { skip: !enabled }, async () => {
        await withWait(kind, async ({ id, child, status, automationId }) => {
            const wrong = kind === 'confirm' ? { ...child, version: 4 }
                : { ...child, handoff: { ...child.handoff, stepId: 'later-page' } };
            assert.equal(await store.createRun(wrong), null);
            assert.equal((await store.getRun(id)).status, status);
            // Trip the required trigger_kind constraint after claiming the
            // parent, including the gate write for a confirmation.
            await assert.rejects(() => store.createRun({ ...child, triggerKind: null }), { code: '23502' });
            assert.equal((await store.getRun(id)).status, status);
            assert.equal((await store.getAutomation(automationId)).needsFirstRunConfirm, true);
            const attempts = await Promise.all(Array.from({ length: 10 }, () => store.createRun(child)));
            const winners = attempts.filter(Boolean);
            assert.equal(winners.length, 1);
            const parent = await store.getRun(id);
            assert.equal(parent.status, 'success');
            assert.ok(parent.summary.includes(winners[0].id));
            assert.equal(parent.awaitingStepId, null);
            assert.equal((await store.getAutomation(automationId)).needsFirstRunConfirm, kind !== 'confirm');
            assert.equal(await store.updateRun(id, { status: 'cancelled' }, { status }), false);
            assert.equal((await store.getRunsForAutomation(automationId)).length, 2);
        });
    });

    test(`${kind}: cancelling the wait before a submission prevents every continuation`, { skip: !enabled }, async () => {
        await withWait(kind, async ({ id, child, status, automationId }) => {
            assert.equal(await store.updateRun(id, { status: 'cancelled' }, { status }), true);
            assert.equal(await store.createRun(child), null);
            assert.equal((await store.getRunsForAutomation(automationId)).length, 1);
            assert.equal((await store.getAutomation(automationId)).needsFirstRunConfirm, true);
        });
    });
}

test('a late form answer cannot overwrite expiry', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, child }) => {
        await store.updateRun(id, { awaitingStepExpiresAt: new Date(Date.now() - 15000).toISOString() });
        assert.equal(await store.createRun(child), null);
    });
});
