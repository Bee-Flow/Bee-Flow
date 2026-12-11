'use strict';

/**
 * The tool app_inspect_impact (goLive/inspect.mts): what the check would say, without a round or a
 * write, only for someone who may edit the app.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/inspect.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectImpact } = require('./inspect.mts');
const { variant, gateWorld } = require('./goLive.testkit');

const appsFor = (world) => ({
    getApp: async (id) => (id === 'app_1' ? { id, userId: 'owner', name: 'Orders', organizationId: 'org_1', sharedGroups: [], isPublished: true, publishedDefinition: world.published } : null),
    canWrite: (_app, userId) => userId === 'owner',
});

test('a wider table class shows as a line to acknowledge; nothing runs and nothing is written', async () => {
    const w = gateWorld();
    const v = variant((_d, m) => { m.tables[0].access.roles.sales.read = 'all'; });
    w.model = v.model;
    const out = await inspectImpact({ appId: 'app_1', userId: 'owner', def: v.def }, {}, w.deps, appsFor(w));
    assert.equal(out.ok, true);
    assert.ok(out.missingAcks.includes('table_wider:sales:orders.read'), JSON.stringify(out.missingAcks));
    assert.match(String(out.note), /person/);
    assert.deepEqual([w.roundRuns, w.reports.length, w.audits.length], [0, 0, 0]);
});

test('a draft stored before the canonicaliser filled a default, against the same live version, shows no difference', async () => {
    const { comparable } = require('./gateInputs.mts');
    // Saved once (canonical ids), then the canonicaliser learned two defaults the stored copy lacks.
    const saved = JSON.parse(JSON.stringify(comparable(variant().def)));
    delete saved.screens[0].sections[0].children[0].props.rowLimit;
    delete saved.screens[0].sections[0].children[0].props.emptyText;
    const w = gateWorld();
    w.published = JSON.parse(JSON.stringify(saved));
    const out = await inspectImpact({ appId: 'app_1', userId: 'owner', def: JSON.parse(JSON.stringify(saved)) }, {}, w.deps, appsFor(w));
    assert.deepEqual([out.lines, out.changes], [[], []]);
});

test('someone who cannot edit the app, or an app not saved yet, gets an error and no view', async () => {
    const w = gateWorld();
    const stranger = await inspectImpact({ appId: 'app_1', userId: 'other', def: variant().def }, {}, w.deps, appsFor(w));
    const unsaved = await inspectImpact({ def: variant().def }, {}, w.deps, appsFor(w));
    assert.ok(stranger.error && unsaved.error);
    assert.equal(stranger.ok, undefined);
});
