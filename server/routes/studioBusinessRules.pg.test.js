'use strict';

/** End-to-end Studio model, API and published action contract against PostgreSQL
 * in process. Sessions, the trigger's licence grant and file bytes are supplied. */
process.env.STUDIO_APP_ENGINE = 'pg';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { close } = require('../testUtils/pglitePool').usePglitePool();
const { orgs, setup, newFixture } = require('../testUtils/studioBusinessRulesHttp.testkit');
const { model, parent, child, check, totalWithTests, related, transition, approval, withTests } = require('../stores/lib/businessRules/rules.testkit');

const literal = value => ({ kind: 'static', value });
const expr = value => ({ kind: 'formula', expr: value });
const update = (values, table = parent) => ({
    kind: 'update_record', tableId: table.id, recordId: expr('vars.id'), expectedUpdatedAt: expr('vars.version'), values,
});
const insert = (amount, region) => ({ kind: 'create_record', tableId: parent.id,
    values: { title: literal('pending'), stage: literal('pending'), amount, region } });
const batch = (table, field, target, binding) => ({
    kind: 'update_record', tableId: table.id, values: { [field]: binding },
    filter: [{ field: target, op: 'eq', value: expr('vars.target') }],
});
const steps = {
    act_update: update({ amount: expr('vars.amount') }),
    act_cost: update({ cost: expr('vars.amount') }, child),
    act_stage: update({ stage: literal('approved') }),
    act_finish: update({ title: literal('done') }),
    act_secret: update({ internal: expr('vars.internal') }),
    act_lead: update({ internal: literal('lead-only') }),
    act_create: insert(expr('vars.amount'), expr('vars.region')),
    act_bulk: batch(parent, 'amount', 'region', expr('vars.amount')),
    act_bulk_cost: batch(child, 'cost', 'parent_id', expr('vars.amount')),
    act_bulk_stage: batch(parent, 'stage', 'region', expr('vars.stage')),
    act_bulk_finish: batch(parent, 'title', 'region', literal('done')),
    act_both: { kind: 'transaction', idempotencyKey: expr('vars.key'), steps: [
        insert(literal(2), expr('vars.region')), insert(expr('vars.amount'), expr('vars.region')),
    ] },
};
for (const key of ['update', 'cost', 'stage', 'finish']) {
    steps['act_tx_' + key] = { kind: 'transaction', steps: [steps['act_' + key]] };
}
const triggers = Object.keys(steps).map(actionId => ({
    id: 'trg_' + actionId, kind: 'schedule', actionId, schedule: { everyMinutes: 15 },
}));
const definition = {
    schemaVersion: 9, meta: { name: 'Test' }, theme: {}, homeScreenId: 'scr_main01',
    roles: [{ id: 'manager', name: 'Manager' }, { id: 'member', name: 'Member' }],
    screens: [{ id: 'scr_main01', name: 'Home', sections: [{
        id: 'sec_main01', children: Object.keys(steps).map((id, i) => ({
            id: 'cmp_action' + i, type: 'button', props: { label: 'Action ' + i }, onClick: id,
            ...(id === 'act_lead' ? { visibleToRoles: ['manager'] } : {}),
        })),
    }] }],
    actions: Object.fromEntries(Object.entries(steps).map(([id, step]) => [id, { kind: 'sequence', steps: [step] }])), triggers,
};

const task = (region, amount, extra = {}) => ({ title: 'pending', stage: 'pending', region, amount, ...extra });
function draft() {
    const schema = structuredClone(model);
    schema.tables[0].fields.push(
        { id: 'fld_stage', key: 'stage', name: 'Decision', type: 'text' },
        { id: 'fld_hidden', key: 'internal', name: 'Internal', type: 'text', access: { read: ['manager'], write: ['manager'] } },
        { id: 'fld_note0', key: 'note', name: 'Note', type: 'file', access: { read: ['manager'], write: ['manager'] } },
    );
    const data = (amount, title, stage, cost = 8) => ({
        [parent.id]: [{ id: 'p', ...task('r', amount, { title, stage }) }],
        [child.id]: [{ id: 'd', parent_id: 'p', cost }],
    });
    const pending = data(8, 'pending', 'pending');
    const done = data(8, 'done', 'pending');
    const approved = data(8, 'pending', 'approved');
    schema.businessRules = { active: [], draft: [
        totalWithTests,
        withTests(check, [null, pending], [null, data(-1, 'pending', 'pending')]),
        withTests(related, [null, pending], [null, data(8, 'pending', 'pending', 9)]),
        withTests(transition, [pending, done], [pending, done, 'member']),
        withTests({ ...approval, limit: 7, status: 'stage' }, [pending, approved], [pending, approved, 'member']),
    ] };
    return schema;
}

const records = (table = parent) => '/data/tables/' + table.id + '/records';
const record = (id, table) => records(table) + '/' + id;
const perform = (f, user, id, vars, status) => f.checked(user, 'POST', '/actions/' + id + '/step',
    { stepIndex: 0, kind: steps[id].kind, vars }, status);
const create = (f, user, values, table, status) => f.checked(user, 'POST', records(table), { values }, status);
const get = async (f, user, id, table) => (await f.checked(user, 'GET', record(id, table))).record;
const change = (f, user, id, values, status, table, expectedUpdatedAt) => f.checked(user, 'PATCH', record(id, table), { values, expectedUpdatedAt }, status);

let api;
before(async () => { api = await setup(); }, { timeout: 180_000 });
after(async () => { if (api) await api.close(); await close(); });

async function activeFixture(people) {
    const f = await newFixture(api, people, definition);
    const saved = await f.save(draft(), 0);
    const loaded = await f.schema();
    assert.equal(loaded.modelVersion, saved.version);
    const preview = await f.save(loaded.model, saved.version, { dryRun: true });
    assert.deepEqual(preview.rulePreview.conflicts, []);
    assert.equal(preview.rulePreview.tests.length, 10);
    for (const result of preview.rulePreview.tests) assert.equal(result.allowed, result.expected);
    const promoted = await f.save(loaded.model, saved.version, { activateBusinessRules: true });
    assert.equal(promoted.model.businessRules.active.length, 5);
    assert.equal(promoted.model.businessRules.activeVersion, promoted.version);
    assert.equal(promoted.model.businessRules.activatedBy, f.owner.id);
    await f.publish();
    return f;
}

test('published actions, rows, columns and files stay within their organisation and role', async t => {
    const f = await activeFixture(orgs[0]);
    const g = await activeFixture(orgs[1]);
    const a = await create(f, f.member, task('r', 5));
    const b = await create(g, g.member, task('r', 5, { title: 'south-only' }));
    assert.equal((await perform(f, f.manager, 'act_lead', { id: a.id })).ok, true);
    assert.equal((await get(f, f.manager, a.id)).internal, 'lead-only');
    assert.equal(Object.hasOwn(await get(f, f.member, a.id), 'internal'), false);
    await perform(f, f.member, 'act_lead', { id: a.id, role: 'manager' }, 403);
    assert.equal((await perform(f, f.member, 'act_secret', { id: a.id, internal: 'spoofed' })).ok, false);
    assert.equal((await get(f, f.manager, a.id)).internal, 'lead-only');
    for (const user of [g.member, g.manager]) {
        await perform(f, user, 'act_lead', { id: a.id }, 404);
        await f.checked(user, 'GET', record(a.id), undefined, 404);
    }
    assert.equal((await get(g, g.manager, b.id)).title, 'south-only');
    assert.ok((await perform(g, g.manager, 'act_lead', { id: b.id })).ok);
    await perform(g, g.member, 'act_lead', { id: b.id }, 403);
    await perform(g, f.manager, 'act_lead', { id: b.id }, 404);
    assert.equal((await get(g, g.manager, b.id)).internal, 'lead-only');
    const file = await require('../stores/studioAppDataStore').addAttachment(f.app.id, f.owner.id, {
        recordId: a.id, fieldKey: 'note', mimeType: 'text/plain', sha256: 'a'.repeat(64), size: 9, scanned: true,
    });
    let reads = 0;
    t.mock.method(require('../stores/storageStore'), 'streamFile', async () => {
        reads += 1;
        return { stream: Readable.from(['file-byte']), contentType: 'text/plain', contentLength: 9 };
    });
    const path = '/data/attachments/' + file.id;
    assert.equal((await f.request(f.manager, 'GET', path)).text, 'file-byte');
    for (const user of [f.member, g.member, g.manager]) {
        const response = await f.request(user, 'GET', path);
        assert.equal(response.status, 404);
        assert.ok(!response.text.includes('file-byte'));
    }
    await g.checked(g.manager, 'GET', path, undefined, 404);
    assert.equal(reads, 1);
});

const readAll = async (f, user) => (await f.checked(user, 'GET', records())).records;
async function exercise(f, mode, user, id, key, field, value, target, expected, table = parent) {
    const version = (await get(f, user, id, table)).updated_at;
    if (mode === 'api') {
        const out = await change(f, user, id, { [field]: value }, expected ? 422 : 200, table, version);
        assert.equal(out.success === true, !expected, JSON.stringify(out));
        if (expected) assert.ok(JSON.stringify(out).includes(expected.message), JSON.stringify(out));
        return;
    }
    const action = mode === 'bulk' && key === 'update' ? 'act_bulk' : ['act', mode, key].filter(Boolean).join('_');
    const out = await perform(f, user, action, { id, version, target, [field]: value, amount: value });
    assert.equal(out.ok, !expected, mode + ' ' + action + ': ' + JSON.stringify(out));
    if (expected) {
        assert.equal(out.code, 'business_rule');
        assert.ok(out.error.includes(expected.message), out.error);
        assert.ok(!JSON.stringify(out).includes('private'));
    }
}

for (const mode of ['api', '', 'tx', 'bulk']) {
    test((mode || 'step') + ' enforces all five saved rules against the complete data, with denied and allowed writes', async () => {
        const f = await activeFixture(orgs[0]);
        const { member, manager } = f;
        const { id } = await create(f, member, task('r', 8));
        const hidden = await create(f, manager, task('r', 2, { internal: 'private' }));
        const line = await create(f, member, { parent_id: id, cost: 6 }, child);
        const run = (...args) => exercise(f, mode, ...args);
        assert.deepEqual((await readAll(f, member)).map(r => r.id), [id]);
        assert.equal((await readAll(f, manager)).length, 2);
        await change(f, member, hidden.id, { amount: 0 }, 404);
        await run(member, id, 'update', 'amount', -1, 'r', check);
        await run(member, id, 'update', 'amount', 9, 'r', totalWithTests);
        await run(member, id, 'update', 'amount', 5, 'r', related);
        assert.equal((await get(f, member, id)).amount, 8);
        await run(member, id, 'update', 'amount', 7, 'r');
        assert.equal((await get(f, member, id)).amount, 7);
        await run(member, line.id, 'cost', 'cost', 8, id, related, child);
        await run(member, line.id, 'cost', 'cost', 7, id, null, child);
        assert.equal((await get(f, member, line.id, child)).cost, 7);
        await run(member, id, 'finish', 'title', 'done', 'r', transition);
        await run(manager, id, 'finish', 'title', 'done', 'r');
        assert.equal((await get(f, manager, id)).title, 'done');
        await run(member, id, 'stage', 'stage', 'approved', 'r', approval);
        // A bulk update cannot present a separate reviewed token for each parent.
        // It can release a record at the limit, but never manufacture an approval.
        if (mode === 'bulk') {
            await run(manager, id, 'stage', 'stage', 'approved', 'r', approval);
            await run(manager, id, 'stage', 'stage', 'released', 'r');
        } else {
            await run(manager, id, 'stage', 'stage', 'approved', 'r');
        }
        assert.equal((await get(f, manager, id)).stage, mode === 'bulk' ? 'released' : 'approved');
        await f.checked(member, 'DELETE', record(line.id, child), undefined, 403);
        await f.checked(manager, 'DELETE', record(line.id, child));
        assert.equal((await get(f, member, id)).stage, 'pending');
        await f.checked(manager, 'DELETE', record(id));
        assert.deepEqual((await readAll(f, manager)).map(r => r.id), [hidden.id]);
    });
}

/** Enter through the production trigger admission and runner. Queue scheduling
 * itself is outside this test. The next assertion reads the persisted run log. */
async function trigger(f, key, vars) {
    const { loadUnattendedContext } = require('../appStudio/triggers/unattendedIdentity.mts');
    const { triggerFingerprint } = require('../appStudio/triggers/triggerSpec.mts');
    const { startTriggerRun } = require('../appStudio/triggers/triggerRun.mts');
    const { _settled } = require('../appStudio/backgroundRun.mts');
    const { actionRunStore } = require('../stores/studioAppData/actionRuns.mts');
    const spec = triggers.find(t => t.actionId === key);
    const ready = await loadUnattendedContext({
        appId: f.app.id, ownerUserId: f.owner.id, triggerId: spec.id, fingerprint: triggerFingerprint(definition, spec),
    }, { hasAppStudio: async () => true });
    assert.ok(ready.ok, ready.error);
    const run = await startTriggerRun({ ...ready.input, scope: { vars } }, spec.id);
    assert.ok(run.ok, run.error);
    await _settled(run.jobId);
    const result = await actionRunStore().getRun(f.app.id, run.jobId);
    assert.equal(result.origin, 'trigger');
    return result;
}

test('a trigger and a user submission both roll back a dependent write, then commit exactly once', async () => {
    const f = await activeFixture(orgs[0]);
    const run = (region, amount) => ({ key: 'request-1', region, amount });
    const posted = amount => perform(f, f.member, 'act_both', run('form', amount));
    const automatic = amount => trigger(f, 'act_both', run('timer', amount));
    const rows = () => readAll(f, f.manager);
    for (const value of [-1, 9]) {
        assert.equal((await posted(value)).code, 'business_rule');
        const result = await automatic(value);
        assert.equal(result.errorCode, 'business_rule', JSON.stringify(result));
        assert.deepEqual(await rows(), []);
    }
    assert.ok((await posted(8)).ok);
    assert.equal((await automatic(8)).status, 'success');
    assert.equal((await posted(8)).code, 'transaction_duplicate');
    assert.equal((await automatic(8)).errorCode, 'transaction_duplicate');
    const all = await rows();
    assert.equal(all.length, 4);
    for (const group of ['form', 'timer']) assert.deepEqual(all.filter(r => r.region === group).map(r => r.amount).sort(), [2, 8]);
});

test('the unattended owner still needs the configured decision role and all related data', async () => {
    const f = await activeFixture(orgs[0]);
    const { id } = await create(f, f.member, task('r', 9));
    const detail = await create(f, f.member, { parent_id: id, cost: 8 }, child);
    const old = await get(f, f.manager, id);
    for (const step of ['act_finish', 'act_stage']) {
        const denied = await trigger(f, step, { id, version: old.updated_at });
        assert.equal(denied.errorCode, 'business_rule', JSON.stringify(denied));
    }
    const act = amount => trigger(f, 'act_cost', { id: detail.id, amount });
    assert.equal((await act(10)).errorCode, 'business_rule');
    assert.equal((await get(f, f.manager, detail.id, child)).cost, 8);
    assert.ok((await perform(f, f.manager, 'act_stage', { id, version: old.updated_at })).ok);
    assert.equal((await get(f, f.manager, id)).stage, 'approved');
    assert.equal((await act(9)).status, 'success');
    const fresh = await get(f, f.manager, id);
    assert.equal(fresh.stage, 'pending');
    assert.notEqual(fresh.updated_at, old.updated_at);
    const stale = await change(f, f.manager, id, { stage: 'approved' }, 409, parent, old.updated_at);
    assert.equal(stale.code, 'record_conflict');
    assert.equal((await get(f, f.manager, id)).stage, 'pending');
});

test('a saved AI proposal is inert until the owner checks it and activates that exact draft', async () => {
    const f = await activeFixture(orgs[0]);
    const before = await f.schema();
    const proposal = withTests({ ...totalWithTests, limit: 8 },
        [null, { [parent.id]: [{ id: 'a', amount: 8 }] }],
        [null, { [parent.id]: [{ id: 'a', amount: 9 }] }]);
    const author = require('../appStudio/builderTools/tools/app_business_rules');
    const result = await author.apply({
        appId: f.app.id, userId: f.owner.id, dataModel: before.model, dataModelVersion: before.modelVersion,
    }, { rule: proposal });
    assert.equal(result.readyForReview, true, JSON.stringify(result));
    const saved = await f.schema();
    assert.equal(saved.modelVersion, before.modelVersion + 1);
    assert.equal(saved.model.businessRules.active[0].limit, 10);
    assert.deepEqual(saved.model.businessRules.draft[0], proposal);
    const oldAction = () => perform(f, f.member, 'act_create', { region: 'isolated', amount: 9 });
    const initial = await oldAction();
    assert.equal(initial.ok, true);
    const { id } = initial.result;
    const activate = { model: saved.model, expectedVersion: saved.modelVersion, activateBusinessRules: true };
    for (const user of [f.manager, orgs[1].owner]) {
        const denied = await f.request(user, 'PUT', '/schema', activate);
        assert.ok([403, 404].includes(denied.status));
    }
    const preview = await f.save(saved.model, saved.modelVersion, { dryRun: true });
    assert.deepEqual(preview.rulePreview.conflicts, [{ ruleId: proposal.id, message: proposal.message }]);
    assert.ok(!JSON.stringify(preview.rulePreview).includes('isolated'));
    await f.checked(f.owner, 'PUT', '/schema', activate, 422);
    assert.equal((await f.schema()).modelVersion, saved.modelVersion);
    await f.checked(f.manager, 'DELETE', record(id));
    const accepted = await f.checked(f.owner, 'PUT', '/schema', activate);
    assert.equal(accepted.model.businessRules.active[0].limit, 8);
    assert.equal((await oldAction()).code, 'business_rule');
    assert.deepEqual(await readAll(f, f.manager), []);
});

test('create and delete enforce the same policy with no partial rows, even by a manager', async () => {
    const f = await activeFixture(orgs[0]);
    for (const values of [task('r', -1), task('r', 11), task('r', 1, { title: 'done' }), task('r', 2, { stage: 'approved' })]) {
        const bad = await create(f, f.manager, values, parent, 422);
        assert.equal(bad.code, 'business_rule');
    }
    assert.deepEqual(await readAll(f, f.manager), []);
    const { id } = await create(f, f.manager, task('r', 5));
    const add = (cost, status) => create(f, f.manager, { parent_id: id, cost }, child, status);
    assert.equal((await add(6, 422)).code, 'business_rule');
    const line = await add(5);
    const removed = await f.request(f.manager, 'DELETE', record(id));
    assert.ok([409, 422].includes(removed.status), JSON.stringify(removed.body));
    assert.equal((await get(f, f.manager, id)).amount, 5);
    assert.equal((await get(f, f.manager, line.id, child)).cost, 5);
    await f.checked(f.manager, 'DELETE', record(line.id, child));
    await f.checked(f.manager, 'DELETE', record(id));
    assert.deepEqual(await readAll(f, f.manager), []);
});
