'use strict';
/**
 * A code screen (./codeScreen.mts): a whole screen written as code, as a real entry of
 * definition.screens. It needs definition version 5, keeps its shape, respects visibleToRoles
 * like any screen, and is refused on a public page.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/code/codeScreen.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { validateAppDefinition } = require('../validate');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { actionRoleAccess } = require('../runGateRules');
const { codeEventsOf } = require('./goLiveInputs.mts');
const { SCHEMA_VERSION_CURRENT } = require('../componentSpecs');
const { upsertCodeScreen, codeScreenNode, isCodeScreen } = require('./codeScreen.mts');
const { timelineApp, ORDERS_MODEL } = require('./code.testkit.mts');

const ROLES = { roles: [{ key: 'admin', name: 'Admin' }, { key: 'reader', name: 'Reader' }] };
const MODEL = { ...ORDERS_MODEL, ...ROLES };
const errorsOf = (def) => validateAppDefinition(def, { dataModel: MODEL }).errors.map((f) => f.code);

/** A canonical app with one code screen showing OrderTimeline, its approve event wired. */
function withCodeScreen(screenArgs = {}) {
    const base = timelineApp([], { roles: ROLES.roles });
    const made = upsertCodeScreen(base, { name: 'Timeline', component: 'OrderTimeline', values: { title: 'Mine' }, events: { approve: 'act_approve1' }, ...screenArgs });
    assert.ok(!('error' in made), made.error);
    const { def } = canonicalizeAppDefinition(made.def);
    return { def, screenId: made.screenId, nodeId: made.nodeId };
}

test('a code screen is a real screen of version 5, holding one code component that fills it', () => {
    const { def, screenId, nodeId } = withCodeScreen();
    assert.equal(SCHEMA_VERSION_CURRENT, 10);
    assert.equal(def.schemaVersion, 5, 'the word "code" of screen.kind belongs to version 5');
    const screen = def.screens.find((s) => s.id === screenId);
    assert.ok(isCodeScreen(screen));
    assert.equal(codeScreenNode(screen).id, nodeId);
    assert.deepEqual(codeScreenNode(screen).props.values, { title: 'Mine' });
    assert.deepEqual(errorsOf(def), []);
});

test('an app without a code screen keeps the version it had', () => {
    assert.equal(timelineApp([]).schemaVersion, 4);
});

test('a code screen respects visibleToRoles: a role that may not open it cannot reach what it wires', () => {
    const { def } = withCodeScreen({ visibleToRoles: ['admin'] });
    assert.equal(actionRoleAccess(def, 'act_approve1', 'admin').allowed, true);
    assert.deepEqual(actionRoleAccess(def, 'act_approve1', 'reader'), { referenced: true, allowed: false });
    const events = codeEventsOf(def, MODEL);
    assert.equal(events.roles.admin.length, 1, 'the access contract counts the wiring for the role that sees the screen');
    assert.deepEqual(events.roles.reader, [], 'and not for the role the screen is hidden from');
});

test('a code screen on a public page is a validation error', () => {
    const { def, screenId } = withCodeScreen();
    const home = def.screens[0].id;
    for (const publicAccess of [{ enabled: true, entryScreenId: screenId }, { enabled: true, entryScreenId: home, screenIds: [screenId] }]) {
        const pub = canonicalizeAppDefinition({ ...def, publicAccess }).def;
        assert.ok(errorsOf(pub).includes('screen.code_public'), JSON.stringify(publicAccess));
    }
});

test('a code screen with another shape is a validation error', () => {
    const { def, screenId } = withCodeScreen();
    const broken = structuredClone(def);
    const screen = broken.screens.find((s) => s.id === screenId);
    screen.sections[0].children.push({ id: 'cmp_extra001', type: 'heading', props: { text: 'Extra' } });
    assert.ok(errorsOf(canonicalizeAppDefinition(broken).def).includes('screen.code_shape'));
});

test('making and changing a code screen: a declared component, a name, and only the parts named change', () => {
    const base = timelineApp([]);
    assert.match(upsertCodeScreen(base, { name: 'X', component: 'Nope' }).error, /No code component "Nope"/);
    assert.match(upsertCodeScreen(base, { component: 'OrderTimeline' }).error, /needs a name/);
    const { def, screenId } = withCodeScreen();
    const changed = upsertCodeScreen(def, { screenId, values: { title: 'Other' }, visibleToRoles: ['admin'] });
    const screen = changed.def.screens.find((s) => s.id === screenId);
    assert.equal(changed.created, false);
    assert.deepEqual(screen.visibleToRoles, ['admin']);
    assert.deepEqual(codeScreenNode(screen).props.values, { title: 'Other' });
    assert.deepEqual(codeScreenNode(screen).props.events, { approve: 'act_approve1' }, 'what the call does not name stays');
    assert.match(upsertCodeScreen(def, { screenId: def.screens[0].id }).error, /No code screen/);
});

test('an installation that reads up to version 4 takes an app with a code screen as newer than it knows (422 schema_newer)', () => {
    const { isNewerSchemaVersion, envelopeVersionForStored } = require('../../shared/appDefinition/schemaEnvelope.mjs');
    const { def } = withCodeScreen();
    // An older installation has SCHEMA_VERSION_CURRENT 4: its save, check, publish and import refuse a
    // definition above it with 422 schema_newer (routes/studioApps/schemaNewer.test.js, at CURRENT + 1).
    assert.equal(isNewerSchemaVersion(def, 4), true);
    assert.equal(isNewerSchemaVersion(timelineApp([]), 4), false, 'an app without one still opens there');
    assert.equal(envelopeVersionForStored(1, [def]), 4, 'an export with a code screen carries an envelope version 4 does not read');
});

test('app_update_screen never turns a screen into a code screen: that is app_code_screen, behind the switch', async () => {
    const { applyToolCall } = require('../builderTools');
    const def = timelineApp([]);
    const wrap = { def };
    const out = await applyToolCall('app_update_screen', { screenId: def.screens[0].id, kind: 'code' }, wrap);
    assert.match(out.error, /made with app_code_screen/);
    assert.equal(wrap.def.screens[0].kind, undefined);
});

test('a custom first page keeps the entry point, section and role restrictions of the blank screen', () => {
    const base = timelineApp([], { roles: ROLES.roles });
    const home = base.screens[0];
    home.visibleToRoles = ['admin'];
    const section = home.sections[0].id;
    const args = { name: 'Workspace', screenId: home.id, component: 'OrderTimeline', events: { approve: 'act_approve1' } };
    const made = upsertCodeScreen(base, args);
    assert.equal(made.created, false);
    assert.equal(made.screenId, base.homeScreenId);
    assert.equal(base.screens[0].sections[0].children.length, 0);
    const { def } = canonicalizeAppDefinition(made.def);
    assert.equal(def.screens.length, 1);
    assert.equal(def.screens[0].sections[0].id, section);
    assert.equal(codeScreenNode(def.screens[0]).props.component, 'OrderTimeline');
    assert.equal(actionRoleAccess(def, 'act_approve1', 'reader').allowed, false);
    assert.deepEqual(errorsOf(def), []);
    const publicPage = { ...base, publicAccess: { enabled: true, entryScreenId: home.id } };
    assert.match(upsertCodeScreen(publicPage, args).error, /signed-in/);
    home.sections[0].children.push({ type: 'text', props: { text: 'Keep' } });
    assert.match(upsertCodeScreen(base, args).error, /empty page/);
    assert.equal(home.sections[0].children[0].props.text, 'Keep');
});

test('a single custom component can fill its page without changing ids, roles or the behaviour of its controls', () => {
    const base = timelineApp([
        { id: 'cmp_a0000001', values: { orders: { kind: 'records', tableId: 'tbl_orders', limit: 50 }, title: 'Priority' }, events: { approve: 'act_approve1' } },
    ], { roles: ROLES.roles });
    const page = base.screens[0];
    page.visibleToRoles = ['admin'];
    const section = page.sections[0];
    const original = section.children[0];
    const args = { screenId: page.id, component: 'OrderTimeline' };
    const made = upsertCodeScreen(base, args);
    const { def } = canonicalizeAppDefinition(made.def);
    const node = codeScreenNode(def.screens[0]);
    assert.equal(made.nodeId, original.id);
    assert.deepEqual(node.props, original.props);
    assert.equal(node.style.height, 'fill');
    assert.equal(def.screens[0].maxWidth, 'full');
    assert.equal(def.screens[0].sections[0].id, section.id);
    assert.deepEqual(def.screens[0].visibleToRoles, ['admin']);
    assert.equal(actionRoleAccess(def, 'act_approve1', 'reader').allowed, false);
    assert.deepEqual(errorsOf(def), []);
    assert.equal(page.kind, undefined);
    const other = { ...base, codeComponents: { ...base.codeComponents, Other: {} } };
    assert.match(upsertCodeScreen(other, { ...args, component: 'Other' }).error, /only this code component/);
    const shared = { ...base, publicAccess: { screenIds: [page.id] } };
    assert.match(upsertCodeScreen(shared, args).error, /signed-in/);
    section.children.push({ type: 'text', props: { text: 'Keep me' } });
    assert.match(upsertCodeScreen(base, args).error, /only this code component/);
});
