'use strict';
/**
 * What else widens who reaches what, as lines of the check before publication (./reachInputs.mts):
 * each change asks an acknowledgement, and the same version on both sides asks nothing.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/reachInputs.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

require('./reachInputs.mts');
const { buildAccessContract, compareContracts, emptyContract, needsAck } = require('./accessContract.mts');
const { sampleDef, sampleModel, variant } = require('./goLive.testkit');

/** The codes of the lines that ask, comparing the sample app with its changed copy. */
function asked(change) {
    const base = variant();
    const v = variant(change);
    return compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(v.def, v.model)).filter(needsAck);
}
const codes = (lines) => [...new Set(lines.map((l) => l.code))].sort();

test('the same version asks nothing, built with every input', () => {
    assert.deepEqual(compareContracts(buildAccessContract(sampleDef(), sampleModel()), buildAccessContract(sampleDef(), sampleModel())), []);
});

test('a new or changed connection, and a mail hook, are lines', () => {
    const shop = { id: 'con_shop', kind: 'http', name: 'Shop', baseUrl: 'https://shop.example' };
    assert.deepEqual(codes(asked((_d, m) => { m.connectors = [shop]; })), ['connector_runnable']);
    const lines = asked((_d, m) => { m.connectors = [{ ...shop, onNewRecord: { actionId: 'act_intake' } }]; });
    assert.deepEqual(codes(lines), ['connector_runnable', 'mailbox_hook']);
    assert.match(lines.find((l) => l.code === 'connector_runnable').text, /“Shop”/);
});

test('a row rule replaced by another is a line', () => {
    const rule = (expr) => (_d, m) => { m.tables[0].access.rowFilters = { manager: { read: { kind: 'formula', expr } } }; };
    const base = variant(rule('row.status = "open"'));
    const wider = variant(rule('true or row.status = "open"'));
    const lines = compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(wider.def, wider.model)).filter(needsAck);
    assert.ok(lines.some((l) => l.code === 'row_rule_changed' && l.role === 'manager'), JSON.stringify(lines));
});

test('a fixed document in a viewer, a linked table, and what an action newly reaches are lines', () => {
    assert.ok(codes(asked((d) => { d.screens[1].sections[0].children.push({ id: 'doc_1', type: 'document_viewer', props: { source: { kind: 'static', value: 'doc_owner1' } } }); })).includes('document_reached'));
    assert.deepEqual(codes(asked((_d, m) => { m.tables[0].source = { kind: 'datatable', datatableId: 'dt_1', mode: 'read' }; })).filter((c) => c === 'linked_table'), ['linked_table']);
    const mail = (to) => (d) => { d.actions.act_intake.steps.push({ kind: 'send_email', to: { kind: 'static', value: to } }); };
    const base = variant(mail('a@x.example'));
    const more = variant((d, m) => { mail('a@x.example')(d, m); d.actions.act_intake.steps.push({ kind: 'send_email', to: { kind: 'static', value: 'b@x.example' } }); });
    const lines = compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(more.def, more.model)).filter(needsAck);
    assert.ok(lines.some((l) => l.code === 'action_reach' && /“b@x.example”/.test(l.text)), JSON.stringify(lines.map((l) => l.text)));
});

test('a part shown to more roles, a changed trigger and an app switch are lines', () => {
    const hidden = variant((d) => { d.screens[0].sections[0].children[0].visibleToRoles = ['manager']; });
    const shown = variant();
    const parts = compareContracts(buildAccessContract(hidden.def, hidden.model), buildAccessContract(shown.def, shown.model)).filter(needsAck);
    assert.ok(parts.some((l) => l.code === 'part_visible' && l.role === 'sales'), JSON.stringify(parts.map((l) => l.code)));
    assert.deepEqual(codes(asked((d) => { d.aiWebSearch = true; })), ['app_switch']);
});

test('a trigger armed in both versions that starts another action, or is of another kind, is a line', () => {
    const armed = (kind, actionId) => ({ ...emptyContract(), armedTriggers: [{ id: 'trg_1', kind, actionId }] });
    assert.deepEqual(codes(compareContracts(armed('schedule', 'act_a'), armed('schedule', 'act_b')).filter(needsAck)), ['trigger_changed']);
    assert.deepEqual(codes(compareContracts(armed('schedule', 'act_a'), armed('record', 'act_a')).filter(needsAck)), ['trigger_changed']);
    assert.deepEqual(compareContracts(armed('schedule', 'act_a'), armed('schedule', 'act_a')), []);
});

test('an approval asks new people by the keys the step stores; renaming a connection asks nothing; a trigger that watches another table is a line', () => {
    const approval = (users) => (d) => { d.actions.act_intake.steps.push({ kind: 'request_approval', approverUserIds: users, escalateToUserId: 'u_boss' }); };
    const base = variant(approval(['u_1']));
    const more = variant(approval(['u_1', 'u_2']));
    const lines = compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(more.def, more.model)).filter(needsAck);
    assert.ok(lines.some((l) => l.code === 'action_reach' && /“u_2”/.test(l.text)), JSON.stringify(lines.map((l) => l.text)));
    const shop = (name) => (_d, m) => { m.connectors = [{ id: 'con_shop', kind: 'http', name, baseUrl: 'https://shop.example' }]; };
    const named = variant(shop('Shop'));
    const renamed = variant(shop('Webshop'));
    assert.deepEqual(compareContracts(buildAccessContract(named.def, named.model), buildAccessContract(renamed.def, renamed.model)), []);
    const armed = (config) => ({ ...emptyContract(), armedTriggers: [{ id: 'trg_1', kind: 'record', actionId: 'act_a', config }] });
    assert.deepEqual(codes(compareContracts(armed('{"table":"orders"}'), armed('{"table":"people"}')).filter(needsAck)), ['trigger_changed']);
    assert.deepEqual(compareContracts(armed(undefined), armed('{"table":"people"}')), [], 'an older contract without the config asks nothing');
});
