'use strict';
/** The same session boundary as the tenant isolation matrix. Routers, user
 * directory, published definitions, app databases and memberships are real.
 * Each user belongs to one of two separate organisations. */
const assert = require('node:assert/strict');
const { serve } = require('./routeHarness');

function person(name, org, owner = false) {
    return { id: 'rules-' + org + '-' + name, username: name + '-' + org, email: name + '@' + org + '.test',
        role: 'user', organizationId: org, orgRole: owner ? 'org_admin' : 'member', groups: [] };
}

const orgs = ['rules-north', 'rules-south'].map(org => ({
    org, owner: person('author', org, true), manager: person('lead', org), member: person('staff', org),
}));

const mount = '/api/studio-apps';

async function setup() {
    const users = require('../stores/userStore');
    const apps = require('../stores/studioAppStore');
    const data = require('../stores/studioAppDataStore');
    await users.initDB();
    await apps.initDB();
    await data.initDB();
    for (const { org, owner, manager, member } of orgs) {
        await users.createOrganization({ id: org, name: org }, { autoGrantTrial: false });
        for (const who of [owner, manager, member]) await users.createUser({ ...who, passwordHash: 'x' });
    }
    const router = require('express').Router();
    router.use(require('../routes/studioAppData'));
    router.use(require('../routes/studioAppsRun'));
    router.use(require('../routes/studioAppFiles'));
    return serve(mount, router);
}

async function newFixture(api, people, definition) {
    const apps = require('../stores/studioAppStore');
    const data = require('../stores/studioAppDataStore');
    const { owner, manager, member, org } = people;
    const app = await apps.createStudioApp({ userId: owner.id, organizationId: org, name: 'Business rules ' + org });
    assert.ok((await apps.saveDefinition(app.id, owner.id, definition)).ok);
    await data.addMember(app.id, owner.id, manager.id, 'manager');
    await data.addMember(app.id, owner.id, member.id, 'member');
    const request = (user, method, path, body) => api.call(method, mount + '/' + app.id + path, { user, body });
    const checked = async (user, method, path, body, status = 200) => {
        const res = await request(user, method, path, body);
        assert.equal(res.status, status, [user.username, method, path, res.status, res.text.slice(0, 750)].join(' '));
        return res.body;
    };
    const schema = async () => checked(owner, 'GET', '/schema');
    const save = async (model, expectedVersion, extra = {}) => checked(owner, 'PUT', '/schema', { model, expectedVersion, ...extra });
    const publish = async () => assert.equal(await apps.setStudioAppPublished(app.id, true, owner.id, [], org, definition), true);
    return { ...people, app, checked, request, schema, save, publish };
}

module.exports = { orgs, setup, newFixture };
