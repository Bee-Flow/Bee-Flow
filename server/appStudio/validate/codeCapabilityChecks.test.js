'use strict';
/**
 * What a placed code component may reach besides its props: queries with placeholders, the
 * props-only rule of a public component, events that send data out of Bee Flow, and the result
 * shape of an action whose result the code reads. Also what reaches the binding collector, the
 * version register and the reach policy (codeReachPolicy.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/validate/codeCapabilityChecks.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { validateAppDefinition } = require('../validate');
const { collectDataBindings } = require('../collectDataBindings');
const { isNewerSchemaVersion } = require('../../shared/appDefinition/schemaEnvelope.mjs');
const { codeWirings, codeWidening, outboundStepsOf, publicComponents } = require('../codeReachPolicy.mts');
const { timelineApp, TIMELINE_DECL, ORDERS_MODEL } = require('../code/code.testkit.mts');

const ORDERS = { kind: 'records', tableId: 'tbl_orders', limit: 50 };
const SEARCH = { params: { status: 'string', cursor: 'cursor' }, shape: { table: 'tbl_orders' } };
const BY_STATUS = { kind: 'records', tableId: 'tbl_orders', filter: [{ field: 'status', op: 'eq', value: { param: 'status' } }] };
const MAIL = { kind: 'sequence', steps: [{ kind: 'send_email', to: 'a@example.org', subject: 'x', body: 'y' }] };
const codes = (list) => list.map((f) => f.code);
const errorsOf = (def) => codes(validateAppDefinition(def, { dataModel: ORDERS_MODEL }).errors);
/** The definition with its first screen on a public page. */
const onPublicPage = (def) => ({ ...def, publicAccess: { enabled: true, entryScreenId: def.screens[0].id, screenIds: [def.screens[0].id] } });

/** OrderTimeline with extra schema members, placed once with `placement` (values default to the orders binding). */
function appWith({ decl = {}, placement = {}, extra = {} } = {}) {
    const codeComponents = { OrderTimeline: { ...structuredClone(TIMELINE_DECL), ...decl } };
    return timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS }, ...placement }], { codeComponents, ...extra });
}

test('a query with a declared placeholder is valid, an unknown placeholder or a nested binding is not', () => {
    assert.deepEqual(errorsOf(appWith({ decl: { queries: { search: SEARCH } }, placement: { queries: { search: BY_STATUS } } })), []);

    const unknown = { ...BY_STATUS, filter: [{ field: 'status', op: 'eq', value: { param: 'colour' } }] };
    assert.ok(errorsOf(appWith({ decl: { queries: { search: SEARCH } }, placement: { queries: { search: unknown } } })).includes('code_component.query_param_unknown'));

    const nested = { ...BY_STATUS, filter: [{ field: 'status', op: 'eq', value: { kind: 'variable', name: 'x' } }] };
    assert.ok(errorsOf(appWith({ decl: { queries: { search: SEARCH } }, placement: { queries: { search: nested } } })).includes('code_component.query_value'));

    const raw = { kind: 'records', tableId: 'tbl_raw' };
    const rawDecl = { search: { params: {}, shape: { fields: { name: 'string' } } } };
    assert.ok(errorsOf(appWith({ decl: { queries: rawDecl }, placement: { queries: { search: raw } } })).includes('code_component.raw_table'));

    const measures = { search: { params: {}, shape: { measures: ['revenue'], by: [] } } };
    assert.ok(errorsOf(appWith({ decl: { queries: measures }, placement: { queries: { search: BY_STATUS } } })).includes('code_component.query_kind'));
});

test('the binding collector knows the queries of a code component', () => {
    const def = appWith({ decl: { queries: { search: SEARCH } }, placement: { queries: { search: BY_STATUS } } });
    const collected = collectDataBindings(def);
    assert.deepEqual(collected.map((b) => b.prop).sort(), ['queries.search', 'values.orders']);
    const query = collected.find((b) => b.prop === 'queries.search').binding;
    assert.equal(query.filter[0].value, '', 'a placeholder comes out as the neutral value of its type');
});

test('a public component with a query is a validation error; on a public page code gets props only', () => {
    const declared = appWith({ decl: { public: true, queries: { search: SEARCH } } });
    assert.ok(errorsOf(declared).includes('code_component.public_query'));

    const onPage = onPublicPage(appWith({ decl: { public: true, queries: { search: SEARCH } }, placement: { queries: { search: BY_STATUS } } }));
    assert.ok(errorsOf(onPage).includes('code_component.public_capability'));
    assert.deepEqual(errorsOf(onPublicPage(appWith({ decl: { public: true } }))), [], 'props only is fine');
});

test('on a public page a code event does not reach the delivery of a report either', () => {
    const delivery = { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_1', screenId: 'scr_a', recipients: ['a@example.org'] }] };
    const base = appWith({ decl: { public: true, events: { approve: {} } }, placement: { events: { approve: 'act_report' } }, extra: { actions: { act_report: delivery } } });
    assert.ok(!errorsOf(base).includes('code_component.public_outbound'), 'behind sign-in it is the publish check that asks');
    assert.ok(errorsOf(onPublicPage(base)).includes('code_component.public_outbound'), 'a public page refuses the step that sends out');
    assert.deepEqual(outboundStepsOf(base, 'act_report'), ['send_view']);
});

test('on a public page an event may not reach a step that sends data out', () => {
    const base = appWith({ decl: { public: true, events: { approve: {} } }, placement: { events: { approve: 'act_mail' } }, extra: { actions: { act_mail: MAIL } } });
    assert.ok(!errorsOf(base).includes('code_component.public_outbound'), 'behind sign-in it is the publish check that asks');
    assert.ok(errorsOf(onPublicPage(base)).includes('code_component.public_outbound'));
});

test('an event whose result the code reads needs an action with a resultShape, which needs version 4', () => {
    const bare = { act_approve1: { kind: 'sequence', steps: [{ kind: 'toast', message: 'ok' }] } };
    const missing = appWith({ placement: { events: { approve: 'act_approve1' } }, extra: { actions: bare } });
    assert.ok(errorsOf(missing).includes('code_component.result_shape_missing'));

    const shaped = { kind: 'sequence', steps: [{ kind: 'toast', message: 'ok' }], resultShape: { fields: { id: 'string', bogus: 'nope' } } };
    const def = appWith({ placement: { events: { approve: 'act_approve1' } }, extra: { actions: { act_approve1: shaped } } });
    assert.deepEqual(def.actions.act_approve1.resultShape, { fields: { id: 'string' } });
    assert.ok(!errorsOf(def).includes('code_component.result_shape_missing'));

    // Without any code component, the resultShape alone is what makes it version 4.
    const plain = (actions) => timelineApp([], { codeComponents: undefined, actions });
    assert.equal(plain(bare).codeComponents, undefined);
    assert.equal(isNewerSchemaVersion(plain(bare), 3), false);
    const alone = plain({ act_approve1: shaped });
    assert.equal(alone.schemaVersion, 4);
    assert.equal(isNewerSchemaVersion(alone, 3), true, 'an older server refuses it (422 there)');
});

test('a query key its read does not take is an error: filters on records, filter on measures', () => {
    const filters = { kind: 'records', tableId: 'tbl_orders', filters: BY_STATUS.filter };
    assert.ok(errorsOf(appWith({ decl: { queries: { search: SEARCH } }, placement: { queries: { search: filters } } })).includes('code_component.query_key'));

    const measuresDecl = { search: { params: {}, shape: { measures: ['revenue'], by: [] } } };
    const measures = { kind: 'measures', measures: ['revenue'], by: [], filter: [] };
    assert.ok(errorsOf(appWith({ decl: { queries: measuresDecl }, placement: { queries: { search: measures } } })).includes('code_component.query_key'));
});

test('the dry run reads a query with placeholders filled with a neutral value of their type', async () => {
    const { appDryRun } = require('../appDryRun');
    const { canonicalizeDataModel } = require('../dataModel');
    const def = appWith({ decl: { queries: { search: SEARCH } }, placement: { queries: { search: BY_STATUS } } });
    const reads = [];
    const deps = { dbQuery: async (_o, _a, sql, params) => { reads.push({ sql, params }); return { rows: [] }; } };
    const out = await appDryRun({ def, dataModel: canonicalizeDataModel(structuredClone(ORDERS_MODEL)).model, datasets: [], app: { id: 'app_a', userId: 'u_owner' }, ownerId: 'u_owner', deps });
    const query = out.bindings.find((b) => b.prop === 'queries.search');
    assert.equal(out.ok, true, JSON.stringify(out.bindings));
    assert.equal(query.ok, true);
    assert.ok(reads.some((r) => r.params.includes('')), 'the placeholder reads as an empty string');
});

test('the reach policy: outbound steps through calls, wirings, and what a change widens', () => {
    const actions = {
        act_mail: MAIL,
        act_outer: { kind: 'sequence', steps: [{ kind: 'call_action', actionId: 'act_mail' }, { kind: 'toast', message: 'done' }] },
        act_local: { kind: 'sequence', steps: [{ kind: 'toast', message: 'x' }] },
    };
    const local = appWith({ placement: { events: { approve: 'act_local' } }, extra: { actions } });
    assert.deepEqual(outboundStepsOf(local, 'act_outer'), ['send_email']);
    assert.deepEqual(outboundStepsOf(local, 'act_local'), []);
    assert.deepEqual(codeWirings(local).map((w) => [w.key, w.outbound]), [['OrderTimeline.approve@cmp_a0000001', []]]);

    const mailing = appWith({ placement: { events: { approve: 'act_outer' } }, extra: { actions } });
    const widened = codeWidening(local, mailing);
    assert.equal(widened.length, 1);
    assert.match(widened[0], /approve.*act_outer.*send_email/);
    assert.deepEqual(codeWidening(mailing, mailing), []);
    assert.deepEqual(codeWidening(mailing, local), [], 'narrowing is not a widening');

    const pub = appWith({ decl: { public: true } });
    assert.deepEqual(publicComponents(pub), ['OrderTimeline']);
    assert.match(codeWidening(local, pub)[0], /public/);
});

test('a variable read only through a screen counts as used and still checks its declared type', () => {
    const def = appWith({
        decl: { vars: { filter: { type: 'string' } } },
        placement: { vars: { filter: 'saved' } },
        extra: { variables: [{ name: 'saved', type: 'text' }, { name: 'other', type: 'number' }] },
    });
    const check = validateAppDefinition(def, { dataModel: ORDERS_MODEL });
    assert.deepEqual(check.errors, []);
    const unused = check.warnings.filter(item => item.code === 'variable.unused');
    assert.equal(unused.length, 1);
    assert.match(unused[0].message, /"other"/);
    def.variables[0].type = 'number';
    assert.ok(errorsOf(def).includes('code_component.var_mismatch'));
});
