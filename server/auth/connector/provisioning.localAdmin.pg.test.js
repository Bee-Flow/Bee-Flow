// @typecheck
/**
 * An organisation administrator who signed up with a password, and whose
 * e-mail address is the Nextcloud administrator's, keeps that password when
 * the connector links the Nextcloud: ensureOrgAdminUser writes
 * provider='nextcloud_connector' onto the existing account, but the account
 * was not made by the connector, so the work-account password rules
 * (auth/secondFactorDuty.mts) do not apply to it. An administrator the
 * connector creates still falls under them.
 *
 * The real provisioning and users store over a real Postgres (PGlite).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/connector/provisioning.localAdmin.pg.test.js
 */

process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { initDB } = require('../../stores/user/schema');
const users = require('../../stores/user/users');
const { ensureOrgAdminUser } = require('./provisioning');
const { isSsoAccount, ssoPasswordSignInRefusal, enrolmentRequired } = require('../secondFactorDuty.mts');
const { opaquePasswordUsable } = require('../opaqueCredentialGuards');

const ORG = { id: 'org_firm' };

before(async () => {
    await initDB();
    await pg.query(`INSERT INTO organizations (id, name) VALUES ($1, 'Firm')`, [ORG.id]);
});
after(close);

test('a local administrator the connector links keeps password sign-in', async () => {
    assert.equal(await users.createUser({
        id: 'founder', username: 'founder@firm.test', email: 'founder@firm.test', passwordHash: '$2b$10$own-password',
        organizationId: ORG.id, orgRole: 'org_admin',
    }), true);

    await ensureOrgAdminUser(ORG, { ncAdminEmail: 'founder@firm.test', ncAdminUid: 'root' });

    const row = await users.getUser('founder');
    assert.equal(row?.provider, 'nextcloud_connector', 'the connector still marks the account it linked');
    assert.equal(row?.nc_uid, 'root');
    assert.equal(row?.auto_provisioned, false, 'the connector did not make this account');
    assert.equal(isSsoAccount(row), false);
    assert.equal(ssoPasswordSignInRefusal(row), null, 'its own password opens a session');
    assert.equal(enrolmentRequired(row, { isAdmin: false }, { platformRequired: false, orgRequired: false }), false);
});

test('a local administrator on OPAQUE keeps that sign-in after the link', async () => {
    assert.equal(await users.createUser({
        id: 'cofounder', username: 'cofounder@firm.test', email: 'cofounder@firm.test', organizationId: ORG.id, orgRole: 'member',
    }), true);
    await users.updateUser('cofounder', { opaqueRecord: 'record', kdfMode: 'opaque_v1' });

    await ensureOrgAdminUser(ORG, { ncAdminEmail: 'cofounder@firm.test', ncAdminUid: 'second-admin' });

    const row = await users.getUser('cofounder');
    assert.equal(row?.provider, 'nextcloud_connector');
    assert.equal(await opaquePasswordUsable('cofounder', row), true);
});

test('an administrator the connector creates is a work account', async () => {
    const created = await ensureOrgAdminUser(ORG, { ncAdminEmail: 'ncadmin@firm.test', ncAdminUid: 'ncadmin' });
    assert.ok(created?.id, 'the connector made an account');
    const row = await users.getUser(created.id);
    assert.equal(row?.provider, 'nextcloud_connector');
    assert.equal(row?.auto_provisioned, true);
    assert.equal(isSsoAccount(row), true);
    assert.equal(ssoPasswordSignInRefusal({ ...row, passwordHash: '$2b$10$set-later' }), 'password_signin_not_allowed');
});
