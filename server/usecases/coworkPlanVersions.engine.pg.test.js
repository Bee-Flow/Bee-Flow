// @typecheck
/**
 * The instructions of an item and the steps made from them, on the real stores and the real approval (PGlite): an edit
 * is never forgotten, also for steps that did not know what they were made from, and a version brought back
 * (./coworkPlanVersions.mts) brings its instructions back, also for rows from before they were kept.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/coworkPlanVersions.engine.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const USER = 'u-versions';
const { pg, store } = require('../core/cowork/coworkEngine.testkit').coworkOnEngine(USER);
const automationStore = require('../stores/automationStore');
const { attachPlan, approvePlan, planStateOf } = require('./coworkPlan.mts');
const { approveDefinition, restoreVersion } = require('./coworkPlanVersions.mts');
const { instructionsWith } = require('./coworkChangeWords.mts');

const definition = (/** @type {string} */ body) => ({
    schemaVersion: 1,
    trigger: { id: 'trg', type: 'trigger', kind: 'manual', output: {} },
    steps: [{ id: 'tell', type: 'notification', label: 'Send me the note', title: 'Note', body, channels: ['notification'] }],
    edges: [{ from: 'trg', to: 'tell' }],
    vars: {},
});
const item = async (/** @type {string} */ id) => /** @type {any} */ (await store.getSchedule(id));
const plan = async (/** @type {string} */ id) => planStateOf(await item(id));

/** An item with approved steps that were named by hand, so nothing is known of what they were made from. */
async function withSteps() {
    const automation = await automationStore.createAutomation({ userId: USER, title: 'Note', definition: definition('one'), triggerType: 'manual' });
    const { id } = /** @type {any} */ (await store.createSchedule({ userId: USER, title: 'Note', prompt: 'Send me the note.', enabledApps: [], repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() }));
    const attached = await attachPlan({ item: await item(id), automationId: automation.id });
    await approvePlan({ item: await item(id), fingerprint: /** @type {any} */ (attached.draft).fingerprint });
    return /** @type {string} */ (id);
}

/** A change its owner asked for, approved: new steps, and its line in the instructions. */
async function changed(/** @type {string} */ id, /** @type {string} */ line) {
    const now = await item(id);
    return approveDefinition({ item: now, definition: /** @type {any} */ (definition(line)), ...instructionsWith(now, { ownerBrief: line }) });
}

test('editing the instructions of steps that did not know theirs: the page keeps saying that the change is not in them', async () => {
    const id = await withSteps();
    assert.deepStrictEqual([(await item(id)).planBriefHash, (await plan(id)).stale], [null, false]);
    await store.updateSchedule(id, { title: 'Renamed', prompt: 'Send me the note.' });
    assert.strictEqual((await plan(id)).stale, false, 'nothing was edited');
    await store.updateSchedule(id, { prompt: 'Send me the note in French.' });
    assert.strictEqual((await plan(id)).stale, true);
    await store.updateSchedule(id, { prompt: 'Send me the note.' });
    assert.strictEqual((await plan(id)).stale, false, 'as they were');
    await store.updateSchedule(id, { enabledApps: ['gmail'] });
    assert.strictEqual((await plan(id)).stale, true, 'the apps are part of them');
});

test('a version brought back brings its instructions back, and nothing has to be made again', async () => {
    const id = await withSteps();
    await changed(id, 'Send me a second note.');
    assert.strictEqual((await item(id)).prompt, 'Send me the note.\n\nSend me a second note.');
    const back = await restoreVersion({ item: await item(id), version: 1 });
    assert.deepStrictEqual([back.instructions, back.stale, back.upToDate], ['restored', false, true]);
    assert.deepStrictEqual([(await item(id)).prompt, (await plan(id)).stale], ['Send me the note.', false]);
    // And forward again, with the apps and the AI it thought with then.
    await store.updateSchedule(id, { enabledApps: ['gmail'], modelTier: 'fast' });
    const again = await restoreVersion({ item: await item(id), version: 2 });
    const now = await item(id);
    assert.deepStrictEqual([again.instructions, now.prompt, now.enabledApps, now.modelTier], ['restored', 'Send me the note.\n\nSend me a second note.', [], 'thinking']);
});

test('steps from before instructions were kept: the first change keeps them, so undoing it brings them back', async () => {
    const id = await withSteps();
    await pg.query('UPDATE cowork_plans SET brief_json = NULL WHERE schedule_id = $1', [id]);
    await changed(id, 'Send me a second note.');
    assert.strictEqual((await restoreVersion({ item: await item(id), version: 1 })).instructions, 'restored');
    assert.strictEqual((await item(id)).prompt, 'Send me the note.');
});

test('an older version whose instructions are not known: they stay as they are, it says so, and they are in step', async () => {
    const id = await withSteps();
    await changed(id, 'Send me a second note.');
    await pg.query('UPDATE cowork_plans SET brief_json = NULL, brief_hash = NULL WHERE schedule_id = $1', [id]);
    const back = await restoreVersion({ item: await item(id), version: 1 });
    assert.deepStrictEqual([back.instructions, back.stale, (await plan(id)).stale], ['kept', false, false]);
    assert.strictEqual((await item(id)).prompt, 'Send me the note.\n\nSend me a second note.');
    await store.updateSchedule(id, { prompt: 'Something else.' });
    assert.strictEqual((await plan(id)).stale, true, 'from here on an edit is known');
});
