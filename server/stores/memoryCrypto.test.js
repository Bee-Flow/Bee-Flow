/**
 * memoryCrypto: which key opens a project row, and what happens to a row that
 * no key opens.
 *
 *   - a project row is keyed to the project's own organisation
 *     (projects.organization_id), not the reading user's;
 *   - a project row sealed under the author's organisation (before that rule)
 *     still opens while the transition window is open, and that read is counted;
 *   - a row that cannot be opened is counted on the result and logged, never
 *     left out without a trace.
 *
 * The escrow, user and project lookups are replaced through `_setDepsForTests`.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/memoryCrypto.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test, afterEach } = require('node:test');
const mc = require('./memoryCrypto');
const log = require('../telemetry/log');

/** A stable fake project key per (project, org). */
const projectKey = (projectId, orgId) => crypto.createHash('sha256').update(`pk|${orgId}|${projectId}`).digest();

/** A row of project memory sealed under `orgId`'s project key. */
function sealedProjectRow(id, projectId, orgId, userId = 'author') {
    const ctx = { encrypt: true, keys: mc.memoryKeys(projectKey(projectId, orgId)) };
    return { id, user_id: userId, project_id: projectId, type: 'fact', ...mc.sealFields(id, { content: `secret ${id}` }, ctx) };
}

function useDeps({ userOrg = 'org-user', projectOrg = 'org-project', legacy = [] } = {}) {
    const orgsAsked = [];
    mc._setDepsForTests({
        userOrgId: async () => userOrg,
        projectOrgId: async () => projectOrg,
        getProjectKey: async (projectId, orgId) => { orgsAsked.push(orgId); return projectKey(projectId, orgId); },
        getLegacyProjectKey: async (projectId, orgId) => { orgsAsked.push(orgId); return projectKey(projectId, orgId); },
        escrowKey: async () => null,
        noteLegacyUse: (kind, detail) => { legacy.push([kind, detail]); },
    });
    return orgsAsked;
}

afterEach(() => mc._setDepsForTests(null));

test('a project row opens with the key of the project\'s own organisation', async (t) => {
    t.mock.method(log, 'error', () => {});
    t.mock.method(log, 'warn', () => {});
    const orgsAsked = useDeps();
    const out = await mc.hydrateRows([sealedProjectRow('m1', 'p1', 'org-project')]);
    assert.equal(out.length, 1);
    assert.equal(out[0].content, 'secret m1');
    assert.equal(orgsAsked[0], 'org-project');
    assert.equal(mc.unreadableCount(out), 0);
});

test('the write context asks for the project key of the project\'s organisation', async () => {
    let asked = null;
    mc._setDepsForTests({
        projectOrgId: async () => 'org-project',
        resolveCrypto: async (opts) => { asked = opts; return { backgroundKey: crypto.randomBytes(32), encryptMemories: true }; },
    });
    const ctx = await mc.resolveWriteContext({ userId: 'u1', projectId: 'p1' });
    assert.equal(ctx.encrypt, true);
    assert.deepEqual(asked.projectKeyFor, { projectId: 'p1', orgId: 'org-project' });
});

test('a project row sealed under the author\'s organisation still opens, and the read is counted', async (t) => {
    t.mock.method(log, 'error', () => {});
    const legacy = [];
    useDeps({ legacy });
    const out = await mc.hydrateRows([sealedProjectRow('m2', 'p1', 'org-user')]);
    assert.equal(out[0]?.content, 'secret m2');
    assert.deepEqual(legacy.map(([k]) => k), ['fallback_key_read']);
});

test('a row no key opens is counted on the result and logged, not dropped without a trace', async (t) => {
    const errors = [];
    t.mock.method(log, 'error', (...a) => { errors.push(a.join(' ')); });
    useDeps();
    const rows = [sealedProjectRow('ok', 'p1', 'org-project'), sealedProjectRow('bad', 'p1', 'org-elsewhere')];
    const out = await mc.hydrateRows(rows);
    assert.deepEqual(out.map((r) => r.id), ['ok']);
    assert.equal(mc.unreadableCount(out), 1);
    assert.ok(errors.some((e) => e.includes('1 of 2 memories could not be opened')), errors.join('\n'));

    const kept = await mc.hydrateRows(rows, { keepUnreadable: true });
    assert.deepEqual(kept.map((r) => [r.id, !!r.unreadable]), [['ok', false], ['bad', true]]);
    assert.equal(mc.unreadableCount(kept), 1);
});

test('the unreadable count does not show up in the rows themselves', async () => {
    useDeps();
    const out = await mc.hydrateRows([{ id: 'plain', user_id: 'u', project_id: null, content: 'hi' }]);
    assert.deepEqual(Object.keys(out), ['0']);
    assert.equal(JSON.stringify(out).includes('unreadable'), false);
});
