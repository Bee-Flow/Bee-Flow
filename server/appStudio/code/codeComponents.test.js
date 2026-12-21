'use strict';
/**
 * Code components in the definition: the schema (`codeComponents`), the pin (`code`), a placed
 * instance (`code_component`), and what the validator, the action reader, the binding collector
 * and the switch make of them.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/codeComponents.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { validateAppDefinition } = require('../validate');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { nodeActionRefs } = require('../nodeActionRefs.mts');
const { collectDataBindings, collectAppDataBindings } = require('../collectDataBindings');
const { isNewerSchemaVersion } = require('../../shared/appDefinition/schemaEnvelope.mjs');
const { codeComponentsSwitch, definitionForViewer } = require('../codePolicy.mts');
const { switchMatrix, withSwitchCase } = require('../featureSwitch.testkit.mts');
const { schemaHash, canonCodeComponents, canonCodePin } = require('./codeComponents.mts');
const { timelineApp, ORDERS_MODEL } = require('./code.testkit.mts');

const ORDERS = { kind: 'records', tableId: 'tbl_orders', limit: 50 };
const codes = (list) => list.map((f) => f.code);
const nodesOf = (def) => def.screens[0].sections[0].children;

test('the schema is kept, cleaned, and the definition needs version 4', () => {
    const def = timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS } }]);
    assert.equal(def.schemaVersion, 4);
    const decl = def.codeComponents.OrderTimeline;
    assert.equal(decl.entry, 'components/OrderTimeline/index.tsx');
    assert.deepEqual(decl.props.orders.bindingKinds, ['records']);
    assert.equal(decl.phone, 'notice');
    assert.equal(decl.public, false);

    const pushed = [];
    const push = (code) => pushed.push(code);
    const cleaned = canonCodeComponents({ lower: {}, Good: { entry: '../escape.tsx' }, Fine: { props: { x: { type: 'nope' }, children: { type: 'string' } } } }, push);
    assert.deepEqual(Object.keys(cleaned), ['Fine']);
    assert.deepEqual(cleaned.Fine.props, {});
    assert.ok(pushed.includes('codeComponents.name_invalid') && pushed.includes('codeComponents.entry_path_invalid'));
    assert.equal(canonCodePin({ tree: 'sha256:abc' }, push), undefined, 'a pin is a full sha256');
});

test('an event can describe what a person does without changing its wire or granting it a return value', () => {
    const events = {
        send: { label: '  Request a quote  ', description: 'Open the review', returns: true, extra: true },
        select: { label: '   ', returns: 'true' },
        save: { label: 'A'.repeat(100) },
    };
    const decl = canonCodeComponents({ Orders: { events } }, assert.fail).Orders;
    assert.deepEqual(decl.events, {
        send: { label: 'Request a quote', description: 'Open the review', returns: true },
        select: {},
        save: { label: 'A'.repeat(80) },
    });
});

test('the owner places the component twice with different settings, and each keeps its own', () => {
    const def = timelineApp([
        { id: 'cmp_a0000001', values: { orders: ORDERS, title: 'Open', tone: 'calm' }, events: { approve: 'act_approve1' } },
        { id: 'cmp_b0000001', values: { orders: { ...ORDERS, limit: 5 }, title: 'Latest', tone: 'loud' } },
    ], { code: { tree: `sha256:${'a'.repeat(64)}`, build: `sha256:${'b'.repeat(64)}` } });
    def.code.schema = schemaHash(def.codeComponents);
    const [a, b] = nodesOf(def);
    assert.equal(a.props.values.title, 'Open');
    assert.equal(b.props.values.title, 'Latest');
    assert.equal(b.props.values.orders.limit, 5);
    const verdict = validateAppDefinition(def, { dataModel: ORDERS_MODEL });
    assert.deepEqual(verdict.errors, []);
    assert.ok(!codes(verdict.warnings).includes('code.not_built'));
});

test('drift is a finding, never a repair', () => {
    const def = timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS, ghost: 1 }, events: { approve: 'act_approve1', nope: 'act_approve1' } }]);
    def.codeComponents.OrderTimeline.props.title.required = true;
    delete def.codeComponents.OrderTimeline.props.title.default;
    const verdict = validateAppDefinition(def, { dataModel: ORDERS_MODEL });
    assert.ok(codes(verdict.errors).includes('code_component.value_unknown'));
    assert.ok(codes(verdict.errors).includes('code_component.event_undeclared'));
    assert.ok(codes(verdict.errors).includes('code_component.required_missing'));
    assert.equal(nodesOf(canonicalizeAppDefinition(def).def)[0].props.values.ghost, 1, 'the canonicalizer leaves an unknown value as it is');
    assert.ok(codes(verdict.warnings).includes('code.not_built'));
});

test('a placed component without its required data still saves by hand, as a warning; the builder and the publication need it', () => {
    const def = timelineApp([{ id: 'cmp_a0000001' }]);
    def.codeComponents.OrderTimeline.props.orders.required = true;
    const draft = validateAppDefinition(def, { dataModel: ORDERS_MODEL, dataRefsAsWarnings: true });
    assert.equal(draft.ok, true, JSON.stringify(draft.errors));
    assert.ok(codes(draft.warnings).includes('code_component.required_missing'));
    assert.ok(codes(validateAppDefinition(def, { dataModel: ORDERS_MODEL }).errors).includes('code_component.required_missing'));
});

test('a table that does not fit the declared shape, or a raw table, is a validation error', () => {
    const wrong = timelineApp([{ id: 'cmp_a0000001', values: { orders: { kind: 'records', tableId: 'tbl_people' } } }]);
    assert.ok(codes(validateAppDefinition(wrong, { dataModel: ORDERS_MODEL }).errors).includes('code_component.shape_mismatch'));
    const raw = timelineApp([{ id: 'cmp_a0000001', values: { orders: { kind: 'records', tableId: 'tbl_raw' } } }]);
    assert.ok(codes(validateAppDefinition(raw, { dataModel: ORDERS_MODEL }).errors).includes('code_component.raw_table'));
    const kind = timelineApp([{ id: 'cmp_a0000001', values: { orders: { kind: 'static', value: [] } } }]);
    assert.ok(codes(validateAppDefinition(kind, { dataModel: ORDERS_MODEL }).errors).includes('code_component.binding_kind'));
});

test('a table that no longer fits keeps a human draft save (a warning); a raw table never does; the table that fits passes', () => {
    const human = (tableId) => validateAppDefinition(timelineApp([{ id: 'cmp_a0000001', values: { orders: { kind: 'records', tableId } } }]), { dataModel: ORDERS_MODEL, dataRefsAsWarnings: true });
    const people = human('tbl_people');
    assert.equal(people.ok, true, JSON.stringify(people.errors));
    assert.ok(codes(people.warnings).includes('code_component.shape_mismatch'));
    assert.ok(codes(human('tbl_raw').errors).includes('code_component.raw_table'));
    const fits = human('tbl_orders');
    assert.deepEqual([fits.ok, codes(fits.warnings).filter((c) => c.startsWith('code_component.'))], [true, []]);
});

test('a data binding under a prop that is not a binding is an error, and never reads a raw table; an enum value is a declared one', () => {
    const verdict = (values) => codes(validateAppDefinition(timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS, ...values } }]), { dataModel: ORDERS_MODEL }).errors);
    assert.ok(verdict({ title: { kind: 'records', tableId: 'tbl_orders' } }).includes('code_component.binding_kind'), 'rows under a string prop');
    const raw = verdict({ title: { kind: 'records', tableId: 'tbl_raw' } });
    assert.ok(raw.includes('code_component.binding_kind') && raw.includes('code_component.raw_table'), 'a raw table under any prop');
    assert.ok(verdict({ title: [{ nested: { kind: 'aggregate', tableId: 'tbl_raw' } }] }).includes('code_component.raw_table'), 'nested too');
    assert.ok(verdict({ tone: 'purple' }).includes('code_component.enum_value'));
    assert.ok(verdict({ tone: { kind: 'static', value: 'purple' } }).includes('code_component.enum_value'), 'as the inspector stores it too');
    assert.deepEqual(verdict({ title: 'Open', tone: 'loud' }), []);
});

test('renameCodeProp moves a prop in the schema and in the values of every instance', () => {
    const { renameCodeProp } = require('../../shared/appDefinition/definitionOps.mjs');
    const def = timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS, title: 'Open' } }, { id: 'cmp_b0000001', values: { orders: ORDERS } }]);
    const next = renameCodeProp(def, 'OrderTimeline', 'title', 'heading');
    assert.ok(next.codeComponents.OrderTimeline.props.heading && !next.codeComponents.OrderTimeline.props.title);
    assert.deepEqual(nodesOf(next).map((n) => Object.keys(n.props.values)), [['orders', 'heading'], ['orders']]);
    assert.equal(nodesOf(def)[0].props.values.title, 'Open', 'the input is untouched');
    assert.equal(nodesOf(next)[1], nodesOf(def)[1], 'an instance without the prop keeps its identity');
    assert.equal(renameCodeProp(next, 'OrderTimeline', 'title', 'heading'), next, 'nothing to move: the same definition');
    assert.deepEqual(validateAppDefinition(next, { dataModel: ORDERS_MODEL }).errors, []);
});

test('a build made for other schemas is stale', () => {
    const def = timelineApp([], { code: { tree: `sha256:${'a'.repeat(64)}`, build: `sha256:${'b'.repeat(64)}`, schema: `sha256:${'c'.repeat(64)}` } });
    assert.ok(codes(validateAppDefinition(def).warnings).includes('code.build_stale'));
});

test('only what an instance wires under props.events counts as a wiring', () => {
    const def = timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS }, events: { approve: 'act_approve1' } }]);
    assert.deepEqual(nodeActionRefs(nodesOf(def)[0]), [{ actionId: 'act_approve1', via: 'events.approve' }]);
    assert.ok(!codes(validateAppDefinition(def).warnings).includes('action.unreachable'));
});

test('collectDataBindings names the table behind a code component prop, in the draft and the published snapshot', () => {
    const def = timelineApp([{ id: 'cmp_a0000001', values: { orders: ORDERS } }]);
    assert.deepEqual(collectDataBindings(def), [{ nodeId: 'cmp_a0000001', prop: 'values.orders', binding: ORDERS }]);
    const both = collectAppDataBindings({ definition: def, publishedDefinition: def });
    assert.deepEqual(both.map((b) => [b.snapshot, b.binding.tableId]), [['draft', 'tbl_orders'], ['published', 'tbl_orders']]);
});

test('an older server refuses the app: the version is above what it reads (422 there)', () => {
    const def = timelineApp([{ id: 'cmp_a0000001' }]);
    assert.equal(isNewerSchemaVersion(def, 3), true);
    assert.equal(isNewerSchemaVersion(def, 4), false);
});

switchMatrix(test, codeComponentsSwitch, async ({ on, orgId }) => {
    const def = timelineApp([{ id: 'cmp_a0000001' }], { code: { tree: `sha256:${'a'.repeat(64)}`, build: `sha256:${'b'.repeat(64)}`, bundle: `sha256:${'c'.repeat(64)}` } });
    const shown = await definitionForViewer(def, orgId);
    if (on) {
        assert.equal(shown.code.build, def.code.build);
        assert.deepEqual(Object.keys(shown.code.limits).sort(), ['callsInFlight', 'callsPerSecond', 'maxInBytes', 'maxOutBytes', 'queryPageRows'], 'the broker gets its limits');
        assert.equal(def.code.limits, undefined, 'the stored definition is untouched');
        return;
    }
    assert.equal(shown.code.build, undefined, 'no build: no code component draws');
    assert.equal(shown.code.bundle, undefined, 'no bundle for the frame to load either');
    assert.match(shown.code.off, /Code components/);
    assert.equal(def.code.build, `sha256:${'b'.repeat(64)}`, 'the stored definition is untouched');
});

test('existing and new apps can mix ordinary controls and typed components without feature settings', async () => {
    const parent = process.env.STUDIO_APP_CODE_ENABLED;
    delete process.env.STUDIO_APP_CODE_ENABLED;
    try {
        await withSwitchCase(codeComponentsSwitch, { name: 'default', on: true }, async () => {
            const org = 'org_default';
            assert.equal(await codeComponentsSwitch.isOn(org), true);
            const plain = { schemaVersion: 3, screens: [{ id: 'existing', sections: [] }] };
            assert.equal(await definitionForViewer(plain, org), plain, 'opening a plain definition never upgrades it');
            const pinned = 'sha256:' + 'b'.repeat(64);
            const mixed = timelineApp([{ id: 'cmp_a0000001' }], { code: { tree: 'sha256:' + 'a'.repeat(64), build: pinned } });
            assert.equal((await definitionForViewer(mixed, org)).code.build, pinned);
            process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '';
            assert.equal(await codeComponentsSwitch.isOn(org), true, 'Compose passes an empty string');
            process.env.STUDIO_APP_CODE_ENABLED = '0';
            assert.equal(await codeComponentsSwitch.isOn(org), false);
            assert.equal((await definitionForViewer(mixed, org)).code.build, undefined);
            assert.equal(mixed.code.build, pinned);
        });
    } finally {
        if (parent === undefined) delete process.env.STUDIO_APP_CODE_ENABLED;
        else process.env.STUDIO_APP_CODE_ENABLED = parent;
    }
});
