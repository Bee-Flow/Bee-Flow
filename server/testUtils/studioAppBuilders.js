// @typecheck strict
'use strict';
/**
 * An organisation with an app owner, two plain members and an outsider, over PGlite, for the tests
 * of building an app with several people (routes/studioApps/builders.test.js and its siblings).
 * The routers are the real ones behind their real gates (./routeHarness.js); only the session
 * comes from outside. Call `useBuilderOrg()` at the top of a test file, before any store loads.
 */

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'builders-test-session-secret-0123456789abcdef';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'builders-test-master-key-0123456789abcdef0123456';

const ORG = 'org-builders';
const ORG_OTHER = 'org-builders-other';
/**
 * The owner holds manage_apps (an authoring role); the builders hold an authoring role too (a builder
 * works in the Studio, so only someone who can build apps is added: routes/studioApps/builders.mts),
 * but the app's builder role never makes them its owner. MEMBER is a plain member who cannot build.
 */
const OWNER = { id: 'u-builders-owner', username: 'builders-owner', displayName: 'Olga Owner', email: 'owner@builders.test', organizationId: ORG, role: 'user', orgRole: 'org_admin', groups: [] };
const BUILDER = { id: 'u-builders-one', username: 'builders-one', displayName: 'Bea Builder', email: 'one@builders.test', organizationId: ORG, role: 'user', orgRole: 'agent_editor', groups: [] };
const BUILDER_TWO = { id: 'u-builders-two', username: 'builders-two', displayName: 'Ben Builder', email: 'two@builders.test', organizationId: ORG, role: 'user', orgRole: 'agent_editor', groups: [] };
const MEMBER = { id: 'u-builders-member', username: 'builders-member', displayName: 'Mia Member', email: 'member@builders.test', organizationId: ORG, role: 'user', orgRole: 'member', groups: [] };
const OUTSIDER = { id: 'u-builders-out', username: 'builders-out', email: 'out@builders.test', organizationId: ORG_OTHER, role: 'user', orgRole: 'org_admin', groups: [] };

function useBuilderOrg() {
    const { usePglitePool } = require('./pglitePool');
    const { close } = usePglitePool();
    const h = require('./routeHarness');
    /** @type {Array<{ close: () => Promise<void> }>} */
    const servers = [];
    return {
        h,
        /** Create the organisations and people, and one app of the owner; answers its id. */
        async setup(/** @type {Record<string, unknown>} */ app = {}) {
            const userStore = require('../stores/userStore');
            await userStore.initDB();
            for (const [id, name] of [[ORG, 'Builders org'], [ORG_OTHER, 'Other org']]) {
                await userStore.createOrganization({ id, name }, { autoGrantTrial: false });
            }
            for (const u of [OWNER, BUILDER, BUILDER_TWO, MEMBER, OUTSIDER]) await userStore.createUser({ ...u, passwordHash: 'x' });
            const studioAppStore = require('../stores/studioAppStore');
            await studioAppStore.initDB();
            const created = await studioAppStore.createStudioApp({ userId: OWNER.id, organizationId: ORG, name: 'Built together', ...app });
            return created.id;
        },
        /** Serve a router at /api/studio-apps; closed by `close()`. */
        serve(/** @type {import('express').Router} */ router) {
            const api = h.serve('/api/studio-apps', router, { user: OWNER });
            servers.push(api);
            return api;
        },
        async close() {
            for (const s of servers) await s.close();
            await close();
        },
    };
}

module.exports = { useBuilderOrg, ORG, OWNER, BUILDER, BUILDER_TWO, MEMBER, OUTSIDER };
