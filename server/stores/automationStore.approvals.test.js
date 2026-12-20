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
        const status = 'awaiting_' + kind;
        const stepId = kind === 'confirm' ? null : 'page';
        const expiry = kind === 'time' ? -10_000 : (kind === 'callback' ? 60_000 : null);
        const tokenHash = kind === 'callback' ? randomUUID() : null;
        await store.updateRun(id, {
            status, awaitingStepId: stepId, callbackTokenHash: tokenHash,
            awaitingStepExpiresAt: expiry ? new Date(Date.now() + expiry) : null,
        });
        const child = kind === 'confirm' ? { ...args, handoff: { kind, id } }
            : { ...args, parentRunId: id, rootRunId: id, handoff: { kind, id, stepId, ...(tokenHash ? { tokenHash } : {}) } };
        await fn({ id, child, status, automationId });
    } finally { await pool.query('DELETE FROM automations WHERE id = $1', [automationId]); }
}

for (const kind of ['confirm', 'form', 'callback', 'time']) {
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

test('only one timer worker claims a due wait even after an abandoned claim', { skip: !enabled }, async () => {
    await withWait('time', async ({ id }) => {
        const claims = async () => (await Promise.all(Array.from({ length: 10 }, () => store.claimDueWaits())))
            .flat().filter(row => row.id === id);
        assert.equal((await claims()).length, 1);
        assert.deepEqual(await claims(), []);
        await pool.query("UPDATE automation_runs SET wait_retry_at = NOW() - INTERVAL '1 second' WHERE id = $1", [id]);
        assert.equal((await claims()).length, 1);
    });
});

test('callback rotation excludes the old credential and only one cancellation or delivery can commit', { skip: !enabled }, async () => {
    await withWait('callback', async ({ id, child, status, automationId }) => {
        const { stepId } = child.handoff;
        const tokenHash = randomUUID();
        assert.equal(await store.replaceCallbackToken(id, stepId, tokenHash), true);
        assert.equal(await store.createRun(child), null);
        const updated = { ...child, handoff: { ...child.handoff, tokenHash } };
        const results = await Promise.all(Array.from({ length: 16 }, (_, index) =>
            index % 2 ? store.closeDurableWait(id, stepId, status) : store.createRun(updated)));
        assert.equal(results.filter(Boolean).length, 1);
        const parent = await store.getRun(id);
        const legs = await store.getRunsForAutomation(automationId);
        assert.ok(['cancelled', 'success'].includes(parent.status));
        assert.equal(legs.length, parent.status === 'cancelled' ? 1 : 2);
        assert.equal(await store.liveCallback(id), null);
    });
});

test('a late form answer cannot overwrite expiry', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, child }) => {
        await store.updateRun(id, { awaitingStepExpiresAt: new Date(Date.now() - 15000).toISOString() });
        assert.equal(await store.createRun(child), null);
    });
});

test('the run, approval and request audit are all durable or none is', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, automationId }) => {
        const request = { runId: id, stepId: 'approval', approvalRule: 'all', ownerId: owner,
            organizationId: org, automationId, approvers: [{userId: owner}] };
        const pause = { status: 'awaiting_approval', awaitingStepId: 'approval', approvalToken: randomUUID() };
        await store.updateRun(id, { status: 'running', awaitingStepId: null });
        await assert.rejects(store.createApproval({ ...request, ownerId: null }, pause), { code: '23502' });
        assert.equal((await store.getRun(id)).status, 'running');
        assert.equal(await store.getApprovalForRunStep(id, request.stepId), null);
        const results = await Promise.all(Array.from({ length: 5 }, () => store.createApproval(request, pause)));
        const [row] = results.filter(Boolean);
        try {
            assert.equal(results.filter(Boolean).length, 1);
            const waiting = await store.getRun(id);
            assert.equal(waiting.status, 'awaiting_approval');
            assert.equal(waiting.approvalToken, undefined, 'internal tokens stay off run projections');
            const token = await pool.query('SELECT approval_token FROM automation_runs WHERE id = $1', [id]);
            assert.equal(token.rows[0].approval_token, pause.approvalToken);
            assert.equal(waiting.awaitingStepId, row.stepId);
            assert.equal(row.approvalRule, 'all');
            assert.deepEqual((await store.getApprovalAudit(row.id)).map(a => a.decision), ['requested']);
        } finally {
            await pool.query('DELETE FROM automation_approvals WHERE run_id = $1', [id]);
        }
    });
});

test('one of eight stop requests closes a form, its row, and its visitor session', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, child, automationId }) => {
        const page = await store.createFormPage(automationId);
        const session = await store.createFormSession(page.id, automationId, { isTest: true });
        await store.attachFormSessionRun(session.id, id);
        await store.recordRunStep({ runId: id, stepId: 'page', stepType: 'form_page', status: 'awaiting_form', startedAt: new Date() });
        await store.updateRun(id, { awaitingStepExpiresAt: new Date(Date.now() + 60_000) });
        assert.equal(await store.cancelFormWait(id, 'other', 'Stop'), null);
        assert.equal((await store.getRun(id)).status, 'awaiting_form');
        const attempts = await Promise.all(Array.from({ length: 8 }, () => store.cancelFormWait(id, 'page', 'Stop')));
        assert.equal(attempts.filter(Boolean).length, 1);
        const closed = await store.getRun(id);
        assert.equal(closed.status, 'cancelled');
        assert.equal(closed.awaitingStepExpiresAt, null);
        assert.equal((await store.getRunSteps(id))[0].status, 'cancelled');
        // A poll or delayed attachment already en route may not revive a closed link.
        await store.touchFormSession(session.id);
        await store.attachFormSessionRun(session.id, id);
        const ended = await pool.query('SELECT expires_at <= NOW() AS ended FROM automation_form_sessions WHERE id = $1', [session.id]);
        assert.equal(ended.rows[0].ended, true);
        assert.equal(await store.createRun(child), null);
    });
});

test('an approval withdrawal commits the audit, the step and the run together or rolls back', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, automationId }) => {
        await store.updateRun(id, { status: 'running', awaitingStepId: null });
        const request = { runId: id, stepId: 'review', ownerId: owner, organizationId: org, automationId };
        const wait = { status: 'awaiting_approval', awaitingStepId: request.stepId, approvalToken: randomUUID() };
        const approval = await store.createApproval(request, wait);
        const decision = { decidedBy: owner, reason: 'Cancel' };
        const stop = (comment) => store.withdrawApproval(approval, { ...decision, comment }, 'builder', 'Cancelled');
        try {
            await store.recordRunStep({ runId: id, stepId: 'review', stepType: 'approval', status: 'awaiting_approval', startedAt: new Date() });
            // A failed audit write must roll back the earlier decision.
            await assert.rejects(stop('invalid\x00comment'), { code: '22021' });
            assert.equal((await store.getApproval(approval.id)).status, 'pending');
            assert.equal((await store.getRun(id)).status, 'awaiting_approval');
            const attempts = await Promise.all(Array.from({ length: 8 }, () => stop('Withdraw')));
            assert.equal(attempts.filter(Boolean).length, 1);
            assert.equal((await store.getApproval(approval.id)).status, 'cancelled');
            assert.deepEqual((await store.getApprovalAudit(approval.id)).map(a => a.decision), ['requested', 'cancelled']);
            assert.equal((await store.getRun(id)).status, 'cancelled');
            assert.equal((await store.getRunSteps(id))[0].status, 'cancelled');
            const { rows } = await pool.query('SELECT approval_token FROM automation_runs WHERE id = $1', [id]);
            assert.equal(rows[0].approval_token, null);
        } finally { await pool.query('DELETE FROM automation_approvals WHERE id = $1', [approval.id]); }
    });
});

test('a late cancellation beats the approval pause and creates no card', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, automationId }) => {
        await store.updateRun(id, { status: 'running', awaitingStepId: null });
        await store.requestCancelRun(id);
        const request = { runId: id, stepId: 'finance', ownerId: owner, automationId };
        assert.equal(await store.createApproval(request, { status: 'awaiting_approval', awaitingStepId: 'finance' }), null);
        assert.equal(await store.getApprovalForRunStep(id, request.stepId), null);
    });
});

test('approval notifications exclude inactive users, including through group membership', { skip: !enabled }, async () => {
    const { groupMemberIds, panelRecipientIds } = require('../core/automationRunner/approvalSeats');
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const a = randomUUID(), b = randomUUID();
    await pool.query(`INSERT INTO users (id, username, status, groups)
        VALUES ($1, $1, 'active', $4), ($2, $2, 'active', $5), ($3, $3, 'suspended', $4)`,
    [...ids, JSON.stringify([a, b]), JSON.stringify([b])]);
    try {
        assert.deepEqual(await groupMemberIds(a), { ids: [ids[0]], total: 1 });
        assert.deepEqual(await panelRecipientIds([{ groupId: a }, { groupId: b }]), ids.slice(0, 2));
    } finally { await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]); }
});

async function pending(id) {
    const { rows } = await pool.query('SELECT pending_work FROM automation_form_sessions WHERE id = $1', [id]);
    return rows[0].pending_work;
}

test('concurrent form submissions choose one answer and one child, including across lease recovery', { skip: !enabled }, async () => {
    await withWait('form', async ({ id, child, automationId }) => {
        const page = await store.createFormPage(automationId);
        const session = await store.createFormSession(page.id, automationId);
        await store.attachFormSessionRun(session.id, id);
        const read = () => store.getFormSession(session.id, page.id);
        const answer = n => ({
            kind: 'resume', parentRunId: id, stepId: 'page', values: { n }, automationId, ownerId: owner, claimId: randomUUID(),
        });
        const proposals = Array.from({ length: 12 }, (_, i) => answer(i));
        const saved = await Promise.all(proposals.map(work => store.setFormSessionPending(session.id, work, 60_000)));
        assert.equal(saved.filter(Boolean).length, 1);
        const selected = proposals[saved.indexOf(true)];
        assert.deepEqual(await pending(session.id), selected);
        const poll = await store.getFormSession(session.id, page.id);
        assert.deepEqual(poll.pendingWork, { kind: 'resume', parentRunId: id });
        await store.touchFormSession(session.id);
        assert.deepEqual((await read()).updatedAt, poll.updatedAt, 'a fresh poll should not rewrite the session');
        assert.equal(await store.createRun(child), null, 'an editor cannot replace an accepted visitor answer');
        const old = { sessionId: session.id, claimId: selected.claimId };
        await store.releaseFormSessionLeases([old]);
        const reclaimed = await store.claimStaleFormSessionWork(25, 60_000);
        const ticket = reclaimed.find(s => s.id === session.id);
        assert.equal(ticket.pendingWork.values.n, selected.values.n);
        assert.notEqual(ticket.pendingWork.claimId, selected.claimId);
        await store.clearFormSessionPending(session.id, old.claimId);
        await store.releaseFormSessionLeases([old]);
        assert.equal(await store.createRun({ ...child, formLease: old }), null);
        assert.equal((await store.getRun(id)).status, 'awaiting_form');
        const next = { sessionId: session.id, claimId: ticket.pendingWork.claimId };
        const outcomes = await Promise.all(Array.from({ length: 8 }, () => store.createRun({ ...child, formLease: next })));
        assert.equal(outcomes.filter(Boolean).length, 1);
        const visitor = await read();
        assert.equal(visitor.runId, outcomes.find(Boolean).id);
        assert.equal(visitor.pendingWork, null);
        assert.equal((await store.getRun(id)).status, 'success');
        assert.equal(await store.setFormSessionPending(session.id, answer(20), 60_000), false);
    });
});

test('a first submission attaches once and its delayed cleanup leaves a newer form page intact', { skip: !enabled }, async () => {
    await withWait('form', async ({ automationId }) => {
        const page = await store.createFormPage(automationId);
        const { id } = await store.createFormSession(page.id, automationId);
        const formLease = { sessionId: id, claimId: randomUUID() };
        const work = { kind: 'submit', claimId: formLease.claimId, automationId, ownerId: owner, version: 3 };
        const args = { automationId, userId: owner, triggerKind: 'form', version: 3, formLease };
        assert.equal(await store.setFormSessionPending(id, work, 60_000), true);
        assert.equal(await store.setFormSessionPending(id, work, 60_000), false);
        assert.equal(await store.createRun({ ...args, version: 4 }), null);
        const runs = await Promise.all([store.createRun(args), store.createRun(args)]);
        assert.equal(runs.filter(Boolean).length, 1);
        const run = runs.find(Boolean);
        assert.equal((await store.getFormSession(id, page.id)).runId, run.id);
        await store.updateRun(run.id, { status: 'awaiting_form', awaitingStepId: 'page' });
        const next = { ...work, kind: 'resume', claimId: randomUUID(), stepId: 'page', parentRunId: run.id };
        assert.equal(await store.setFormSessionPending(id, next, 60_000), true);
        await store.clearFormSessionPending(id, formLease.claimId);
        assert.deepEqual(await pending(id), next);
        assert.ok(await store.cancelFormWait(run.id, 'page', 'Stop'));
        assert.equal(await store.setFormSessionPending(id, next, 60_000), false);
        assert.equal(await store.createRun({ ...args, handoff: { kind: 'form', id: run.id, stepId: 'page' },
            parentRunId: run.id, rootRunId: run.id, formLease: { sessionId: id, claimId: next.claimId } }), null);
    });
});

test('16 simultaneous attempts produce one recoverable receipt, only at durable acceptance', { skip: !enabled }, async () => {
    await withWait('form', async ({ automationId }) => {
        const { id: token } = await store.createFormPage(automationId);
        const { id } = await store.createFormSession(token, automationId, { visitorId: owner });
        const key = { token, visitorId: owner, nonce: '2'.repeat(48), csrf: randomUUID() };
        const attempts = await Promise.all(Array.from({ length: 16 }, () => store.reserveFormReceipt(key)));
        const wins = attempts.filter(a => a.state === 'new');
        assert.equal(wins.length, 1);
        assert.equal(attempts.filter(a => a.state === 'busy').length, 15);
        const { receipt } = wins[0];
        await store.releaseFormReceipt(receipt);
        const retry = await store.reserveFormReceipt(key);
        assert.equal(retry.state, 'new');
        const work = { kind: 'submit', ownerId: owner, automationId, claimId: randomUUID(), version: 3 };
        await assert.rejects(store.setFormSessionPending(id, work, 60_000, { receipt }), e => e.code === 'form_submitting');
        assert.equal(await pending(id), null);
        assert.equal(await store.setFormSessionPending(id, work, 60_000, { receipt: retry.receipt }), true);
        await store.releaseFormReceipt(retry.receipt);
        assert.deepEqual(await store.reserveFormReceipt(key), { state: 'received', sessionId: id });
        assert.deepEqual(await store.reserveFormReceipt({ ...key, csrf: randomUUID() }), { state: 'received', sessionId: null });
        const unrelated = await store.reserveFormReceipt({ ...key, visitorId: randomUUID() });
        assert.equal(unrelated.state, 'new');
        await store.releaseFormReceipt(unrelated.receipt);
        await pool.query(`UPDATE automation_form_sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
        assert.deepEqual(await store.reserveFormReceipt(key), { state: 'received', sessionId: null });
        await pool.query(`UPDATE automation_form_receipts SET created_at = NOW() - INTERVAL '25 hours' WHERE request_hash = $1`, [receipt.requestHash]);
        await store.deleteExpiredFormSessions();
        const { rows } = await pool.query('SELECT 1 FROM automation_form_receipts WHERE request_hash = $1', [receipt.requestHash]);
        assert.equal(rows.length, 0);
    });
});

test('only a complete batch of this member’s scanned files is consumed, with its queued request', { skip: !enabled }, async () => {
    await withWait('form', async ({ automationId }) => {
        const { id: token } = await store.createFormPage(automationId);
        const session = await store.createFormSession(token, automationId, { visitorId: owner });
        const put = field => store.recordFormUpload(token, {
            field, visitorId: owner, storageKey: randomUUID(), filename: 'receipt.pdf', mimeType: 'application/pdf', size: 2,
        });
        const [one, two] = await Promise.all([put('a'), put('b')]);
        const files = [{ field: 'a', fileId: one.id }, { field: 'b', fileId: two.id }];
        const read = (visitorId, list = files) => store.prepareFormUploads(token, list, { visitorId });
        assert.deepEqual(await read('other'), [null, null]);
        assert.deepEqual(await read(owner, [{ ...files[0], field: 'b' }]), [null]);
        assert.deepEqual((await read(owner)).map(row => row.id), [one.id, two.id]);
        const first = { kind: 'submit', ownerId: owner, automationId, claimId: randomUUID(), version: 3 };
        await pool.query(`UPDATE automation_form_uploads SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [two.id]);
        await assert.rejects(store.setFormSessionPending(session.id, first, 60_000, { uploadIds: [one.id, two.id] }),
            error => error.code === 'form_file_changed');
        assert.equal((await read(owner))[0].id, one.id);
        assert.equal(await pending(session.id), null);
        assert.equal((await store.getFormPage(token)).submissions, 0);
        const second = await store.createFormSession(token, automationId, { visitorId: owner });
        const submit = id => store.setFormSessionPending(id, { ...first, claimId: randomUUID() }, 60_000, { uploadIds: [one.id] });
        const attempts = await Promise.allSettled([submit(session.id), submit(second.id)]);
        assert.equal(attempts.filter(a => a.status === 'fulfilled' && a.value).length, 1);
        assert.equal(attempts.filter(a => a.status === 'rejected' && a.reason.code === 'form_file_changed').length, 1);
        assert.deepEqual(await read(owner), [null, null]);
        assert.equal((await store.getFormPage(token)).submissions, 1);
    });
});

test('concurrent uploads respect the per-form rolling storage quota', { skip: !enabled }, async () => {
    await withWait('form', async ({ automationId }) => {
        const { id } = await store.createFormPage(automationId);
        const quota = { files: 10, bytes: 7, windowMs: 60_000 };
        const upload = () => store.recordFormUpload(id, {
            field: 'proof', visitorId: randomUUID(), storageKey: randomUUID(), filename: 'a.pdf', mimeType: 'application/pdf', size: 2,
        }, quota);
        const batch = await Promise.allSettled(Array.from({ length: 10 }, upload));
        assert.equal(batch.filter(r => r.status === 'fulfilled').length, 3);
        assert.equal(batch.filter(r => r.status === 'rejected' && r.reason.code === 'form_upload_quota').length, 7);
        assert.deepEqual(await store.formUploadUsage(id, quota.windowMs), { files: 3, bytes: 6 });
    });
});
