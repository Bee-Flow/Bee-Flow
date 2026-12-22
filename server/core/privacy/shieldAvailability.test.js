const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readActiveOrgPolicy, readMainPolicy } = require('./shieldAvailability');

test('only missing and explicitly disabled rows are inactive', async () => {
    let row = null;
    const store = { getConfigFresh: async () => row, getConfig: async () => { throw new Error('cache must not be used'); } };
    assert.equal(await readActiveOrgPolicy('fixture', store), null);
    row = { enabled: false, _draft: { monitorIntegrations: true } };
    assert.equal(await readActiveOrgPolicy('fixture', store), null);
    row = { enabled: true, monitorIntegrations: true };
    assert.equal(await readActiveOrgPolicy('fixture', store), row);
    for (const invalid of ['unreadable', {}, { enabled: 'false' }, { enabled: true, piiDetectionCategories: [null] },
        { enabled: true, piiDetectionConfidenceThreshold: 70 }, { enabled: true, toolPiiPolicy: { external: [] } }]) {
        row = invalid;
        await assert.rejects(readMainPolicy('fixture', store), { status: 503, code: 'shield_access_unavailable' });
        await assert.rejects(readActiveOrgPolicy('fixture', store), { status: 503, code: 'shield_access_unavailable' });
    }
});

test('draft test references must match the organisation and the identifier written by the editor', async () => {
    const id = randomUUID();
    const prefix = 'org_fixture_custom_data_tests_draft_';
    const read = key => readMainPolicy('fixture', { getConfigFresh: async () => ({ enabled: false, _draftTestsKey: key }) });
    assert.equal((await read(prefix + id))._draftTestsKey, prefix + id);
    for (const invalid of [
        'org_other_custom_data_tests_draft_' + id,
        prefix + '-'.repeat(36),
        prefix + 'a'.repeat(36),
        prefix + id + 'x',
        prefix + id.slice(0, 14) + '1' + id.slice(15),
        prefix + 'A' + id.slice(1),
    ]) {
        await assert.rejects(read(invalid), { status: 503, code: 'shield_access_unavailable' });
    }
});

test('a database error is typed as Shield policy unavailability', async () => {
    const store = { getConfigFresh: async () => { throw new Error('database unavailable'); } };
    await assert.rejects(readActiveOrgPolicy('fixture', store), { status: 503, code: 'shield_access_unavailable' });
});
