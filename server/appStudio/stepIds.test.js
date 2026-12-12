'use strict';

/**
 * Stable step ids (`sid`, schema 4): canonicalize, the version a definition with one needs, the
 * step diff that names steps by sid, and saved test paths that follow their step.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/stepIds.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { canonicalizeAppDefinition } = require('./canonicalize');
const { seedStepIds, stepIndex, hasStepIds, STEP_ID_SINCE } = require('./stepIds.mts');
const { diffDefinitionSteps } = require('./stepDiff.mts');
const { pinTestSpec, resolveTestSpec } = require('./stepRefs.mts');
const { applyPartEdits } = require('./definitionParts.mts');
const { normaliseTestSpec } = require('./appTests/testSpec.mts');
const { isNewerSchemaVersion } = require('../shared/appDefinition/schemaEnvelope.mjs');
const { schemaNewerError } = require('./schemaSince.mts');
const { SCHEMA_VERSION_CURRENT } = require('./componentSpecs');

const toast = (message) => ({ kind: 'toast', message });
const ACTION = () => ({ kind: 'sequence', steps: [toast('one'), toast('two'), { kind: 'condition', expr: 'true', then: [toast('three')] }, toast('four')] });
const defWith = (action) => ({
    schemaVersion: 2, meta: { name: 'Steps' }, roles: [],
    screens: [{ id: 'scr_home01', name: 'Home', sections: [{ id: 'sec_main01', layout: 'stack', children: [] }] }],
    actions: { act_steps1: action },
});
const canon = (def) => canonicalizeAppDefinition(def).def;
const seeded = () => {
    const action = ACTION();
    seedStepIds(action, 'act_steps1');
    return canon(defWith(action));
};

test('a definition without sids keeps its bytes and its version', () => {
    const plain = canon(defWith(ACTION()));
    assert.equal(hasStepIds(plain), false);
    assert.equal(plain.schemaVersion, 2);
    assert.equal(JSON.stringify(canon(plain)), JSON.stringify(plain));
});

test('a seeded action keeps its sids, a new step gets one, a copied sid is replaced, and the app needs schema 4', () => {
    const def = seeded();
    assert.equal(def.schemaVersion, STEP_ID_SINCE);
    const sids = stepIndex(def.actions.act_steps1).map((at) => at.sid);
    assert.equal(sids.length, 5);
    assert.equal(new Set(sids).size, 5, 'unique within the action');
    assert.equal(JSON.stringify(canon(def)), JSON.stringify(def), 'a fixed point');

    const next = structuredClone(def);
    next.actions.act_steps1.steps.splice(1, 0, toast('new'), { ...next.actions.act_steps1.steps[0] });
    const again = stepIndex(canon(next).actions.act_steps1);
    assert.equal(again[0].sid, sids[0], 'the first copy keeps its sid');
    assert.ok(again[1].sid && !sids.includes(again[1].sid), 'the new step gets a fresh sid');
    assert.ok(again[2].sid && again[2].sid !== sids[0], 'the copy gets its own');
    assert.deepEqual(again.slice(3).map((at) => at.sid), sids.slice(1), 'the others keep theirs');
});

test('an older install refuses an app with sids: 422 schema_newer', () => {
    const def = seeded();
    // An install that reads up to schema 3 sees a newer definition...
    assert.equal(isNewerSchemaVersion(def, 3), true);
    assert.equal(isNewerSchemaVersion(def, STEP_ID_SINCE), false);
    // ...and answers a save, publish or import of it with the 422 this install gives a newer one.
    const err = schemaNewerError({ ...def, schemaVersion: SCHEMA_VERSION_CURRENT + 1 });
    assert.equal(err.status, 422);
    assert.equal(err.code, 'schema_newer');
    assert.equal(canonicalizeAppDefinition({ ...def, schemaVersion: SCHEMA_VERSION_CURRENT + 1 }).refused, 'schema_newer');
});

test('the step diff names steps by sid, also after a step was inserted before them', () => {
    const before = seeded();
    const after = structuredClone(before);
    const steps = after.actions.act_steps1.steps;
    steps.unshift(toast('inserted'));
    steps[3].then[0].message = 'three, changed';
    const now = canon(after);
    const was = stepIndex(before.actions.act_steps1);
    const diff = diffDefinitionSteps(before, now).actions.act_steps1;
    assert.equal(diff.action, 'changed');
    assert.deepEqual(diff.added.map((s) => s.path), ['steps[0]']);
    assert.deepEqual(diff.removed, []);
    assert.deepEqual(diff.moved, [], 'pushed down is not moved');
    assert.deepEqual(diff.changed.map((s) => [s.sid, s.path, s.fields]), [[was[3].sid, 'steps[3].then[0]', ['message']]]);

    const moved = structuredClone(now);
    const last = moved.actions.act_steps1.steps.pop();
    moved.actions.act_steps1.steps[3].then.push(last);
    const into = diffDefinitionSteps(now, moved).actions.act_steps1;
    assert.deepEqual(into.moved.map((s) => [s.sid, s.from, s.path]), [[last.sid, 'steps[4]', 'steps[3].then[1]']]);
    assert.deepEqual(into.changed, []);
});

test('a test on step 3 still tests the same step after a step is inserted before it', () => {
    const def = seeded();
    const action = def.actions.act_steps1;
    const spec = { expect: [{ path: 'steps[3].status', op: 'is', value: 'ok' }, { path: 'vars.x', op: 'is', value: 1 }] };
    const stored = pinTestSpec(spec, action);
    const third = stepIndex(action).find((at) => at.path === 'steps[3]').sid;
    assert.deepEqual(stored.expect.map((e) => e.path), [`@${third}.status`, 'vars.x']);

    const inserted = structuredClone(def);
    inserted.actions.act_steps1.steps.splice(1, 0, toast('before it'));
    const next = canon(inserted).actions.act_steps1;
    const run = resolveTestSpec(stored, next);
    assert.deepEqual(run.expect.map((e) => e.path), ['steps[4].status', 'vars.x']);
    assert.equal(next.steps[4].sid, third);
    assert.equal(normaliseTestSpec({ name: 't', ...run }, next, 'act_steps1').error, undefined);

    const gone = structuredClone(next);
    gone.steps.splice(4, 1);
    const stale = normaliseTestSpec({ name: 't', ...resolveTestSpec(stored, gone) }, gone, 'act_steps1');
    assert.match(stale.error, /expect\[0\]/, 'a step that is gone makes the test stale, never a pass');
});

test('the test runner reads a saved test through its pinned steps: it checks the step that moved', () => {
    const { actionTestKind } = require('./appTests/kinds/action.mts');
    const { loosenRefusal } = require('./appTests/loosening.mts');
    const def = seeded();
    const target = { actionId: 'act_steps1' };
    const saved = actionTestKind.check(def, target, { name: 't', expect: [{ path: 'steps[3].status', op: 'is', value: 'ok' }] });
    const third = stepIndex(def.actions.act_steps1).find((at) => at.path === 'steps[3]').sid;
    assert.deepEqual(saved.spec.expect.map((e) => e.path), [`@${third}.status`], 'stored pinned to the step');

    const inserted = structuredClone(def);
    inserted.actions.act_steps1.steps.splice(0, 0, toast('first now'));
    const next = canon(inserted);
    assert.deepEqual(actionTestKind.asRun(next, target, saved.spec).expect.map((e) => e.path), ['steps[4].status']);
    const again = actionTestKind.check(next, target, { name: 't', ...saved.spec });
    assert.equal(again.error, undefined, 'the check before a run reads it back');
    assert.deepEqual(again.spec, saved.spec, 'and it stores the same pins');
    // The AI re-saving the same test with the plain path it sees now loosens nothing.
    const row = { spec: saved.spec, confirmedBy: null, intent: null };
    const write = { def: next, target, name: 't', spec: actionTestKind.check(next, target, { name: 't', expect: [{ path: 'steps[4].status', op: 'is', value: 'ok' }] }).spec, intent: null };
    assert.equal(loosenRefusal(actionTestKind, row, write), null);
});

test('a per-part save of an action gives its steps sids', () => {
    const base = canon(defWith(ACTION()));
    const out = canon(applyPartEdits(base, [{ part: 'action:act_steps1', content: ACTION() }]));
    assert.equal(stepIndex(out.actions.act_steps1).every((at) => at.sid), true);
    assert.equal(out.schemaVersion, STEP_ID_SINCE);
});
