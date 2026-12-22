'use strict';
/**
 * One code component drawn on its own (./codeRender.mts, app_code_render): through the real render
 * service (services/appStudioRender.js) with the browser replaced by a capture that reads the page
 * it is handed. The page carries the component on a code screen with the given values, the build's
 * bundle and the mocks of the fake broker, and nothing that reads the app's data; what the page
 * reports back (its text, the calls) comes back to the caller.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/code/codeRender.test.js
 */

// These isolated fixtures do not use a shared Redis subscriber.
delete process.env.REDIS_URL;

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const { renderCodeComponent, renderDefinition, screenCodePayload, _setRenderer } = require('./codeRender.mts');
const { renderAppScreenshot } = require('../../services/appStudioRender');
const { schemaHash } = require('./codeComponents.mts');
const { codeScreenNode } = require('./codeScreen.mts');
const { timelineApp } = require('./code.testkit.mts');
const { sha256Of } = require('../../stores/studioAppCode/codeStore.mts');

const sha = (c) => `sha256:${c.repeat(64)}`;
const APP = { id: 'app_a', userId: 'u_owner', organizationId: null };
const bundle = sha256Of('/* the bundle */');
const built = (def) => ({ ...def, code: { tree: sha('a'), build: sha('b'), bundle, schema: schemaHash(def.codeComponents) } });
const store = (status = 'ok') => ({
    getBuild: async (_app, id) => (id === sha('b') ? { buildId: id, status, artifacts: { bundle } } : null),
    getBlob: async (_app, ref) => (ref === bundle ? Buffer.from('/* the bundle */') : null),
});

/** The payload of the page the capture was handed. */
const payloadOf = (doc) => JSON.parse(doc.split('<script type="application/json" id="bf-payload">')[1].split('</script>')[0]);

after(() => _setRenderer());

test('the page draws the component on a code screen with the values and mocks given, its bundle in hand, and reads nothing of the app', async () => {
    let page = null;
    const deps = {
        readBundle: async () => ({ js: 'export const mount = 1;', css: 'body{}' }),
        capture: async ({ doc }) => { page = doc; return { png: Buffer.from('png'), code: { text: 'Open orders (1)', controls: ['Pick', {}, false, 'x'.repeat(97)], calls: [{ op: 'emit', name: 'approve' }], drawn: { ok: true } } }; },
        dbQuery: async () => { throw new Error('no data is read'); },
        runDataset: async () => { throw new Error('no data is read'); },
        getDataset: async () => { throw new Error('no data is read'); },
    };
    _setRenderer((input) => renderAppScreenshot({ ...input, deps }));
    const values = { title: 'Open orders', orders: [{ name: 'A', status: 'new', amount: 1 }] };
    const mocks = { events: { approve: true } };
    const out = await renderCodeComponent({ app: APP, def: built(timelineApp()), component: 'OrderTimeline', values, mocks }, store());
    assert.equal(out.ok, true, out.reason);
    assert.equal(out.text, 'Open orders (1)');
    assert.deepEqual(out.controls, ['Pick']);
    assert.deepEqual(out.calls, [{ op: 'emit', name: 'approve' }]);
    const payload = payloadOf(page);
    assert.deepEqual(payload.code, { appId: 'app_a', artifacts: { [bundle]: '/* the bundle */' }, component: 'OrderTimeline', mocks });
    const screen = payload.definition.screens.find((s) => s.id === payload.screenId);
    assert.equal(screen.kind, 'code');
    assert.deepEqual(codeScreenNode(screen).props.values, { title: { kind: 'static', value: 'Open orders' }, orders: { kind: 'static', value: values.orders } });
    assert.deepEqual(payload.dataState, {}, 'no binding of the app is read for the page');
    assert.match(page, /Content-Security-Policy/, 'the page keeps the policy of every render page');
});

test('no green build, a stale build or an unknown component is said, and nothing is drawn', async () => {
    let drawn = 0;
    _setRenderer(async () => { drawn += 1; return { ok: true }; });
    const def = built(timelineApp());
    assert.equal((await renderCodeComponent({ app: APP, def, component: 'Nope' }, store())).code, 'unknown_component');
    assert.match((await renderCodeComponent({ app: APP, def: timelineApp(), component: 'OrderTimeline' }, store())).reason, /no green build/);
    assert.match((await renderCodeComponent({ app: APP, def: { ...def, code: { ...def.code, schema: sha('d') } }, component: 'OrderTimeline' }, store())).reason, /schemas changed/);
    assert.match((await renderCodeComponent({ app: APP, def, component: 'OrderTimeline' }, store('failed'))).reason, /not green/);
    const corrupt = { ...store(), getBlob: async () => Buffer.from('wrong revision') };
    assert.match((await renderCodeComponent({ app: APP, def, component: 'OrderTimeline' }, corrupt)).reason, /does not match/);
    assert.equal(drawn, 0);
});

test('the definition of the page keeps the app look and code, and only the one screen', () => {
    const def = built(timelineApp([], { theme: { primary: '#123456' } }));
    const { def: view, screenId } = renderDefinition(def, 'OrderTimeline', { title: 'x' });
    assert.equal(view.screens.length, 1);
    assert.equal(view.homeScreenId, screenId);
    assert.deepEqual(view.code, def.code);
    assert.equal(view.theme.primary, '#123456');
    assert.deepEqual(view.actions, {}, 'no action of the app goes along');
});

test('no word from the page, or no draw signal from the frame, is no drawing: unavailable, never empty text', async () => {
    const def = built(timelineApp());
    const answer = (code) => _setRenderer(async () => ({ ok: true, png: Buffer.from('p'), dataUrl: 'd', width: 1, height: 1, ...(code ? { code } : {}) }));
    answer(null);
    assert.deepEqual(await renderCodeComponent({ app: APP, def, component: 'OrderTimeline' }, store()).then((o) => [o.ok, o.code]), [false, 'unavailable']);
    answer({ text: '', calls: [], drawn: null });
    assert.match((await renderCodeComponent({ app: APP, def, component: 'OrderTimeline' }, store())).reason, /did not finish drawing/);
    answer({ text: '', calls: [], drawn: { ok: false, message: 'x is undefined' } });
    const failed = await renderCodeComponent({ app: APP, def, component: 'OrderTimeline' }, store());
    assert.equal(failed.ok, true);
    assert.match(failed.errors[0], /could not be drawn: x is undefined/);
});

test('app_code_render spends the renders of the turn that app_screenshot spends', async () => {
    const tools = require('./codeTools.mts');
    const { _setOrgStore } = require('../featureSwitch.mts');
    const { MAX_RENDERS_PER_TURN } = require('../screenRenderer.mts');
    const { _setCodeStore } = require('../../stores/studioAppCode/index.mts');
    process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
    _setOrgStore({ read: async () => ({}), write: async () => {} });
    _setCodeStore(store());
    let drawn = 0;
    _setRenderer(async () => { drawn += 1; return { ok: false, reason: 'no browser' }; });
    try {
        const wrap = { def: built(timelineApp()), appId: 'app_a', orgId: 'org_a', userId: 'u_owner', _screenshotsThisTurn: MAX_RENDERS_PER_TURN - 1 };
        assert.match((await tools.renderComponent(wrap, { component: 'OrderTimeline', values: { title: 'x' } })).content, /^Not drawn/);
        assert.equal(wrap._screenshotsThisTurn, MAX_RENDERS_PER_TURN);
        assert.match((await tools.renderComponent(wrap, { component: 'OrderTimeline', values: { title: 'x' } })).content, /screenshots for this turn/);
        assert.equal(drawn, 1);
        _setRenderer(async () => ({
            ok: true, png: Buffer.from('png'), dataUrl: 'image', width: 390, height: 844,
            code: { drawn: { ok: true }, layout: { available: 366, content: 503 } },
        }));
        const mobile = await tools.renderComponent({ ...wrap, _screenshotsThisTurn: 0 }, { component: 'OrderTimeline', values: { title: 'x' }, viewport: 'mobile' });
        assert.match(mobile.content, /503px of content in 366px/);
    } finally { _setOrgStore(); _setCodeStore(null); delete process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED; }
});

test('headless fixtures carry the shared design and the selected local design without copying data, actions or frame input', async () => {
    const { appliedDesign } = require('../../shared/appDefinition/visualDesign.mts');
    const def = built(timelineApp([{ id: 'cmp_a0000001' }, { id: 'cmp_a0000002' }]));
    const shared = { title: { text: 'Everywhere', color: '#334455' } };
    Object.assign(def.codeComponents.OrderTimeline, { visual: true, design: shared });
    def.code.schema = schemaHash(def.codeComponents);
    const [one, two] = def.screens[0].sections[0].children;
    one.props.design = { title: { text: 'First' } };
    two.props.design = { title: { text: 'Second' } };
    two.props.events = { approve: 'act_approve1' };
    const fixture = (nodeId) => {
        const { def: view } = renderDefinition(def, 'OrderTimeline', { __bfStudio: { editing: true }, title: 'Preview' }, nodeId);
        const { props, id } = codeScreenNode(view.screens[0]);
        assert.equal(props.events, undefined);
        assert.equal(props.values.__bfStudio, undefined);
        return { design: appliedDesign(view.codeComponents.OrderTimeline.design, props.design), id };
    };
    assert.deepEqual(fixture(two.id), { id: two.id, design: { title: { text: 'Second', color: '#334455' } } });
    assert.deepEqual(fixture().design, shared, 'no ambiguous placement is guessed');
    one.props.enabled = false;
    assert.deepEqual(fixture(), fixture(two.id), 'the only enabled placement supplies its design');
    const refused = await renderCodeComponent({ app: APP, def, component: 'OrderTimeline', nodeId: one.id }, store());
    assert.match(refused.reason, /enabled placement/);
});

test('screen previews respect app scope, the viewer switch and the selected screen', async () => {
    const { def } = renderDefinition(built(timelineApp()), 'OrderTimeline', {});
    const reads = [];
    const scoped = {
        ...store(),
        getBuild: async (id, build) => {
            reads.push(id);
            return id === APP.id ? store().getBuild(id, build) : null;
        },
    };
    const mixed = timelineApp([{ id: 'cmp_timeline01' }, { id: 'cmp_timeline02' }]);
    def.screens.push({ ...mixed.screens[0], id: 'scr_other' });
    assert.equal(await screenCodePayload(APP.id, mixed, null, scoped), null);
    assert.equal(await screenCodePayload(APP.id, { ...mixed, code: { off: 'disabled' } }, null, scoped), null);
    assert.equal(await screenCodePayload(APP.id, def, 'scr_other', scoped), null);
    assert.match((await screenCodePayload(undefined, def, null, scoped)).reason, /unavailable/);
    const off = require('../codePolicy.mts').withoutComponentCode(def, 'disabled');
    assert.match((await screenCodePayload(APP.id, off, null, scoped)).reason, /disabled/);
    assert.deepEqual(reads, []);
    assert.match((await screenCodePayload('another-app', def, null, scoped)).reason, /not green/);
    const preview = await screenCodePayload(APP.id, def, null, scoped);
    assert.deepEqual(preview.code, { appId: APP.id, artifacts: { [bundle]: '/* the bundle */' } });
    assert.deepEqual(reads, ['another-app', APP.id]);
});

test('component reports distinguish simulated navigation from waiting for a visible control', () => {
    const { renderReport } = require('./codeRender.mts');
    const shot = { ok: true, controls: ['Customers'], width: 390, height: 844, errors: [], text: 'Customers',
        interaction: { index: 1, target: 'Customer list' }, calls: [{ op: 'navigate', name: 'customers' }] };
    const steps = [{ click: 'Customers' }, { waitFor: { text: 'Customer list' } }];
    const navigation = renderReport('MainMenu', shot, steps);
    assert.equal(navigation.failedStep, 2);
    assert.match(navigation.content, /navigate:customers without opening the destination/);
    assert.match(navigation.content, /verify the destination separately/);
    const control = renderReport('MainMenu', { ...shot, calls: [] }, [steps[0], { waitFor: { node: 'Customer list' } }]);
    assert.match(control.content, /visible control.*waitFor.text/);
});
