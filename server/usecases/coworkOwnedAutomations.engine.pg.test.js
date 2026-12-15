// @typecheck
/**
 * The automations Cowork makes for an item are Cowork's, on the real stores (PGlite): they are in none of the lists that
 * show a person their automations, Cowork still runs, approves and restores them by id, and deleting the item deletes
 * them, the earlier plans of the item included, while an automation its owner chose as the steps themselves stays.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/coworkOwnedAutomations.engine.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const USER = 'u-cowork-owned';
const { pg, store } = require('../core/cowork/coworkEngine.testkit').coworkOnEngine(USER);
const automationStore = require('../stores/automationStore');
const { attachPlan, approvePlan, planStateOf } = require('./coworkPlan.mts');
const { approveDefinition, restoreVersion } = require('./coworkPlanVersions.mts');

const definition = (/** @type {string} */ body) => ({
    schemaVersion: 1,
    trigger: { id: 'trg', type: 'trigger', kind: 'manual', output: {} },
    steps: [{ id: 'tell', type: 'notification', label: 'Send me the note', title: 'Note', body, channels: ['notification'] }],
    edges: [{ from: 'trg', to: 'tell' }],
    vars: {},
});
const item = async (/** @type {string} */ id) => /** @type {any} */ (await store.getSchedule(id));
const newItem = async () => /** @type {string} */ (/** @type {any} */ (await store.createSchedule({ userId: USER, title: 'Note', prompt: 'Send me the note.', enabledApps: [], repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 86_400_000).toISOString() })).id);
/** An automation of the owner's, Cowork's own for `itemId` when given (as the planner, a template or a hand-over make it). */
const automation = (/** @type {string} */ title, /** @type {string | null} */ itemId = null) => automationStore.createAutomation({ userId: USER, title, definition: definition(title), triggerType: 'manual', coworkScheduleId: itemId });
const listed = async () => (await automationStore.getAutomationsForUser(USER)).map((/** @type {any} */ a) => a.title);
const exists = async (/** @type {string} */ id) => (await pg.query('SELECT 1 FROM automations WHERE id = $1', [id])).rows.length === 1;

/** The item's steps as Cowork makes them: its own automation, named as its plan and approved. */
async function withCoworkSteps(/** @type {string} */ id, /** @type {string} */ title) {
    const own = await automation(title, id);
    await store.attachPlanAutomation(id, own.id);
    const state = await planStateOf(await item(id));
    await approvePlan({ item: await item(id), fingerprint: /** @type {any} */ (state.draft).fingerprint });
    return own;
}

test('a Cowork-own automation is not among its owner\'s automations; their own one is', async () => {
    const id = await newItem();
    const own = await automation('Cowork steps', id);
    await automation('My automation');
    const names = await listed();
    assert.ok(names.includes('My automation'));
    assert.ok(!names.includes('Cowork steps'), 'the list a person sees leaves Cowork\'s steps out');
    const read = await automationStore.getAutomation(own.id);
    assert.strictEqual(read?.coworkScheduleId, id, 'read by id, it is there and says whose it is');
});

test('Cowork approves its own steps and brings an earlier version back, as with any plan', async () => {
    const id = await newItem();
    const own = await withCoworkSteps(id, 'Versions');
    await approveDefinition({ item: await item(id), definition: /** @type {any} */ (definition('two')) });
    const back = await restoreVersion({ item: await item(id), version: 1 });
    assert.strictEqual(back.upToDate, true);
    const restored = await automationStore.getAutomation(own.id);
    assert.deepStrictEqual(/** @type {any} */ (restored?.definition).steps[0].body, 'Versions', 'version 1 is the steps again');
    assert.strictEqual(restored?.coworkScheduleId, id, 'and they are still Cowork\'s');
    assert.ok(!(await listed()).includes('Versions'));
});

test('deleting the item deletes the steps Cowork made for it, earlier plans too, and leaves the ones its owner chose', async () => {
    const id = await newItem();
    // Its owner first chose steps of their own, then Cowork made new ones twice.
    const chosen = await automation('Chosen by hand');
    const attached = await attachPlan({ item: await item(id), automationId: chosen.id });
    await approvePlan({ item: await item(id), fingerprint: /** @type {any} */ (attached.draft).fingerprint });
    const first = await automation('First made', id);
    assert.ok(await store.attachPlanAutomation(id, first.id, { replaceId: chosen.id }));
    const second = await automation('Second made', id);
    assert.ok(await store.attachPlanAutomation(id, second.id, { replaceId: first.id }));
    const other = await newItem();
    const othersOwn = await automation('Another item\'s steps', other);

    assert.strictEqual(await store.deleteSchedule(id), true);
    assert.deepStrictEqual(
        [await exists(first.id), await exists(second.id), await exists(chosen.id), await exists(othersOwn.id)],
        [false, false, true, true],
    );
    assert.ok((await listed()).includes('Chosen by hand'), 'the automation its owner chose is still theirs, in their list');
});

test('steps Cowork made for one item cannot be chosen as the steps of another', async () => {
    const first = await newItem();
    const own = await automation('Not yours to choose', first);
    const second = await newItem();
    await assert.rejects(attachPlan({ item: await item(second), automationId: own.id }), (/** @type {any} */ e) => e.status === 404);
    const state = await attachPlan({ item: await item(first), automationId: own.id });
    assert.ok(state.draft, 'its own item may name it');
});
