// @typecheck
/**
 * routes/projects/sidebarPins.mts over a real Express app (testUtils/routeHarness) with the real store over PGlite
 * and a fake role gate: a person pins a project they have a role on, sees only their own pins, and a project they
 * have no role on answers 404.
 *
 * Run: cd server && node --test routes/projects/sidebarPins.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { serve } = require('../../testUtils/routeHarness');
const { pgliteDb, createProjectScopedSchema } = require('../../testUtils/pgliteDb');
const { fakeRequireProjectRole } = require('../../testUtils/projectRoleGate');
const { makeProjectSidebarPins } = require('../../stores/projectSidebarPins.mts');
const { PROJECT_SIDEBAR_PINS_DDL } = require('../../stores/ddl/project-sidebar-pins-2026-11.js');
const { makeSidebarPinsRouter } = require('./sidebarPins.mts');

const who = (id) => ({ id, organizationId: 'org1', role: 'user' });
const ANN = who('ann');
const BEN = who('ben');
/** @type {Record<string, Record<string, 'owner' | 'editor' | 'viewer'>>} */
const ROLES = { p1: { ann: 'viewer', ben: 'owner' }, p2: { ann: 'editor' } };

const { pg, db } = pgliteDb();
const store = makeProjectSidebarPins(db);
const api = serve('/api/projects', makeSidebarPinsRouter({ store: () => store, requireProjectRole: fakeRequireProjectRole(ROLES) }), { user: ANN });

before(() => createProjectScopedSchema(pg, PROJECT_SIDEBAR_PINS_DDL.join(';\n'), ['p1', 'p2', 'p3']));
after(async () => { await api.close(); await pg.close(); });

const pin = (user, id, pinned) => api.call('PUT', `/api/projects/${id}/sidebar-pin`, { body: { pinned }, user });
const list = (user) => api.call('GET', '/api/projects/sidebar-pins', { user });

test('a viewer pins a project and sees it in their own list; unpinning takes it out', async () => {
    assert.deepStrictEqual((await list(ANN)).body, { projectIds: [] });
    const res = await pin(ANN, 'p2', true);
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(res.body, { projectId: 'p2', pinned: true });
    assert.strictEqual((await pin(ANN, 'p1', true)).status, 200);
    assert.deepStrictEqual((await list(ANN)).body, { projectIds: ['p2', 'p1'] });
    assert.deepStrictEqual((await list(BEN)).body, { projectIds: [] }, 'pins are per person');
    assert.strictEqual((await pin(ANN, 'p2', false)).status, 200);
    assert.deepStrictEqual((await list(ANN)).body, { projectIds: ['p1'] });
});

test('a project the caller has no role on cannot be pinned', async () => {
    const res = await pin(ANN, 'p3', true);
    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual((await list(ANN)).body, { projectIds: ['p1'] });
});

test('the body says pin or unpin, nothing else', async () => {
    assert.strictEqual((await api.call('PUT', '/api/projects/p1/sidebar-pin', { body: { pinned: 'yes' }, user: ANN })).status, 400);
    assert.strictEqual((await api.call('PUT', '/api/projects/p1/sidebar-pin', { body: {}, user: ANN })).status, 400);
});
