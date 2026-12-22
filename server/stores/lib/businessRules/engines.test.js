'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, model, parent, child, total, check, transition, approval, related, pgRulesEngine, policy, active } = require('./rules.testkit');
const { migrationPlan } = require('../../../appStudio/dataModel');
const { compilePolicy } = require('./policy.mts');
const { upsertRowsByKey } = require('../../../appStudio/actionExecutor/upsertByKey.mts');
const { newPglite } = require('../../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../../testUtils/pglitePool');
const { useEngineAsAppStore } = require('../../../testUtils/linkedEngines.testkit');
const { standInOutbox } = require('../../../testUtils/recordOutboxStandIn.testkit');
const { createSqliteBlobEngine } = require('../sqliteBlobEngine');
const { installSqlite } = require('../appRuleTransactions.mts');
const { writeRecord, writeRecordBatch, eraseRecord } = require('../../../appStudio/actionExecutor/records');
const { executeDataStep } = require('../../../appStudio/actionExecutor/dispatch');
const { reviewSnapshot, decisionWrite } = require('../../../appStudio/actionExecutor/approvalWrite.mts');
const { resolveDecisionViewer } = require('../../../appStudio/backgroundRunIdentity.mts');

const owner = { id: app.userId, role: 'owner' };
const member = { id: 'm', role: 'member' };
const manager = { id: 'a', role: 'manager' };
const context = viewer => ({ viewerId: viewer.id, role: viewer.role, viewer, vars: {}, formValues: {} });
const stat = value => ({ kind: 'static', value });
const refusal = fn => assert.rejects(fn, { code: 'business_rule', safe: true, status: 422 });
const calls = [app.userId, app.id];

/** Exercise the actual statement worker, including its propagation of a safe refusal. */
async function sqlite(t) {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-rules-'));
    const db = createSqliteBlobEngine({
        businessRules: true, workDir, buildKey: (owner, id) => owner + '/' + id, metaTable: 'studio_apps',
        entityLabel: 'Studio', logPrefix: 'TestBusinessRules', storage: { isAvailable: () => false },
        runQuery: async () => ({ rowCount: 1, rows: [] }), statementTimeoutMs: 12000,
    });
    t.after(async () => { await db.closeAll(); fs.rmSync(workDir, { recursive: true, force: true }); });
    const install = async rules => {
        const { db: local } = await db.getWriteHandle(...calls);
        local.transaction(() => installSqlite(local, rules)).immediate();
    };
    return { db, install };
}

async function pg(t) {
    const raw = newPglite();
    const db = pgRulesEngine(async () => ({ query: pgliteQuery(raw), release() {} }));
    t.after(() => raw.close());
    return { db, install: rulePolicy => db.applyMigration(...calls, [], { rulePolicy }) };
}

async function prepare(t, dialect) {
    const { db, install } = dialect === 'pg' ? await pg(t) : await sqlite(t);
    const schema = structuredClone(model);
    schema.tables[0].fields.push({
        id: 'fld_twice0', key: 'twice', name: 'Twice', type: 'computed',
        computed: { type: 'number', stored: true, expr: 'amount * 2' },
    });
    const ddl = migrationPlan({ tables: [] }, schema, { dialect });
    await db.applyMigration(...calls, ddl, { targetVersion: 1 });
    const engine = {
        dialect,
        run: async (s, p) => (await db.exec(...calls, s, p)).changes,
        all: async (s, p) => (await db.query(...calls, s, p)).rows,
        batch: ops => db.batch(...calls, ops),
    };
    t.after(useEngineAsAppStore(engine));
    let version = 1;
    return {
        ...engine, db, change: rules => install(policy(rules, ++version)),
        reset: async rules => {
            await install(policy([], ++version));
            await engine.batch([{ sql: 'DELETE FROM items' }, { sql: 'DELETE FROM tasks' }]);
            await install(compilePolicy(schema, rules, ++version));
            return active(rules, version);
        },
    };
}

const create = (amount, viewer = member, region = 'r') =>
    writeRecord(app, model, parent, { title: 'pending', region, amount }, { viewer });
const update = (recordId, values, viewer = member, expectedUpdatedAt) =>
    writeRecord(app, model, parent, values, { viewer, recordId, expectedUpdatedAt });
const details = (id, cost) => writeRecord(app, model, child, { parent_id: id, cost }, { viewer: owner });
const row = async (engine, id) => (await engine.all('SELECT * FROM tasks WHERE id=?', [id]))[0];
const count = async engine => Number((await engine.all('SELECT COUNT(*) AS n FROM tasks'))[0].n);

async function uniqueness(engine) {
    await engine.reset([check, total]);
    await create(7, manager, 'private');
    // The writer cannot read the manager's record. Their contribution is still included.
    await refusal(() => create(4, member, 'private'));
    await refusal(() => writeRecordBatch(app, model, parent, [{ amount: 4 }, { amount: -1 }], { viewer: owner }));
    assert.equal(await count(engine), 1);
    const own = await create(3, member, 'private');
    await refusal(() => update(own.id, { amount: 4 }));
    await refusal(() => engine.run('UPDATE tasks SET amount = ? WHERE id = ?', [4, own.id]));
    assert.equal((await row(engine, own.id)).amount, 3);
    const outside = await update(own.id, { amount: 4 }, { ...member, id: 'other' });
    assert.equal(outside.changes, 0);
    const schema = await engine.db.schema(...calls);
    assert.ok(!schema.tables.some(t => t.name === '_bf_business_rules'));
    const step = { kind: 'update_record', tableId: parent.id, values: { amount: stat(8) },
        filter: [{ field: 'region', op: 'eq', value: stat('private') }] };
    const bad = await executeDataStep(app, model, step, context(manager));
    assert.equal(bad.code, 'business_rule', JSON.stringify(bad));
    assert.ok(!bad.error.includes('private'));
    assert.equal((await row(engine, own.id)).amount, 3);
    const good = await executeDataStep(app, model, { ...step, values: { amount: stat(2) } }, context(manager));
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.equal((await row(engine, own.id)).amount, 2);
}

async function allOrNothing(engine) {
    await engine.reset([total]);
    const a = await create(5), b = await create(5);
    const write = (id, amount) => ({ kind: 'update_record', tableId: parent.id, recordId: stat(id), values: { amount: stat(amount) } });
    const run = steps => executeDataStep(app, model, { kind: 'transaction', steps }, context(member));
    const good = await run([write(a.id, 9), write(b.id, 1)]);
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.equal((await row(engine, a.id)).amount, 9);
    const bad = await run([write(a.id, 4), write(b.id, 7)]);
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'business_rule');
    assert.equal((await row(engine, a.id)).amount, 9);
    assert.equal((await row(engine, b.id)).amount, 1);
    await refusal(() => engine.batch([{ sql: 'UPDATE tasks SET title=?', params: ['side effect'] },
        { sql: 'UPDATE tasks SET amount=?', params: [100] }]));
    assert.equal((await row(engine, a.id)).title, 'pending');
}

async function groupedSubmission(engine, t) {
    await engine.reset([total]);
    const outbox = standInOutbox(() => [{ appId: app.id, triggerId: 'after', config: { tableId: parent.id, on: ['create'] } }]);
    outbox.install();
    t.after(outbox.restore);
    const create = amount => ({ kind: 'create_record', tableId: parent.id, values: { amount, region: stat('batch') } });
    const loop = {
        kind: 'loop', source: stat(Array.from({ length: 200 }, () => ({ amount: 0 }))),
        steps: [create({ kind: 'formula', expr: 'item.amount' })],
    };
    const submit = amount => executeDataStep(app, model, {
        kind: 'transaction', groupRows: true, idempotencyKey: stat('both-groups'),
        steps: [loop, loop, create(stat(amount))],
    }, { ...context(member), actionId: 'submit-groups', writeSource: { kind: 'user' } });
    assert.equal((await submit(11)).code, 'business_rule');
    assert.equal(await count(engine), 0);
    assert.equal(outbox.recorded.length, 0);
    const result = await submit(10);
    assert.equal(result.ok, true, result.error);
    assert.equal((await submit(10)).code, 'transaction_duplicate');
    assert.equal(await count(engine), 401);
    assert.equal(outbox.recorded.length, 401);
    assert.equal(new Set(outbox.recorded.map(item => item.after.id)).size, 401);
}

async function retry(engine, t) {
    await engine.reset([total]);
    const outbox = standInOutbox(() => [{ appId: app.id, triggerId: 'after', config: { tableId: parent.id, on: ['create'] } }]);
    outbox.install();
    t.after(outbox.restore);
    const run = (amount, key = 'submission-1', viewer = member) => executeDataStep(app, model, {
        kind: 'transaction', idempotencyKey: stat(key),
        steps: [{ kind: 'create_record', tableId: parent.id, values: { amount: stat(amount), region: stat('r') } }],
    }, { ...context(viewer), actionId: 'submit', writeSource: { kind: 'user' } });
    const empty = { kind: 'delete_record', tableId: parent.id, filter: [{ field: 'region', op: 'eq', value: stat('') }] };
    for (const steps of [[], [empty]]) {
        const out = await executeDataStep(app, model, {
            kind: 'transaction', idempotencyKey: stat('submission-1'), steps,
        }, { ...context(owner), actionId: 'submit' });
        assert.equal(out.code, 'transaction_invalid');
    }
    assert.equal((await run(1, ' ')).code, 'transaction_key_invalid');
    assert.equal((await run(11)).code, 'business_rule');
    assert.equal(outbox.recorded.length, 0);
    assert.equal((await run(2)).ok, true);
    assert.equal(outbox.recorded.length, 1);
    const replay = await run(3);
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'transaction_duplicate');
    assert.equal(replay.retryable, false);
    assert.equal(outbox.recorded.length, 1);
    assert.equal((await run(1, 'submission-2')).ok, true);
    assert.equal((await run(2, 'submission-1', owner)).ok, true);
    assert.deepEqual(outbox.recorded.map(item => item.after.amount), [2, 1, 2]);
    assert.equal((await engine.all('SELECT id FROM tasks')).length, 3);
    assert.equal(JSON.stringify(await engine.db.schema(...calls)).includes('_bf_'), false);
}

async function combined(engine) {
    const live = await engine.reset([total]);
    const initial = await create(3);
    const run = (first, second, viewer = owner) => upsertRowsByKey(app, live, parent,
        [{ title: 'pending', region: 'r', amount: first }, { title: 'new', region: 'r', amount: second }],
        { viewer, keyFields: ['title'] });
    await assert.rejects(() => run(3, 1, member), { status: 403 });
    await refusal(() => run(5, 6));
    assert.equal((await row(engine, initial.id)).amount, 3);
    const saved = await run(12, -2);
    assert.equal(saved.updated, 1);
    assert.equal(saved.inserted.length, 1);
    assert.equal((await row(engine, initial.id)).amount, 12);
    const moved = await run(5, 5);
    assert.equal(moved.updated, 2);
    assert.equal(moved.inserted.length, 0);
    assert.equal((await row(engine, initial.id)).amount, 5);
}

async function relatedWrites(engine) {
    const current = await engine.reset([related]);
    const { id } = await create(5);
    const target = { app, model: current, table: parent, recordId: id };
    const hidden = await reviewSnapshot({ ...target, viewer: { ...member, id: 'other' } });
    assert.equal(hidden, null);
    const visible = await reviewSnapshot({ ...target, viewer: member });
    assert.equal(visible.reviewedRuleVersion, current.businessRules.activeVersion);
    const detail = await details(id, 4);
    await refusal(() => update(id, { amount: 3 }));
    await refusal(() => details(id, 10));
    assert.equal((await row(engine, id)).amount, 5);
    await eraseRecord(app, model, child, detail.id, { viewer: owner });
    await update(id, { amount: 3 });
    assert.equal((await row(engine, id)).amount, 3);
}

async function computedTotals(engine) {
    await engine.reset([{ ...total, field: 'twice' }]);
    const { id } = await create(4);
    assert.equal(Number((await row(engine, id)).twice), 8);
    await refusal(() => create(2));
    await create(1);
    await refusal(() => update(id, { amount: 5 }));
    assert.equal(Number((await row(engine, id)).twice), 8);
    assert.equal(await count(engine), 2);
}

async function transitions(engine) {
    await engine.reset([transition]);
    const { id } = await create(2);
    await refusal(() => update(id, { title: 'done' }));
    await refusal(() => update(id, { title: 'done' }, owner));
    await refusal(() => writeRecord(app, model, parent, { title: 'done' }, { viewer: manager }));
    await update(id, { title: 'done' }, manager);
    assert.equal((await row(engine, id)).title, 'done');
}

async function approvals(engine) {
    const current = await engine.reset([approval]);
    const { id } = await create(1);
    const target = { app, model: current, table: parent, recordId: id, viewer: member };
    const read = () => reviewSnapshot(target);
    const before = await read();
    const line = await details(id, 11);
    const snapshot = await read();
    assert.notEqual(before.reviewedUpdatedAt, snapshot.reviewedUpdatedAt);
    const doIt = async (hook, who) => {
        const opts = await decisionWrite({ ...target, hook, decidedBy: who.id }, async () => who);
        return writeRecord(app, current, parent, { title: 'approved' }, { recordId: id, ...opts });
    };
    assert.equal((await doIt(before, manager)).updated, false);
    await refusal(() => doIt(snapshot, member));
    await refusal(() => update(id, { title: 'approved' }, manager));
    await refusal(() => update(id, { title: 'released' }, member, snapshot.reviewedUpdatedAt));
    await doIt(snapshot, manager);
    assert.equal((await row(engine, id)).title, 'approved');
    const reviewed = await read();
    await update(id, { title: 'released' }, member, reviewed.reviewedUpdatedAt);
    assert.equal((await row(engine, id)).title, 'released');
    await writeRecord(app, current, child, { cost: 12 }, { recordId: line.id, viewer: owner });
    assert.equal((await row(engine, id)).title, 'pending');
    const after = await read();
    assert.notEqual(after.reviewedUpdatedAt, reviewed.reviewedUpdatedAt);
    assert.equal((await doIt(reviewed, manager)).updated, false);
    await doIt(after, manager);
    await eraseRecord(app, current, child, line.id, { viewer: owner });
    assert.equal((await row(engine, id)).title, 'pending');
    const waiting = await read();
    await engine.change([approval]);
    await refusal(() => doIt(waiting, manager));
    assert.equal((await row(engine, id)).title, 'pending');
}

async function triggerState(engine, t) {
    const current = await engine.reset([{ ...approval, lines: undefined, field: 'amount' }]);
    const { id } = await create(11);
    const outbox = standInOutbox(() => [{ appId: app.id, triggerId: 'after', config: { tableId: parent.id, on: ['update'] } }]);
    outbox.install();
    t.after(outbox.restore);
    const ctx = { ...context(member), writeSource: { kind: 'user' } };
    for (const [kind, amount] of [['update_record', 12], ['transaction', 13]]) {
        const saved = await reviewSnapshot({ app, model: current, table: parent, recordId: id, viewer: manager });
        await update(id, { title: 'approved' }, manager, saved.reviewedUpdatedAt);
        const change = { kind: 'update_record', tableId: parent.id, recordId: stat(id), values: { amount: stat(amount) } };
        const step = kind === change.kind ? change : { kind, steps: [change] };
        assert.equal((await executeDataStep(app, current, step, ctx)).ok, true);
        assert.equal((await row(engine, id)).title, 'pending');
        const recorded = outbox.recorded.shift();
        assert.equal(recorded.before.title, 'approved');
        assert.equal(recorded.after.title, 'pending', kind);
        assert.equal(recorded.after.amount, amount);
    }
}

/** Only the inbox and accounts are stand-ins. Take the snapshot in the real step,
 * then let a real decision apply (or refuse) the stored hook, with no supplied role. */
async function delayedHook(engine, t) {
    const current = await engine.reset([{ ...approval, roles: ['owner'] }]);
    const { id } = await create(1);
    const detail = await details(id, 13);
    const store = require('../../automationStore');
    const events = require('../../../automation/approvalEvents');
    const { finishCommittedDecision } = require('../../../automation/approvalDecision');
    const created = [], audit = [], outcomes = [];
    t.mock.method(store, 'countPendingApprovalsForApp', async () => 0);
    t.mock.method(store, 'createApproval', async a => {
        const request = { ...a, id: 'a' + created.length, status: 'pending' };
        created.push(request);
        return request;
    });
    t.mock.method(store, 'appendApprovalAudit', async event => audit.push(event.decision));
    t.mock.method(require('../../notificationStore'), 'createNotification', async () => null);
    t.mock.method(events, 'dispatchApprovalRequested', () => {});
    t.mock.method(events, 'dispatchApprovalDecided', (_a, result) => outcomes.push(result.updateFailed));
    t.mock.method(require('../../../core/entitlements/entitlements'), 'hasCapability', async () => true);
    t.mock.method(require('../../studioAppDataStore'), 'getDataModel', async () => ({ model: current }));
    t.mock.method(require('../../studioAppStore'), 'getStudioApp', async () => app);
    t.mock.method(require('../../userStore'), 'getUser', async id => ({ id, status: 'active' }));
    const request = who => executeDataStep(app, current, {
        kind: 'request_approval', prompt: stat('Approve this record?'),
        onDecided: { tableId: parent.id, recordId: stat(id), reviewedUpdatedAt: 'untrusted', set: { approved: { title: 'approved' } } },
    }, context(who));
    const decide = a => finishCommittedDecision(
        { ...a, status: 'approved', decidedBy: owner.id },
        { approval: a, deciderId: owner.id, decision: 'approve', run: null, source: 'app' },
    );
    assert.equal((await request({ ...member, id: 'other' })).ok, false);
    assert.equal(created.length, 0);
    assert.equal((await request(member)).ok, true);
    assert.notEqual(created[0].onDecided.reviewedUpdatedAt, 'untrusted');
    await writeRecord(app, current, child, { cost: 14 }, { recordId: detail.id, viewer: owner });
    await decide(created[0]);
    assert.equal((await row(engine, id)).title, 'pending');
    assert.equal((await request(member)).ok, true);
    await decide(created[1]);
    assert.equal((await row(engine, id)).title, 'approved');
    assert.deepEqual(outcomes, [true, false]);
    assert.deepEqual(audit, ['requested', 'hook_failed', 'requested', 'hook_ran']);
}

for (const dialect of ['sqlite', 'pg']) {
    test(dialect + ' actions and direct writes use the active rule set, even with an older model', async t => {
        const engine = await prepare(t, dialect);
        await t.test('filter, batch, hidden rows, role, single action', () => uniqueness(engine));
        await t.test('transactions see the final state and roll back all changes on refusal', () => allOrNothing(engine));
        await t.test('a successful transaction records each submission and its trigger once per actor', st => retry(engine, st));
        await t.test('two full row groups enforce the final rule and trigger exactly once per saved row', st => groupedSubmission(engine, st));
        await t.test('an owner bulk upsert checks inserts and updates as one commit', () => combined(engine));
        await t.test('related fields on either side of the relation', () => relatedWrites(engine));
        await t.test('limits evaluate the stored result after calculations', () => computedTotals(engine));
        await t.test('protected transition cannot be entered by creation or an unauthorised role', () => transitions(engine));
        await t.test('delayed approval, changed detail, deletion, stale live policy', () => approvals(engine));
        await t.test('a delayed hook uses a fresh server snapshot and activates subscribers only on success', st => delayedHook(engine, st));
        await t.test('triggers see the committed status after automatic invalidation', st => triggerState(engine, st));
    });
}

test('a delayed decision checks that the deciding user still belongs to the right organisation', async () => {
    const deps = {
        getApp: async () => ({ ...app, isPublished: true }),
        getUser: async id => ({ id }),
        isActiveAccount: () => true,
        audienceOf: async () => ({ userGroups: [], orgIds: ['org-b'] }),
        canReadApp: async (a, _id, _groups, orgIds) => orgIds.includes(a.organizationId),
        resolveRole: async () => 'manager',
    };
    assert.equal(await resolveDecisionViewer(app.id, member.id, model, deps), null);
    deps.audienceOf = async () => ({ userGroups: [], orgIds: [app.organizationId] });
    assert.deepEqual(await resolveDecisionViewer(app.id, member.id, model, deps), { id: member.id, role: 'manager' });
});
