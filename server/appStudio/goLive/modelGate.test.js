'use strict';

/**
 * The check of a data model save of a published app (goLive/modelGate.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/modelGate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkModelSave, liveReadsBroken, askForModelSecondPerson } = require('./modelGate.mts');
const { inBuilderCall, asConfirmed } = require('./saveScope.mts');
const { sampleDef, sampleModel, variant } = require('./goLive.testkit');

function deps(policy, o = {}) {
    const audits = [];
    const removed = [];
    return {
        audits, removed,
        getApp: async () => ({ id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: o.published !== false, publishedDefinition: sampleDef() }),
        appState: async () => ({ policy, baselineAt: null, preexisting: false }),
        orgMinimum: async () => null,
        listRemovedNames: async () => [],
        recordRemovedNames: async (_a, names) => { removed.push(...names); return names.length; },
        secondAcks: async () => o.second ?? [],
        audit: async (event, details) => { audits.push({ event, details }); },
    };
}

const withoutNote = () => variant((_d, m) => { m.tables[0].fields = m.tables[0].fields.filter((f) => f.key !== 'note'); }).model;
const save = (nextModel, goLive) => ({ appId: 'app_1', ownerId: 'owner', currentModel: sampleModel(), nextModel, goLive });
const reason = [{ kind: 'field', name: 'orders.note', reason: 'not needed' }];

test('removing a field the live version reads is refused under block, with the field and the change route', async () => {
    const refusal = await checkModelSave(save(withoutNote(), { acks: ['live_reads_field:orders.note'], reasons: reason }), deps('block'));
    assert.equal(refusal.status, 422);
    assert.equal(refusal.code, 'golive.blocked');
    assert.match(refusal.message, /Orders › note/);
    assert.match(refusal.message, /publish a version that no longer reads it/);
    assert.deepEqual(refusal.details.changeRoute.map((r) => [r.table, r.field]), [['orders', 'note']]);
    // The dialog names the field and the places that read it, never by an id.
    const [route] = refusal.details.changeRoute;
    assert.equal(route.fieldName, 'Orders › note');
    assert.deepEqual(route.where, ['Intake', 'Send']);
});

test('under warn it asks one acknowledgement of the owner, and then saves', async () => {
    const d = deps('warn');
    const asked = await checkModelSave(save(withoutNote(), { reasons: reason }), d);
    assert.equal(asked.code, 'golive.needs_ack');
    assert.deepEqual(asked.details.missingAcks, ['live_reads_field:orders.note']);
    assert.match(asked.message, /Orders › note/);
    assert.match(asked.message, /before this data model change is saved/, 'the sentence is about the save, not a publication');
    // One sentence with the number in it, singular for one: not a clause that ends in a colon and a count.
    assert.ok(asked.message.startsWith('1 change needs your acknowledgement before this data model change is saved. '));
    assert.equal(asked.details.sentenceMsg['key'], 'studio_golive.sentence_needs_ack_save_one');
    const pass = await checkModelSave(save(withoutNote(), { acks: ['live_reads_field:orders.note'], reasons: reason }), d);
    assert.equal(pass.ok, true);
    assert.deepEqual([d.audits.length, d.removed.length], [0, 0], 'nothing is kept before the save commits');
    await pass.after();
    assert.deepEqual(d.audits.at(-1).details.acks, { live_reads_field: 1 });
    assert.deepEqual(d.removed, reason);
});

test('a dropped field needs a reason; the AI, which sends nothing, gets the sentence as its error', async () => {
    const refusal = await checkModelSave(save(withoutNote()), deps('warn'));
    assert.equal(refusal.code, 'golive.needs_reason');
    assert.match(refusal.message, /give a reason/);
});

test('a removed table is one line that the table goes, not a line per role and right', async () => {
    const refusal = await checkModelSave(save(variant((_d, m) => { m.tables = []; }).model), deps('warn'));
    const codes = refusal.details.lines.map((l) => l.code);
    assert.equal(codes.filter((c) => c === 'name_removed').length, 1);
    assert.deepEqual(codes.filter((c) => c.startsWith('table_') || c.startsWith('column_')), [], 'the roles losing the table are said by the line that it goes');
});

test('under off, on an unpublished app and on an additive save nothing is asked', async () => {
    assert.equal(await checkModelSave(save(withoutNote()), deps('warn', { published: false })), null);
    assert.equal(await checkModelSave({ ...save(withoutNote()), additiveOnly: true }, deps('warn')), null);
    const off = deps(null);
    off.getApp = async () => ({ id: 'app_1', userId: 'owner', organizationId: null, sharedGroups: [], isPublished: true, publishedDefinition: sampleDef() });
    assert.equal(await checkModelSave(save(withoutNote()), off), null);
});

test('a type change of a field the live version reads is refused under block with the change route; under warn it asks an acknowledgement', async () => {
    const changed = variant((_d, m) => { m.tables[0].fields[1].type = 'text'; }).model;
    const live = liveReadsBroken(sampleDef(), sampleModel(), changed);
    assert.deepEqual(live.map((r) => [r.table, r.field, r.change, r.from, r.to, r.screens.join()]), [['orders', 'amount', 'typeChanged', 'number', 'text', 'scr_orders']]);
    const refusal = await checkModelSave(save(changed, { acks: ['live_field_type:orders.amount'] }), deps('block'));
    assert.equal(refusal.code, 'golive.blocked');
    assert.match(refusal.message, /Change it safely instead/);
    const amount = sampleModel().tables[0].fields[1];
    assert.deepEqual(refusal.details.changeRoute, [{
        kind: 'change_field', table: 'orders', field: 'amount', tableId: sampleModel().tables[0].id, fieldId: amount.id, screens: ['scr_orders'], actions: live[0].actions, to: 'text',
        fieldName: 'Orders › amount', where: ['Orders'],
    }]);
    const warned = await checkModelSave(save(changed), deps('warn'));
    assert.deepEqual(warned.details.missingAcks, ['live_field_type:orders.amount']);
    assert.equal((await checkModelSave(save(changed, { acks: ['live_field_type:orders.amount'] }), deps('warn'))).ok, true);
});

test('"Put the values back" of a point of cleared values asks nothing under warn and block; the point decides, not the caller', async () => {
    const amount = sampleModel().tables[0].fields[1];
    const tableId = sampleModel().tables[0].id;
    const back = variant((_d, m) => { m.tables[0].fields[1].type = 'text'; }).model;
    const ask = { pointId: 'rp_1', tableId, fieldId: amount.id };
    const withPoint = (policy, kept) => ({ ...deps(policy), pointField: async (_app, a) => (a.pointId === 'rp_1' && a.fieldId === amount.id ? kept : null) });
    const cleared = { ...amount, type: 'text', clearedTo: 'number' };
    for (const policy of ['warn', 'block']) {
        assert.equal(await checkModelSave({ ...save(back, { acks: [], reasons: [] }), restore: [ask] }, withPoint(policy, cleared)), null, policy);
        // Without the point, with a point of another type change or of a removed field, it is a type change like any other.
        assert.equal((await checkModelSave({ ...save(back, { acks: [], reasons: [] }), restore: [ask] }, withPoint(policy, null))).ok, undefined, `${policy}: no point`);
        assert.equal((await checkModelSave({ ...save(back, { acks: [], reasons: [] }), restore: [ask] }, withPoint(policy, { ...cleared, clearedTo: 'date' }))).ok, undefined, `${policy}: another change`);
        assert.equal((await checkModelSave({ ...save(back, { acks: [], reasons: [] }), restore: [ask] }, withPoint(policy, { ...amount, type: 'text' }))).ok, undefined, `${policy}: a removed field`);
        const other = variant((_d, m) => { m.tables[0].fields[1].type = 'date'; }).model;
        assert.equal((await checkModelSave({ ...save(other, { acks: [], reasons: [] }), restore: [ask] }, withPoint(policy, cleared))).ok, undefined, `${policy}: another type than the point kept`);
    }
});

test('a field the live version reads that becomes required or unique counts as a change of it', () => {
    const required = variant((_d, m) => { m.tables[0].fields[1].required = true; }).model;
    assert.deepEqual(liveReadsBroken(sampleDef(), sampleModel(), required).map((r) => [r.field, r.change, r.rule]), [['amount', 'ruleChanged', 'required']]);
});

test('a wider table under block asks a second person', async () => {
    const changed = variant((_d, m) => { m.tables[0].access.roles.sales.read = 'all'; }).model;
    const refusal = await checkModelSave(save(changed), deps('block'));
    assert.equal(refusal.code, 'golive.needs_second_person');
    assert.deepEqual(refusal.details.missingAcks, ['table_wider:sales:orders.read']);
    assert.equal((await checkModelSave(save(changed), deps('block', { second: ['table_wider:sales:orders.read'] }))).ok, true);
});

const withTable = () => variant((_d, m) => { m.tables.push({ id: 'tbl_notes', key: 'notes', name: 'Notes', fields: [{ id: 'fld_text', key: 'text', type: 'text' }], access: { default: 'role', roles: { sales: { read: 'all', create: true, update: 'all', delete: 'all' } } } }); }).model;

test('a new table nobody answers for (MCP) is refused for the save, naming where a person confirms it', async () => {
    const refusal = await checkModelSave(save(withTable()), deps('warn'));
    assert.equal(refusal.code, 'golive.needs_ack');
    assert.match(refusal.message, /before this data model change is saved/);
    assert.match(refusal.message, /Only a person can confirm this, in the app editor/);
});

test('the builder keeps the refusal for its card, and the confirmed call saves with the keys the card listed', async () => {
    const d = deps('warn');
    const { value, refusal } = await inBuilderCall(() => checkModelSave(save(withTable()), d));
    assert.equal(value.code, 'golive.needs_ack');
    assert.doesNotMatch(value.message, /Only a person/, 'the builder asks the user itself');
    assert.deepEqual(refusal.missingAcks, value.details.missingAcks);
    assert.ok(refusal.missingAcks.length > 0);
    const pass = await asConfirmed('owner', refusal.missingAcks, () => checkModelSave(save(withTable()), d));
    assert.equal(pass.ok, true);
    await pass.after();
    assert.equal(d.audits.at(-1).event, 'studio_app_golive_model_save');
});

test('under block a second person approves this model change for the same live app and audience', async () => {
    const changed = variant((_d, m) => { m.tables[0].access.roles.sales.read = 'all'; }).model;
    const refusal = await checkModelSave(save(changed, { acks: [] }), deps('block'));
    const { subject } = refusal.details;
    const asked = [];
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: sampleDef() };
    const ask = async (_app, actorId, req) => { asked.push({ actorId, ...req }); return { ok: true, approvalId: 'apr_1', approvers: 1 }; };
    const out = await askForModelSecondPerson({ app, actorId: 'owner', currentModel: sampleModel(), nextModel: changed, keys: refusal.details.missingAcks }, deps('block'), ask);
    assert.equal(out.ok, true);
    assert.deepEqual(asked.map((a) => [a.subject, a.keys]), [[subject, ['table_wider:sales:orders.read']]]);
    const d = deps('block');
    d.secondAcks = async (_, current) => current === subject ? asked[0].keys : [];
    assert.equal((await checkModelSave(save(changed, {}), d)).ok, true);
    assert.equal((await checkModelSave({ ...save(changed, {}), currentModel: { ...sampleModel(), modelVersion: 2 } }, d)).code, 'golive.needs_second_person');
    d.getApp = async () => ({ ...app, sharedGroups: ['g1'] });
    assert.equal((await checkModelSave(save(changed, {}), d)).code, 'golive.needs_second_person');
    const none = await askForModelSecondPerson({ app, actorId: 'owner', currentModel: sampleModel(), nextModel: sampleModel(), keys: ['table_wider:sales:orders.read'] }, deps('block'), ask);
    assert.equal(none.code, 'golive.nothing_to_ask');
});

test('under block a save of measures and recipes on a live app needs no acknowledgement: the publication asks for it', async () => {
    const changed = variant((_d, m) => {
        m.measures = [{ id: 'msr_rev', key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' } }];
        m.tables[0].recipe = { steps: [] };
    }).model;
    const out = await checkModelSave(save(changed), deps('block'));
    assert.ok(out === null || out.ok === true, 'the save goes on');
});
