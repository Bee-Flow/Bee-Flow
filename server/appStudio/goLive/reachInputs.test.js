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

test('a database source or a push source is a line when it is new, and a changed host or table of a database source is another', () => {
    const database = { engine: 'postgres', connection: '11111111-2222-3333-4444-555555555555', server: 'db.example.test', schema: 'public', relation: 'orders', columns: ['id'] };
    const db = { id: 'con_db', kind: 'database', name: 'Orders database', database, load: { target: 'tbl_raw', strategy: 'full', key: ['id'] } };
    const push = { id: 'con_push', kind: 'push', name: 'Pushed orders', load: { target: 'tbl_raw', strategy: 'push', key: ['id'], version: { field: 'v', kind: 'number' } } };
    assert.deepEqual(codes(asked((_d, m) => { m.connectors = [db]; })), ['connector_runnable'], 'a new database source');
    assert.deepEqual(codes(asked((_d, m) => { m.connectors = [push]; })), ['connector_runnable'], 'a new push source');
    const changed = (database2) => variant((_d, m) => { m.connectors = [{ ...db, database: database2 }]; });
    const before = variant((_d, m) => { m.connectors = [db]; });
    const lines = (database2) => compareContracts(buildAccessContract(before.def, before.model), buildAccessContract(changed(database2).def, changed(database2).model)).filter(needsAck);
    assert.deepEqual(codes(lines({ ...database, server: 'other.example.test' })), ['connector_runnable'], 'a changed host');
    assert.deepEqual(codes(lines({ ...database, relation: 'customers' })), ['connector_runnable'], 'a changed table');
    assert.deepEqual(codes(lines({ ...database, schema: 'private' })), ['connector_runnable'], 'a changed schema');
    assert.deepEqual(lines(database), [], 'the same source asks nothing');
    // The freshness goal changes how soon a late table is told, never what the source reaches.
    const withGoal = (minutes) => variant((_d, m) => { m.connectors = [{ ...db, load: { ...db.load, freshness: { targetMinutes: minutes } } }]; });
    assert.deepEqual(compareContracts(buildAccessContract(withGoal(5).def, withGoal(5).model), buildAccessContract(withGoal(30).def, withGoal(30).model)).filter(needsAck), []);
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

test('a code screen and a placed code component: what they newly read is a line per role that sees them, named by the component; their events are code/goLiveInputs.mts', () => {
    const records = { kind: 'records', tableId: 'tbl_orders', filter: [] };
    const planning = (queries, visibleToRoles) => (d) => {
        d.screens.push({ id: 'scr_plan', name: 'Planning', kind: 'code', ...(visibleToRoles ? { visibleToRoles } : {}), sections: [{ id: 'sec_plan', children: [
            { id: 'cmp_plan', type: 'code_component', props: { component: 'Planning', queries } },
        ] }] });
    };
    const base = variant(planning({}));
    const reading = variant(planning({ search: records }));
    const lines = compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(reading.def, reading.model)).filter(needsAck);
    const reads = lines.filter((l) => l.code === 'code_read');
    assert.deepEqual(reads.map((l) => l.role).sort(), ['manager', 'sales'], JSON.stringify(lines.map((l) => l.text)));
    assert.match(reads[0].text, /now reads the table “Orders” through the code component “Planning”/);
    // A figure through a binding value of a component placed among other parts reads the same way.
    const figure = variant((d) => { d.screens[0].sections[0].children.push({ id: 'cmp_kpi', type: 'code_component', props: { component: 'Kpi', values: { total: { kind: 'measures', measures: ['revenue'], by: [] } } } }); });
    assert.ok(compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(figure.def, figure.model)).filter(needsAck)
        .some((l) => l.code === 'code_read' && /figure “revenue” through the code component “Kpi”/.test(l.text)));
    // A code screen shown to a role that did not see it: that role reads what it reads, the other asks nothing new.
    const managers = variant(planning({ search: records }, ['manager']));
    const opened = compareContracts(buildAccessContract(managers.def, managers.model), buildAccessContract(reading.def, reading.model)).filter((l) => l.code === 'code_read');
    assert.deepEqual(opened.map((l) => l.role), ['sales']);
    // The same version asks nothing.
    assert.deepEqual(compareContracts(buildAccessContract(reading.def, reading.model), buildAccessContract(reading.def, reading.model)), []);
    // An event of the code screen wired to an action is a line per role too (the codeEvents input, registered with the gate).
    require('../code/goLiveInputs.mts');
    const wired = variant((d, m) => { planning({ search: records })(d, m); d.screens.at(-1).sections[0].children[0].props.events = { approve: 'act_approve' }; });
    const fired = compareContracts(buildAccessContract(reading.def, reading.model), buildAccessContract(wired.def, wired.model)).filter(needsAck);
    assert.deepEqual(fired.filter((l) => l.code === 'code_event_gained').map((l) => l.role).sort(), ['manager', 'sales'], JSON.stringify(fired.map((l) => l.code)));
});

test('a filter that lists the values of a field, and the rows behind a chart, are lines for the roles that see them; an unchanged app asks nothing', () => {
    const measures = (m) => { m.measures = [{ id: 'msr_rev', key: 'revenue', table: m.tables[0].key, agg: { fn: 'count' } }]; };
    const base = variant((_d, m) => measures(m));
    const filter = { id: 'cmp_flt', type: 'filter_bar', props: { target: 'screen', fields: [{ name: 'status', type: 'dimension', path: 'status', measure: 'revenue' }] } };
    const chart = { id: 'cmp_ch1', type: 'chart', props: { source: { kind: 'measures', measures: ['revenue'] } } };
    const offered = variant((d, m) => { measures(m); d.screens[0].sections[0].children.push(filter, chart); });
    const lines = compareContracts(buildAccessContract(base.def, base.model), buildAccessContract(offered.def, offered.model)).filter(needsAck);
    assert.deepEqual(codes(lines.filter((l) => l.code.startsWith('report_'))), ['report_rows', 'report_values'], JSON.stringify(lines.map((l) => l.code)));
    const values = lines.find((l) => l.code === 'report_values');
    assert.match(values.text, /can now list the values of .status. of the table/);
    assert.ok(lines.some((l) => l.code === 'report_rows' && /rows of the table .* behind a number of a chart/.test(l.text)));
    assert.deepEqual(compareContracts(buildAccessContract(offered.def, offered.model), buildAccessContract(offered.def, offered.model)), []);
});

test('an export of a visual and a delivery of a screen are lines: the export for the roles that see the visual, the delivery and each new recipient for the action', () => {
    const measures = (m) => { m.measures = [{ id: 'msr_rev', key: 'revenue', table: m.tables[0].key, agg: { fn: 'count' } }]; };
    const base = variant((_d, m) => measures(m));
    const grid = (exportable) => ({ id: 'cmp_gr1', type: 'data_grid', props: { exportable, source: { kind: 'measures', measures: ['revenue'] } } });
    const between = (a, b) => compareContracts(buildAccessContract(a.def, a.model), buildAccessContract(b.def, b.model)).filter(needsAck);
    const plain = variant((d, m) => { measures(m); d.screens[0].sections[0].children.push(grid(false)); });
    const offered = variant((d, m) => { measures(m); d.screens[0].sections[0].children.push(grid(true)); });
    const exports = between(plain, offered).filter((l) => l.code === 'report_export');
    assert.ok(exports.length > 0, 'a visual made exportable is a line for every role that sees it');
    assert.match(exports[0].text, /can now download as a file the numbers of the table/);
    assert.equal(between(offered, offered).length, 0, 'an unchanged app asks nothing');
    // A matrix names its measures in its own props.
    const matrix = variant((d, m) => { measures(m); d.screens[0].sections[0].children.push({ id: 'cmp_mx1', type: 'pivot', props: { exportable: true, matrixMeasures: ['revenue'], matrixRows: [{ path: 'status' }] } }); });
    assert.ok(between(base, matrix).some((l) => l.code === 'report_export'));
    // The delivery: a step that mails a screen to named people.
    const delivery = (recipients) => (d) => { d.actions = { ...d.actions, act_weekly: { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_1', screenId: d.screens[0].id, recipients }] } }; };
    const one = variant(delivery(['anna@example.org']));
    const two = variant(delivery(['anna@example.org', 'ben@example.org']));
    const created = between(base, one);
    assert.deepEqual(codes(created), ['action_reach'], JSON.stringify(created.map((l) => l.text)));
    assert.ok(created.some((l) => /now mails the screen/.test(l.text)), 'the delivery of a screen');
    assert.ok(created.some((l) => /now sends mail to .anna@example.org/.test(l.text)), 'its recipient');
    const added = between(one, two);
    assert.equal(added.length, 1, 'a new recipient is one line');
    assert.match(added[0].text, /ben@example.org/);
    assert.equal(between(two, two).length, 0);
});

test('a library pin that is new or moved to another release is a line, an unchanged app asks nothing', () => {
    const pin = (hash) => (d) => { d.code = { tree: `sha256:${'a'.repeat(64)}`, libraries: { finance: `sha256:${hash.repeat(64)}` } }; };
    const none = variant();
    const one = variant(pin('1'));
    const two = variant(pin('2'));
    const between = (a, b) => compareContracts(buildAccessContract(a.def, a.model), buildAccessContract(b.def, b.model)).filter(needsAck);
    for (const lines of [between(none, one), between(one, two)]) {
        assert.deepEqual(codes(lines), ['code_library']);
        assert.match(lines[0].text, /another release of the library “finance”/);
    }
    assert.deepEqual(between(one, one), []);
    assert.deepEqual(between(none, none), []);
});

test('a measure entry written { measure } is read like its key: a code read, rows behind a chart and an export are lines', () => {
    const measures = (m) => { m.measures = [{ id: 'msr_rev', key: 'revenue', table: m.tables[0].key, agg: { fn: 'count' } }]; };
    const base = variant((_d, m) => measures(m));
    const between = (a, b) => compareContracts(buildAccessContract(a.def, a.model), buildAccessContract(b.def, b.model)).filter(needsAck);
    const entry = [{ measure: 'revenue' }];
    const placed = variant((d, m) => {
        measures(m);
        d.screens[0].sections[0].children.push(
            { id: 'cmp_kpi', type: 'code_component', props: { component: 'Kpi', values: { total: { kind: 'measures', measures: entry } } } },
            { id: 'cmp_ch1', type: 'chart', props: { exportable: true, source: { kind: 'measures', measures: entry } } },
        );
    });
    assert.deepEqual(codes(between(base, placed).filter((l) => ['code_read', 'report_rows', 'report_export'].includes(l.code))), ['code_read', 'report_export', 'report_rows']);
});

test('a grid made exportable over a records binding is an export line for the table it reads', () => {
    const between = (a, b) => compareContracts(buildAccessContract(a.def, a.model), buildAccessContract(b.def, b.model)).filter(needsAck);
    const grid = (exportable) => (d, m) => { d.screens[0].sections[0].children.push({ id: 'cmp_gr2', type: 'data_grid', props: { exportable, source: { kind: 'records', tableId: m.tables[0].id } } }); };
    const lines = between(variant(grid(false)), variant(grid(true))).filter((l) => l.code === 'report_export');
    assert.ok(lines.length > 0, JSON.stringify(lines));
});
