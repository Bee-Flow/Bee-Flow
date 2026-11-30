'use strict';

process.env.NODE_ENV = 'test';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { pg, close } = usePglitePool();
const { initDB } = require('./schema');
const { directoryNamesByIds, findOrgMembersByIdentity } = require('./directoryNames.mts');

before(async () => {
    await initDB();
    await pg.exec(`
        INSERT INTO users (id, username, "displayName", email, "azureUserId", "organizationId", status) VALUES
          ('ann', 'ann', 'Ann', 'ann@firm.test', 'aaaaaaaa-0000-0000-0000-000000000001', 'org1', 'active'),
          ('bob', 'bob@firm.test', NULL, 'Bob@Firm.test', NULL, 'org1', 'active'),
          ('left', 'left', 'Left', 'left@firm.test', 'aaaaaaaa-0000-0000-0000-000000000003', 'org1', 'inactive'),
          ('other', 'other', 'Other', 'other@firm.test', 'aaaaaaaa-0000-0000-0000-000000000004', 'org2', 'active');
    `);
});
after(close);

test('names of active members only, never an e-mail address', async () => {
    assert.deepEqual(await directoryNamesByIds('org1', ['ann', 'bob', 'left', 'other', 'nobody']),
        [{ id: 'ann', name: 'Ann' }, { id: 'bob', name: 'bob' }]);
    assert.deepEqual(await directoryNamesByIds('org1', []), []);
});

test('matches the Entra object id first, the account e-mail otherwise, inside one organisation', async () => {
    assert.deepEqual(await findOrgMembersByIdentity('org1', {
        objectIds: ['AAAAAAAA-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000004'],
        emails: ['bob@firm.test', 'other@firm.test'],
    }), ['ann', 'bob']);
    assert.deepEqual(await findOrgMembersByIdentity('org1', {}), []);
});
