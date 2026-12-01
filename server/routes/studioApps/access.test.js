// requireManageApps (bothGates): building an app asks the role's manage_apps AND the person's own App Studio
// grant. The /api/studio-apps mount lets everybody in an organisation with App Studio through (server/index.js
// requireAppsUse), so the people an app is published to open it without that grant; this gate keeps building
// with the group the org admin gave App Studio to.
const test = require('node:test');
const assert = require('node:assert');
const { bothGates } = require('./access');

/** A gate that passes when `ok`, else answers 403 with `error`. */
const gate = (ok, error) => (_req, res, next) => (ok ? next() : res.status(403).json({ error }));

/** What the combined gate did: 'next', or the status and error it answered with. */
function run(permission, grant) {
    let outcome = null;
    const res = { status(code) { outcome = { code }; return this; }, json(body) { outcome = { ...outcome, error: body.error }; return this; } };
    bothGates(gate(permission, "Permission 'manage_apps' required"), gate(grant, 'feature_disabled'))({}, res, () => { outcome = 'next'; });
    return outcome;
}

test('manage_apps and the App Studio grant: may build', () => {
    assert.strictEqual(run(true, true), 'next');
});

test('manage_apps outside the App Studio group: may not build', () => {
    assert.deepStrictEqual(run(true, false), { code: 403, error: 'feature_disabled' });
});

test('the App Studio grant without manage_apps: may not build either', () => {
    assert.deepStrictEqual(run(false, true), { code: 403, error: "Permission 'manage_apps' required" });
});

test('a failing permission gate (next with an error) stops before the grant', () => {
    let grantRan = false;
    let passed = null;
    bothGates((_req, _res, next) => next(new Error('boom')), () => { grantRan = true; })({}, {}, (err) => { passed = err; });
    assert.strictEqual(grantRan, false);
    assert.strictEqual(passed?.message, 'boom');
});
