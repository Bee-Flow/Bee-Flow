/**
 * The organisation-admin decisions of the document routes are taken IN the
 * organisation concerned: the house style of the caller's organisation, and a
 * team template or section of the caller's home organisation. The
 * organisation-admin permission held in another organisation decides neither.
 *
 * Run: cd server && node --test routes/studioDocuments.orgAdmin.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../testUtils/stubRequire');

const ADMIN_ORG = 'org-admin-here';
const calls = { setHouseStyle: [], unarchive: [] };
const restore = installResolveStub({
    '../auth/permissions': {
        requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
        requirePermission: () => (_req, _res, next) => next(),
        // The caller holds org_admin, but only in ADMIN_ORG.
        hasPermission: async (_userId, permission) => permission === 'org_admin',
        hasPermissionInOrg: async (_userId, permission, orgId) => permission === 'org_admin' && orgId === ADMIN_ORG,
    },
    '../stores/userStore': { getUser: async (id) => ({ id, organizationId: id === 'home-admin' ? ADMIN_ORG : 'org-member-only' }) },
    '../stores/documentStore': {
        unarchiveDocument: async (id, context) => { calls.unarchive.push(context); return true; },
        getDocument: async (id) => ({ id }),
    },
    '../core/documents/documentHouseStyle': {
        DEFAULT_STYLE: {}, FONT_STACKS: {}, MAX_LOGO_BYTES: 1, LOGO_MIME: [],
        deckOptionCatalog: () => ({}),
        getHouseStyle: async () => ({}),
        setHouseStyle: async (orgId, style) => { calls.setHouseStyle.push(orgId); return style; },
    },
    '../compliance/marking': { resolveMarking: async () => null },
    '../core/documents/renderFilledDocument': { renderFilledDocument: async () => ({}), houseStyleCssFor: async () => '' },
});
test.after(restore);
const { dispatcher } = require('../testUtils/routeHarness');
const dispatch = dispatcher(require('./studioDocuments'));
/** A session of `user`, whose session names `orgId` as their organisation. */
const as = (user, orgId) => ({ user: { id: user, organizationId: orgId } });

test('the house style is changed only by an organisation admin of that organisation', async () => {
    const other = await dispatch({ method: 'PUT', url: '/house-style', session: as('someone', 'org-member-only'), body: { enabled: true } });
    assert.equal(other.statusCode, 403);
    assert.deepEqual(calls.setHouseStyle, []);
    const read = await dispatch({ method: 'GET', url: '/house-style', session: as('someone', 'org-member-only') });
    assert.equal(read.body.editable, false);

    const own = await dispatch({ method: 'PUT', url: '/house-style', session: as('someone', ADMIN_ORG), body: { enabled: true } });
    assert.equal(own.statusCode, 200, JSON.stringify(own.body));
    assert.deepEqual(calls.setHouseStyle, [ADMIN_ORG]);
    assert.equal((await dispatch({ method: 'GET', url: '/house-style', session: as('someone', ADMIN_ORG) })).body.editable, true);
});

test('a team template counts its organisation admin by the caller\'s home organisation', async () => {
    calls.unarchive.length = 0;
    for (const user of ['member-elsewhere', 'home-admin']) {
        await dispatch({ method: 'POST', url: '/doc-1/unarchive', session: as(user, ADMIN_ORG), body: {} });
    }
    assert.deepEqual(calls.unarchive.map((c) => c.isAdmin), [false, true]);
});
