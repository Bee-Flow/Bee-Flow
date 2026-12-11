'use strict';
/**
 * What app code adds to the check before publication: the code events per role and the outbound
 * wirings in the access contract (each widening waits for an acknowledgement), and the files and
 * schemas sections of "What changes".
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/goLiveInputs.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { goLiveGate, previewGoLive } = require('../goLive/gate.mts');
const { computeImpact } = require('../goLive/impact.mts');
const { gateWorld, publishThrough } = require('../goLive/goLive.testkit');
const { timelineApp } = require('./code.testkit.mts');

const ACTIONS = {
    act_local: { kind: 'sequence', steps: [{ kind: 'toast', message: 'ok' }] },
    act_mail: { kind: 'sequence', steps: [{ kind: 'send_email', to: 'desk@example.test', subject: 'x', body: 'y' }] },
};
const WIRING = 'OrderTimeline.approve@cmp_a0000001';
const BASE = timelineApp([{ id: 'cmp_a0000001' }], { actions: ACTIONS });
/** A copy of one app (the same ids every time) with the instance's events, its roles and extra top-level keys. */
const app = (events, o = {}) => {
    const def = { ...structuredClone(BASE), ...(o.extra || {}) };
    const node = def.screens[0].sections[0].children[0];
    if (events) node.props.events = events;
    if (o.onlyFor) node.visibleToRoles = o.onlyFor;
    return def;
};
/** A gate world whose published version is `published`. */
function worldOf(published) {
    const w = gateWorld();
    w.published = published;
    w.snapshot = { ...w.snapshot, definition: published };
    return w;
}
const keysOf = (answer) => answer.body.goLive.missingAcks;

test('an event that newly sends data out of Bee Flow blocks publishing until a person acknowledges it', async () => {
    const w = worldOf(app({ approve: 'act_local' }));
    const next = app({ approve: 'act_mail' });
    const refused = await publishThrough(goLiveGate, w, next);
    assert.equal(refused.ok, false);
    assert.equal(refused.body.code, 'golive.needs_ack');
    const keys = keysOf(refused);
    assert.ok(keys.includes(`code_outbound:-:${WIRING}`), keys.join());
    const others = keys.filter((k) => k !== `code_outbound:-:${WIRING}`);
    assert.equal((await publishThrough(goLiveGate, w, next, { acks: others })).ok, false, 'the outbound line needs its own acknowledgement');
    assert.equal((await publishThrough(goLiveGate, w, next, { acks: keys })).ok, true);
});

test('a code event that newly makes an action reachable for a role is a widening; a role that does not see it gets no line', async () => {
    const w = worldOf(app(null));
    const answer = await publishThrough(goLiveGate, w, app({ approve: 'act_local' }));
    const keys = keysOf(answer);
    assert.ok(keys.includes(`code_event_gained:sales:${WIRING}->act_local`), keys.join());
    assert.ok(keys.includes(`code_event_gained:manager:${WIRING}->act_local`), keys.join());

    const hidden = await publishThrough(goLiveGate, worldOf(app(null)), app({ approve: 'act_local' }, { onlyFor: ['manager'] }));
    const hiddenKeys = keysOf(hidden);
    assert.ok(hiddenKeys.includes(`code_event_gained:manager:${WIRING}->act_local`), hiddenKeys.join());
    assert.ok(!hiddenKeys.some((k) => k.startsWith('code_event_gained:sales:')), hiddenKeys.join());

    const same = await publishThrough(goLiveGate, worldOf(app({ approve: 'act_local' })), app({ approve: 'act_local' }));
    assert.equal(same.ok, true, 'nothing new, nothing to acknowledge');
});

test('files and schemas are sections of "What changes", not a list of their own', async () => {
    const tree = (h) => `sha256:${h.repeat(64)}`;
    const before = app(null, { extra: { code: { tree: tree('a') } } });
    const after = app(null, { extra: { code: { tree: tree('b') } } });
    after.codeComponents.OrderTimeline.props.title.default = 'All orders';
    after.codeComponents.OrderTimeline.events.reject = {};
    const codeTrees = {
        before: [{ path: 'lib/sum.ts', sha256: 'x1' }, { path: 'components/OrderTimeline/index.tsx', sha256: 'x2' }],
        after: [{ path: 'lib/sum.ts', sha256: 'x1' }, { path: 'components/OrderTimeline/index.tsx', sha256: 'x3' }, { path: 'lib/fmt.ts', sha256: 'x4' }],
    };
    const impact = computeImpact({ publishedDef: before, publishedModel: {}, def: after, model: {}, codeTrees });
    assert.deepEqual(impact.sections.codeFiles.map((c) => [c.id, c.change]), [['components/OrderTimeline/index.tsx', 'changed'], ['lib/fmt.ts', 'added']]);
    assert.deepEqual(impact.sections.codeSchemas.map((c) => c.text), ['Component OrderTimeline: props, events changed.']);
    assert.ok(!impact.changes.some((c) => c.area === 'codeFile' || c.area === 'codeSchema'), 'not in the main list');
    assert.ok(impact.sections.codeFiles.every((c) => !('text' in c) || !c.text.includes('export')), 'paths only, never content');

    const without = computeImpact({ publishedDef: before, publishedModel: {}, def: after, model: {} });
    assert.deepEqual(without.sections.codeFiles.map((c) => c.text), ['The app code changed.']);

    const w = worldOf(before);
    w.deps.codeTrees = async (_appId, refs) => ({ before: refs.before ? codeTrees.before : null, after: refs.after ? codeTrees.after : null });
    const view = await previewGoLive({ app: { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: before }, def: after, actorId: 'owner' }, w.deps);
    assert.equal(view.impact.sections.codeFiles.length, 2);
});

test('two file lists compare per path, sorted: a new path is added, a gone one removed, another hash changed', () => {
    const { treeFileChanges } = require('./goLiveInputs.mts');
    const f = (path, sha256) => ({ path, sha256 });
    const changes = treeFileChanges([f('b.ts', '1'), f('c.ts', '2'), f('d.ts', '3')], [f('d.ts', '3'), f('c.ts', '9'), f('a.ts', '4')]);
    assert.deepEqual(changes.map((c) => [c.id, c.change, c.text]), [
        ['a.ts', 'added', 'File a.ts added.'], ['b.ts', 'removed', 'File b.ts removed.'], ['c.ts', 'changed', 'File c.ts changed.'],
    ]);
    assert.deepEqual(treeFileChanges([], []), []);
});
