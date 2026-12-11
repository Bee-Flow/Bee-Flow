/**
 * An organisation's own Investigate limits (./researchOrgLimits.mts): at or below the instance's RESEARCH_* values,
 * clamped when saved and again when read, empty = the instance value, a switch only off, a role tier only one the
 * organisation has configured.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchOrgLimits.test.js
 */

'use strict';

const { test, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    researchLimitsFor, applyOverrides, normalizeOverrides, prepareOverrides, tierOptionsOf, orgResearchSettings,
    saveOrgResearchSettings, clampToInstance, NUMBER_FIELDS, SWITCH_FIELDS, ROLE_FIELDS,
} = require('./researchOrgLimits.mts');
const { researchLimits } = require('./researchLimits.mts');
const { forgetResearchOverrides, researchOverridesKey } = require('../../../../core/llm/researchOrgOverrides.mts');

const ENV = ['RESEARCH_MAX_STEPS', 'RESEARCH_MAX_TOKENS', 'RESEARCH_REVIEW', 'RESEARCH_CLARIFY', 'RESEARCH_PARALLEL', 'RESEARCH_TIER_PLANNER'];
const saved = Object.fromEntries(ENV.map((n) => [n, process.env[n]]));
beforeEach(() => { for (const n of ENV) delete process.env[n]; forgetResearchOverrides(); });
afterEach(() => {
    for (const n of ENV) {
        if (saved[n] === undefined) delete process.env[n];
        else process.env[n] = saved[n];
    }
});

/** A config store in memory that counts its reads. */
function memoryStore(rows = {}) {
    const store = {
        rows, reads: 0, broken: false,
        getConfig: async (key) => { store.reads++; if (store.broken) throw new Error('offline'); return rows[key] ?? null; },
        setConfig: async (key, value) => { rows[key] = value; },
    };
    return store;
}

const TIER_MAP = {
    auto: { modelId: 'm-auto' }, fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-think' }, pro: { modelId: 'm-deep' },
    swarm: { modelId: 'm-swarm' }, writer: { modelId: '' }, 'custom:legal': { modelId: 'm-legal', label: 'Legal', custom: true },
};

test('the clamp: at or below the instance; 0 (unlimited) only where the instance is unlimited', () => {
    assert.equal(clampToInstance(undefined, 5), 5);
    assert.equal(clampToInstance(3, 5), 3);
    assert.equal(clampToInstance(50, 5), 5);
    assert.equal(clampToInstance(0, 5), 5);
    assert.equal(clampToInstance(0, 0), 0);
    assert.equal(clampToInstance(1234, 0), 1234);
});

test('empty is the instance: no row, an empty row and a broken store all give the instance limits', async () => {
    const instance = researchLimits();
    assert.deepEqual(await researchLimitsFor('org-a', memoryStore()), instance);
    forgetResearchOverrides();
    assert.deepEqual(await researchLimitsFor('org-a', memoryStore({ [researchOverridesKey('org-a')]: {} })), instance);
    forgetResearchOverrides();
    const broken = memoryStore();
    broken.broken = true;
    assert.deepEqual(await researchLimitsFor('org-a', broken), instance);
    assert.deepEqual(await researchLimitsFor(null, memoryStore()), instance);
});

test('clamped on read: a row saved before the instance ceiling went down never exceeds it', async () => {
    process.env.RESEARCH_MAX_STEPS = '4';
    process.env.RESEARCH_MAX_TOKENS = '0';
    const store = memoryStore({ [researchOverridesKey('org-a')]: {
        numbers: { maxSteps: 9, parallel: 2, maxTokens: 300_000, workerRounds: -1, callsPerRound: 'lots' },
        switches: { review: false, clarify: true },
        tiers: { planner: 'thinking', reviewer: 42 },
    } });
    const l = await researchLimitsFor('org-a', store);
    assert.equal(l.maxSteps, 4);
    assert.equal(l.parallel, 2);
    assert.equal(l.maxTokens, 300_000);
    assert.equal(l.workerRounds, researchLimits().workerRounds);
    assert.equal(l.callsPerRound, researchLimits().callsPerRound);
    assert.equal(l.review, false);
    assert.equal(l.clarify, true);
    assert.equal(l.tiers.planner, 'thinking');
    assert.equal(l.tiers.reviewer, 'fast');
});

test('a switch the instance has off stays off, whatever the row says', () => {
    process.env.RESEARCH_CLARIFY = '0';
    const l = applyOverrides(researchLimits(), normalizeOverrides({ switches: { clarify: true } }));
    assert.equal(l.clarify, false);
});

test('memoised per organisation; a save drops the memo', async () => {
    const store = memoryStore();
    await researchLimitsFor('org-a', store);
    await researchLimitsFor('org-a', store);
    assert.equal(store.reads, 1);
    await saveOrgResearchSettings('org-a', { numbers: { maxSteps: 2 } }, 'ada', { store, tierMap: async () => TIER_MAP });
    assert.equal((await researchLimitsFor('org-a', store)).maxSteps, 2);
    assert.equal(store.reads, 2);
});

test('clamped on write: above the ceiling is the ceiling, unlimited under a ceiling is the instance, null is empty', () => {
    process.env.RESEARCH_MAX_TOKENS = '0';
    const o = prepareOverrides({
        numbers: { maxSteps: 99, parallel: 0, maxTokens: 0, maxMinutes: 3, workerRounds: null },
        switches: { review: false, clarify: true },
        tiers: { planner: 'thinking', writer: null, analysis: '' },
    }, researchLimits(), new Set(['fast', 'thinking']));
    assert.deepEqual(o.numbers, { maxSteps: 5, maxTokens: 0, maxMinutes: 3 });
    assert.deepEqual(o.switches, { review: false });
    assert.deepEqual(o.tiers, { planner: 'thinking' });
});

test('a tier this organisation has not configured is refused with a 400', () => {
    assert.throws(() => prepareOverrides({ tiers: { writer: 'deep_thinking' } }, researchLimits(), new Set(['fast'])), (e) => {
        assert.equal(e.status, 400);
        assert.equal(e.code, 'research_tier_unknown');
        return true;
    });
    // The stored alias of a tier is the tier.
    const o = prepareOverrides({ tiers: { writerComplex: 'pro' } }, researchLimits(), new Set(['deep_thinking']));
    assert.deepEqual(o.tiers, { writerComplex: 'deep_thinking' });
});

test('the tier choices: tiers with a model, not Auto or Investigate itself, aliases folded, custom tiers by name', () => {
    assert.deepEqual(tierOptionsOf(TIER_MAP), [
        { key: 'fast', label: null }, { key: 'thinking', label: null }, { key: 'deep_thinking', label: null },
        { key: 'custom:legal', label: 'Legal' },
    ]);
});

test('the admin view: org, instance and effective per field, and the tier choices', async () => {
    process.env.RESEARCH_PARALLEL = '3';
    const store = memoryStore({ [researchOverridesKey('org-a')]: { numbers: { parallel: 7, maxSteps: 2 }, switches: { review: false }, tiers: { planner: 'thinking' } } });
    const view = await orgResearchSettings('org-a', { store, tierMap: async () => TIER_MAP });
    assert.equal(view.configured, true);
    assert.deepEqual(Object.keys(view.numbers), [...NUMBER_FIELDS]);
    assert.deepEqual(Object.keys(view.switches), [...SWITCH_FIELDS]);
    assert.deepEqual(Object.keys(view.tiers), [...ROLE_FIELDS]);
    assert.deepEqual(view.numbers.maxSteps, { org: 2, instance: 5, effective: 2 });
    assert.deepEqual(view.numbers.parallel, { org: 3, instance: 3, effective: 3 });
    assert.deepEqual(view.numbers.workerRounds, { org: null, instance: 6, effective: 6 });
    assert.deepEqual(view.switches.review, { org: false, instance: true, effective: false });
    assert.deepEqual(view.switches.clarify, { org: null, instance: true, effective: true });
    assert.deepEqual(view.tiers.planner, { org: 'thinking', instance: 'fast', effective: 'thinking' });
    assert.deepEqual(view.tiers.writer, { org: null, instance: 'thinking', effective: 'thinking' });
    assert.equal(view.tierOptions.length, 4);
});

test('a save stores the clamped row and answers with the view; a reset (empty body) clears it', async () => {
    const store = memoryStore();
    const deps = { store, tierMap: async () => TIER_MAP };
    const view = await saveOrgResearchSettings('org-a', { numbers: { maxSteps: 50 }, tiers: { planner: 'custom:legal' } }, 'ada', deps);
    assert.deepEqual(view.numbers.maxSteps, { org: 5, instance: 5, effective: 5 });
    assert.equal(view.tiers.planner.effective, 'custom:legal');
    const row = store.rows[researchOverridesKey('org-a')];
    assert.deepEqual([row.numbers, row.tiers, row.updatedBy], [{ maxSteps: 5 }, { planner: 'custom:legal' }, 'ada']);
    const reset = await saveOrgResearchSettings('org-a', {}, 'ada', deps);
    assert.deepEqual(reset.numbers.maxSteps, { org: null, instance: 5, effective: 5 });
    assert.equal(reset.tiers.planner.org, null);
});
