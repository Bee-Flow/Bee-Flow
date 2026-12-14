'use strict';
/**
 * The data model object by object, and its history (routes/studioApps/modelParts.mts,
 * usecases/studioApps/saveModelParts.mts): two builders change two tables at the same time without
 * losing either change, one table twice is a 409; a builder's change of a table's source or of the
 * access settings, or a table it removes, waits for the owner; every save is in the history, and the
 * owner puts a version back, which is audited and asks for a confirmation when it drops a field. Real routers behind their real gates over PGlite, the per-app Postgres engine.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/modelParts.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useBuilderOrg, OWNER, BUILDER, BUILDER_TWO } = require('../../testUtils/studioAppBuilders');

const org = useBuilderOrg();
let appId = '';
/** @type {ReturnType<typeof org.serve>} */
let api;

const fields = (prefix) => [{ id: `fld_${prefix}1`, key: 'title', type: 'text' }, { id: `fld_${prefix}2`, key: 'amount', type: 'number', subtype: 'integer' }];
const access = { default: 'none', roles: { manager: { read: 'all', create: true, update: 'all', delete: 'all' }, member: { read: 'own', create: true, update: 'own', delete: 'none' } }, rowFilters: {} };
const table = (id, key, name) => ({ id, key, name, fields: fields(key.slice(0, 3)), access });
const MODEL = {
    modelVersion: 1, roles: [{ key: 'manager' }, { key: 'member' }], roleMapping: { default: 'member', byGroup: {} },
    tables: [table('tbl_orders', 'orders', 'Orders'), table('tbl_people', 'people', 'People')],
};

const parts = (user) => api.call('GET', `/api/studio-apps/${appId}/data-model/parts`, { user });
/** The time a change was last added to, as the owner's list shows it: what a decision names. */
const seenOf = async (id) => (await api.call('GET', `/api/studio-apps/${appId}/pending-changes?status=all`, { user: OWNER })).body.changes.find((c) => c.id === id)?.updatedAt;
const save = (user, saves) => api.call('PUT', `/api/studio-apps/${appId}/data-model/parts`, { user, body: { saves } });

before(async () => {
    appId = await org.setup();
    const dataStore = require('../../stores/studioAppDataStore');
    await dataStore.initDB();
    const first = await dataStore.saveDataModel(appId, OWNER.id, MODEL);
    assert.ok(first.ok, JSON.stringify(first));
    const both = require('express').Router();
    both.use(require('../studioApps'));
    both.use(require('../studioAppData'));
    api = org.serve(both);
    for (const who of [BUILDER, BUILDER_TWO]) {
        const added = await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: who.id } });
        assert.equal(added.status, 201, added.text);
    }
}, { timeout: 120_000 });
after(() => org.close());

test('two builders change two tables at the same time without loss; one table twice is a 409', async () => {
    const start = await parts(BUILDER);
    assert.equal(start.status, 200, start.text);
    assert.equal(start.body.role, 'builder');
    const [o, p] = ['model:table:tbl_orders', 'model:table:tbl_people'];
    const model = start.body.model;
    const orders = model.tables.find((t) => t.id === 'tbl_orders');
    const people = model.tables.find((t) => t.id === 'tbl_people');
    const [one, two] = await Promise.all([
        save(BUILDER, [{ part: o, baseRevision: start.body.parts[o].revision, content: { ...orders, name: 'Sales orders' } }]),
        save(BUILDER_TWO, [{ part: p, baseRevision: start.body.parts[p].revision, content: { ...people, fields: [...people.fields, { id: 'fld_peo3', key: 'phone', type: 'text' }] } }]),
    ]);
    assert.equal(one.status, 200, one.text);
    assert.equal(two.status, 200, two.text);
    const now = (await parts(OWNER)).body;
    assert.equal(now.model.tables.find((t) => t.id === 'tbl_orders').name, 'Sales orders');
    assert.ok(now.model.tables.find((t) => t.id === 'tbl_people').fields.some((f) => f.key === 'phone'));
    assert.equal(now.parts[o].by, BUILDER.id);
    assert.equal(now.parts[p].by, BUILDER_TWO.id);

    const late = await save(BUILDER_TWO, [{ part: o, baseRevision: start.body.parts[o].revision, content: { ...orders, name: 'Late' } }]);
    assert.equal(late.status, 409);
    assert.equal(late.body.conflicts[0].content.name, 'Sales orders');
});

test('a builder who changes a source or the access settings gets a pending change only the owner confirms', async () => {
    const start = await parts(BUILDER);
    const orders = start.body.model.tables.find((t) => t.id === 'tbl_orders');
    const accessNow = { roles: start.body.model.roles, roleMapping: start.body.model.roleMapping };
    const out = await save(BUILDER, [
        { part: 'model:table:tbl_orders', baseRevision: start.body.parts['model:table:tbl_orders'].revision, content: { ...orders, source: { kind: 'connector', connectorId: 'con_shop' } } },
        { part: 'model:access', baseRevision: start.body.parts['model:access'].revision, content: { ...accessNow, roles: [...accessNow.roles, { key: 'auditor' }] } },
    ]);
    assert.equal(out.status, 200, out.text);
    assert.deepEqual(out.body.saved, []);
    assert.deepEqual(out.body.held.map((h) => h.part).sort(), ['model:access', 'model:table:tbl_orders']);
    assert.match(out.body.held.find((h) => h.part === 'model:table:tbl_orders').reasons[0], /source/);

    const pending = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes;
    const roles = pending.find((c) => c.part === 'model:access');
    assert.equal((await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${roles.id}/confirm`, { user: BUILDER, body: { seen: roles.updatedAt } })).status, 403);
    const confirmed = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${roles.id}/confirm`, { user: OWNER, body: { seen: roles.updatedAt } });
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.ok((await parts(OWNER)).body.model.roles.some((r) => r.key === 'auditor'));
    const source = pending.find((c) => c.part === 'model:table:tbl_orders');
    assert.equal((await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${source.id}/reject`, { user: OWNER, body: { seen: source.updatedAt } })).status, 200);
    assert.equal((await parts(OWNER)).body.model.tables.find((t) => t.id === 'tbl_orders').source, undefined);

    const now = await parts(BUILDER);
    const drop = await save(BUILDER, [{ part: 'model:table:tbl_people', baseRevision: now.body.parts['model:table:tbl_people'].revision, content: null }]);
    assert.equal(drop.status, 200, drop.text);
    assert.match(drop.body.held[0].reasons[0], /removed, with every row/);
    assert.ok((await parts(OWNER)).body.model.tables.some((t) => t.id === 'tbl_people'), 'the table and its rows stay until the owner confirms');
});

test('every save is in the history, and the owner puts a version back: the restore is audited', async () => {
    const list = await api.call('GET', `/api/studio-apps/${appId}/data-model/versions`, { user: BUILDER });
    assert.equal(list.status, 200, list.text);
    const versions = list.body.versions;
    assert.ok(versions.length >= 4, JSON.stringify(versions));
    assert.match(versions.find((v) => v.createdBy === BUILDER.id).summary, /Table Sales orders changed/);
    const first = versions[versions.length - 1];
    const one = await api.call('GET', `/api/studio-apps/${appId}/data-model/versions/${first.version}`, { user: BUILDER });
    assert.equal(one.body.version.model.tables[0].name, 'Orders');

    const restore = `/api/studio-apps/${appId}/data-model/versions/${first.version}/restore`;
    assert.equal((await api.call('POST', restore, { user: BUILDER })).status, 403);
    const unconfirmed = await api.call('POST', restore, { user: OWNER });
    assert.equal(unconfirmed.status, 409, 'the first version has no phone field: putting it back drops one');
    assert.equal(unconfirmed.body.code, 'restore_drops_data');
    assert.deepEqual(unconfirmed.body.drops, { tables: [], fields: ['People.phone'] });
    assert.ok((await parts(OWNER)).body.model.tables.find((t) => t.id === 'tbl_people').fields.some((f) => f.key === 'phone'), 'nothing was dropped');
    const restored = await api.call('POST', restore, { user: OWNER, body: { confirmDrops: true } });
    assert.equal(restored.status, 200, restored.text);
    const now = (await parts(OWNER)).body.model;
    assert.equal(now.tables.find((t) => t.id === 'tbl_orders').name, 'Orders');
    assert.ok(!now.roles.some((r) => r.key === 'auditor'));

    const after = (await api.call('GET', `/api/studio-apps/${appId}/data-model/versions`, { user: OWNER })).body.versions;
    assert.equal(after[0].restoredFrom, first.version);
    assert.equal(after[0].summary, `Version ${first.version} put back`);
    const { run } = require('../../db');
    const { rows } = await run(`SELECT new_values FROM access_audit_log WHERE target_id = $1 AND action = 'studio_app_data_model_restored'`, [appId]);
    assert.equal(rows.length, 1);
    const details = typeof rows[0].new_values === 'string' ? JSON.parse(rows[0].new_values) : rows[0].new_values;
    assert.equal(details.fromVersion, first.version);
});

test('two builders change two recipes at the same time without loss; each waits for the owner, who decides what loaded raw data a recipe reads', async () => {
    // The recipe language of model tables (core/dataEngine/recipeSteps/types.mts): every recipe starts from a raw table.
    const recipe = (min) => ({ steps: [{ from: 'tbl_raw001' }, { filter: { filters: [{ field: 'amount', op: 'gt', value: min }] } }] });
    const [ro, rp] = ['model:recipe:tbl_orders', 'model:recipe:tbl_people'];
    const [one, two] = await Promise.all([
        save(BUILDER, [{ part: ro, baseRevision: 0, content: recipe(0) }]),
        save(BUILDER_TWO, [{ part: rp, baseRevision: 0, content: recipe(10) }]),
    ]);
    assert.equal(one.status, 200, one.text);
    assert.equal(two.status, 200, two.text);
    for (const out of [one, two]) {
        assert.deepEqual(out.body.saved, []);
        assert.match(out.body.held[0].reasons[0], /reads loaded raw data/);
    }
    assert.notEqual(one.body.held[0].changeId, two.body.held[0].changeId, 'two changes, neither lost');
    const now = (await parts(OWNER)).body;
    assert.equal(now.model.tables.find((t) => t.id === 'tbl_orders').recipe, undefined, 'nothing is saved before the owner decides');

    const code = await save(BUILDER, [{ part: ro, baseRevision: 0, content: { steps: [{ from: 'tbl_raw001' }, { rowStep: { code: 'return row' } }] } }]);
    assert.equal(code.status, 200, code.text);
    assert.deepEqual(code.body.saved, []);
    assert.match(code.body.held[0].reasons[0], /step with code/);
    const orphan = await save(BUILDER, [{ part: 'model:recipe:tbl_nothere1', baseRevision: 0, content: recipe(1) }]);
    assert.equal(orphan.status, 400, orphan.text);
    // The owner turns all three down: nothing of them waits for the tests that follow.
    for (const out of [one, two, code]) {
        const id = out.body.held[0].changeId;
        const rejected = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${id}/reject`, { user: OWNER, body: { seen: await seenOf(id) } });
        assert.ok([200, 404, 409].includes(rejected.status), rejected.text);
    }
});

test('what the check of the live app would ask waits for the owner, who answers it where they confirm', async (t) => {
    const gate = require('../../stores/studioAppData/modelSaveGate');
    const heard = [];
    gate.setModelSaveGate(async (input) => {
        heard.push(input.goLive);
        return input.goLive.acks.includes('k1') ? null : {
            status: 409, code: 'golive.needs_ack', message: 'One change needs your acknowledgement.',
            details: { missingAcks: ['k1'], lines: [{ key: 'k1', code: 'live_reads_field', need: 'ack', text: 'The live app reads this field.', msg: { key: 'studio_golive.x' } }] },
        };
    });
    t.after(() => gate.setModelSaveGate(null));
    const now = (await parts(BUILDER)).body;
    const people = now.model.tables.find((x) => x.id === 'tbl_people');
    const part = 'model:table:tbl_people';
    // The builder's own acknowledgement does not count: the weaker role does not get the shorter route.
    const out = await api.call('PUT', `/api/studio-apps/${appId}/data-model/parts`, { user: BUILDER, body: { saves: [{ part, baseRevision: now.parts[part].revision, content: { ...people, name: 'Contacts' } }], goLiveAcks: ['k1'] } });
    assert.equal(out.status, 200, out.text);
    assert.deepEqual(out.body.saved, []);
    assert.deepEqual([out.body.held[0].reasons, out.body.held[0].reasonMsgs], [['The live app reads this field.'], [{ key: 'studio_golive.x' }]]);
    assert.notEqual((await parts(OWNER)).body.model.tables.find((x) => x.id === 'tbl_people').name, 'Contacts', 'nothing is saved before the owner answers');

    const change = out.body.held[0].changeId;
    const confirm = async (body) => api.call('POST', `/api/studio-apps/${appId}/pending-changes/${change}/confirm`, { user: OWNER, body: { seen: await seenOf(change), ...body } });
    const refused = await confirm({});
    assert.equal(refused.status, 409, refused.text);
    assert.deepEqual([refused.body.code, refused.body.goLive.missingAcks], ['golive.needs_ack', ['k1']], 'the refusal names what the owner answers');
    const confirmed = await confirm({ goLiveAcks: ['k1'] });
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.equal((await parts(OWNER)).body.model.tables.find((x) => x.id === 'tbl_people').name, 'Contacts');
    assert.deepEqual(heard.filter((g) => g.acks.length).map((g) => [g.actorId, g.acks]), [[OWNER.id, ['k1']]], 'only the owner acknowledged');
});

test('a held type change the check asks about AND whose values do not fit is confirmed with both answers', async (t) => {
    const gate = require('../../stores/studioAppData/modelSaveGate');
    gate.setModelSaveGate(async (input) => (input.goLive.acks.includes('k1') ? null : {
        status: 409, code: 'golive.needs_ack', message: 'One change needs your acknowledgement.',
        details: { missingAcks: ['k1'], lines: [{ key: 'k1', code: 'live_reads_field', need: 'ack', text: 'The live app reads this field.' }] },
    }));
    t.after(() => gate.setModelSaveGate(null));
    const row = await api.call('POST', `/api/studio-apps/${appId}/data/tables/tbl_orders/records`, { user: OWNER, body: { values: { title: 'not a number' } } });
    assert.ok([200, 201].includes(row.status), row.text);
    const now = (await parts(BUILDER)).body;
    const orders = now.model.tables.find((x) => x.id === 'tbl_orders');
    const part = 'model:table:tbl_orders';
    const isTitle = (field) => field['key'] === 'title';
    const content = { ...orders, fields: orders.fields.map((field) => (isTitle(field) ? { ...field, type: 'number' } : field)) };
    const held = await save(BUILDER, [{ part, baseRevision: now.parts[part].revision, content }]);
    assert.equal(held.status, 200, held.text);
    const change = held.body.held[0].changeId;
    const confirm = async (body) => api.call('POST', `/api/studio-apps/${appId}/pending-changes/${change}/confirm`, { user: OWNER, body: { seen: await seenOf(change), ...body } });
    const asked = await confirm({});
    assert.equal(asked.body.code, 'golive.needs_ack', asked.text);
    assert.ok(asked.body.model?.tables, 'the refusal carries the model the check judged, for a request to a second person');
    assert.equal((await confirm({ goLiveAcks: ['k1'] })).body.code, 'conversion_refused');
    assert.equal((await confirm({ onUnconvertible: 'clear' })).body.code, 'golive.needs_ack');
    const both = await confirm({ goLiveAcks: ['k1'], onUnconvertible: 'clear' });
    assert.equal(both.status, 200, both.text);
    assert.equal((await parts(OWNER)).body.model.tables.find((x) => x.id === 'tbl_orders').fields.find(isTitle).type, 'number');
});

test('a builder who keeps saving a held change renews it; a change that cannot join it waits next to it, and both are told', async () => {
    const notifications = require('../../stores/notificationStore');
    const heldNotices = async () => (await notifications.getNotifications(OWNER.id)).filter((n) => String(n.link || '').endsWith('/builders')).length;
    const before = await heldNotices();
    const now = (await parts(BUILDER)).body;
    const part = 'model:recipe:tbl_people';
    const base = now.parts[part]?.revision ?? 0;
    const hold = async (code) => {
        const out = await save(BUILDER, [{ part, baseRevision: base, content: { steps: [{ kind: 'code', code }] } }]);
        assert.equal(out.status, 200, out.text);
        assert.equal(out.body.held.length, 1, out.text);
    };
    const waiting = async () => (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.filter((c) => c.part === part);
    await hold('return row');
    await hold('return row');
    assert.equal((await waiting()).length, 1, 'an autosave of the same change adds no card');
    assert.equal(await heldNotices(), before + 1, 'the owner is told once');
    // Steps without an id: which step is which cannot be told, so the two are not made one change.
    await hold('return { ...row }');
    const both = (await waiting()).map((c) => c.content.steps[0].code).sort();
    assert.deepEqual(both, ['return row', 'return { ...row }'], 'neither is lost');
    assert.equal(await heldNotices(), before + 2);
});

test('a second held change of one table joins the first: both wait, both are said, and the owner confirms both', async (t) => {
    const gate = require('../../stores/studioAppData/modelSaveGate');
    // The check of the live app asks about a type change, as it does on a published app.
    gate.setModelSaveGate(async (input) => (input.goLive.acks.includes('type') ? null : {
        status: 409, code: 'golive.needs_ack', message: 'One change needs your acknowledgement.',
        details: { missingAcks: ['type'], lines: [{ key: 'type', code: 'type_changed', need: 'ack', text: 'Field amount gets another type.' }] },
    }));
    t.after(() => gate.setModelSaveGate(null));
    const part = 'model:table:tbl_people';
    // Changes of this table an earlier test left waiting on an older version stay as they are.
    const waitingNow = async () => (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.filter((c) => c.part === part);
    const earlier = new Set((await waitingNow()).map((c) => c.id));
    const start = (await parts(BUILDER)).body;
    const people = start.model.tables.find((x) => x.id === 'tbl_people');
    const base = start.parts[part].revision;
    const typed = await save(BUILDER, [{ part, baseRevision: base, content: { ...people, fields: people.fields.map((f) => (f.key === 'amount' ? { ...f, type: 'text', subtype: undefined } : f)) } }]);
    assert.equal(typed.status, 200, typed.text);
    assert.equal(typed.body.held.length, 1, typed.text);
    const first = (await waitingNow()).find((c) => !earlier.has(c.id));

    // The builder still sees the table as it is stored, and removes another field from it.
    const shown = (await parts(BUILDER)).body.model.tables.find((x) => x.id === 'tbl_people');
    const removed = await save(BUILDER, [{ part, baseRevision: base, content: { ...shown, fields: shown.fields.filter((f) => f.key !== 'title') } }]);
    assert.equal(removed.status, 200, removed.text);
    assert.equal(removed.body.held[0].joined, true, 'the save says it joined the change that waits');

    const waiting = (await waitingNow()).filter((c) => !earlier.has(c.id));
    assert.equal(waiting.length, 1, 'one waiting change for the table');
    const [change] = waiting;
    assert.equal(change.id, first.id);
    assert.ok(change.reasons.some((r) => /loses the field title/.test(r)), change.reasons.join(' | '));
    assert.ok(change.reasons.includes('Field amount gets another type.'), change.reasons.join(' | '));
    assert.ok(Date.parse(change.updatedAt) >= Date.parse(first.updatedAt), 'the time is that of the last save');
    assert.equal(change.content.fields.find((f) => f.key === 'amount').type, 'text', 'the first change is still in it');
    assert.ok(!change.content.fields.some((f) => f.key === 'title'), 'and so is the second');

    const confirmed = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${change.id}/confirm`, { user: OWNER, body: { goLiveAcks: ['type'], seen: change.updatedAt } });
    assert.equal(confirmed.status, 200, confirmed.text);
    const now = (await parts(OWNER)).body.model.tables.find((x) => x.id === 'tbl_people');
    assert.equal(now.fields.find((f) => f.key === 'amount').type, 'text');
    assert.ok(!now.fields.some((f) => f.key === 'title'));
});

test('an edit of a table whose removal waits does not take the removal back: both stay in the owner\'s list', async () => {
    const part = 'model:table:tbl_orders';
    const start = (await parts(BUILDER)).body;
    const base = start.parts[part].revision;
    const removal = await save(BUILDER, [{ part, baseRevision: base, content: null }]);
    assert.equal(removal.body.held.length, 1, removal.text);
    // The designer still shows the stored table; the builder renames it.
    const orders = (await parts(BUILDER)).body.model.tables.find((x) => x.id === 'tbl_orders');
    const edit = await save(BUILDER, [{ part, baseRevision: base, content: { ...orders, name: 'Purchase orders' } }]);
    assert.equal(edit.status, 200, edit.text);
    assert.ok(!(edit.body.held ?? []).some((h) => h.joined), 'nothing says it joined the removal');
    const waiting = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.filter((c) => c.part === part);
    assert.ok(waiting.some((c) => c.id === removal.body.held[0].changeId && c.content === null), 'the removal still waits for the owner');
});

test('a later save of a table whose type change waits to clear values keeps that reason, without the answer again', async () => {
    const part = 'model:table:tbl_people';
    const row = await api.call('POST', `/api/studio-apps/${appId}/data/tables/tbl_people/records`, { user: OWNER, body: { values: { amount: 'not a number' } } });
    assert.ok([200, 201].includes(row.status), row.text);
    const start = (await parts(BUILDER)).body;
    const people = start.model.tables.find((x) => x.id === 'tbl_people');
    const base = start.parts[part].revision;
    const toNumber = { ...people, fields: people.fields.map((f) => (f.key === 'amount' ? { ...f, type: 'number' } : f)) };
    const typed = await api.call('PUT', `/api/studio-apps/${appId}/data-model/parts`, { user: BUILDER, body: { saves: [{ part, baseRevision: base, content: toNumber }], onUnconvertible: 'clear' } });
    assert.equal(typed.status, 200, typed.text);
    assert.match(typed.body.held[0].reasons.join(' '), /cleared/);
    // An unrelated change of the same table, with no answer about values this time.
    const renamed = await save(BUILDER, [{ part, baseRevision: base, content: { ...people, name: 'Persons' } }]);
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.body.held[0].joined, true, renamed.text);
    assert.match(renamed.body.held[0].reasons.join(' '), /cleared/, 'the reason stays while the type still changes');
    assert.equal((await parts(OWNER)).body.model.tables.find((x) => x.id === 'tbl_people').fields.find((f) => f.key === 'amount').type, 'text', 'nothing was applied');
});

test('authors=publication adds who changed each object since the live publication (none before one)', async () => {
    const read = await api.call('GET', `/api/studio-apps/${appId}/data-model/parts?authors=publication`, { user: BUILDER });
    assert.equal(read.status, 200, read.text);
    assert.deepEqual(read.body.authors, {});
    assert.equal((await api.call('GET', `/api/studio-apps/${appId}/data-model/parts?authors=everyone`, { user: BUILDER })).status, 400);
});
