// requireCapability(id, { orgWide: true }): an organisation that has a capability lets everybody in it USE what was made
// with it, while requireCapability still asks the person's own grant (App Studio: build vs use).
const test = require('node:test');
const assert = require('node:assert');
const license = require('../../license/index');
const { buildKey } = require('../../utils/buildInfo');
const { requireCapability } = require('./entitlements');
const requireOrgCapability = (/** @type {string} */ id) => requireCapability(id, { orgWide: true });

const EMPTY = { core: [], beta: [], integration: [] };

/** A request whose session already holds the resolved snapshot (the resolver's own cache). */
function requestWith({ effective = EMPTY, orgAvailable = EMPTY }) {
    const ver = license.getServerLicenseVersion ? license.getServerLicenseVersion() : 0;
    const session = { isAuthenticated: true, user: { id: 'u1', organizationId: 'org1' } };
    session[buildKey(`_ent:u1:oorg1:v${ver}`)] = {
        expiresAt: Date.now() + 60_000,
        value: { mode: 'cloud', tier: 'enterprise', degraded: false, ceiling: orgAvailable, orgAvailable, effective, reasons: {} },
    };
    return { session };
}

/** What the gate did: 'next', or the status it answered with. */
async function run(gate, req) {
    let outcome = null;
    const res = { status(code) { outcome = code; return this; }, json() { return this; }, set() { return this; } };
    await gate(req, res, (err) => { outcome = err ? 'error' : 'next'; });
    return outcome;
}

const ORG_HAS_IT = { ...EMPTY, beta: ['app_studio'] };

test('somebody outside the App Studio group may use an app when the organisation has App Studio', async () => {
    assert.strictEqual(await run(requireOrgCapability('app_studio'), requestWith({ orgAvailable: ORG_HAS_IT })), 'next');
});

test('the same person may not build: requireCapability still asks the own grant', async () => {
    assert.strictEqual(await run(requireCapability('app_studio'), requestWith({ orgAvailable: ORG_HAS_IT })), 403);
});

test('an organisation without App Studio keeps everybody out', async () => {
    assert.strictEqual(await run(requireOrgCapability('app_studio'), requestWith({})), 403);
});

test('a person with the grant passes both gates', async () => {
    const req = () => requestWith({ effective: ORG_HAS_IT, orgAvailable: ORG_HAS_IT });
    assert.strictEqual(await run(requireOrgCapability('app_studio'), req()), 'next');
    assert.strictEqual(await run(requireCapability('app_studio'), req()), 'next');
});
