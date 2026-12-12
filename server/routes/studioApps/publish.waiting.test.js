'use strict';

/**
 * The publish route's side of a publication that waits for its check (./publish.js): what it hands
 * the check to keep (only the fields publishing reads), and the resumer it registers, which publishes
 * that stored request again in any server process, after the trip through the database (JSON), as
 * the person who asked, with their audience, acknowledgements and reasons.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/publish.waiting.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const studioAppStore = require('../../stores/studioAppStore');
const appAudience = require('../../appStudio/appAudience');
const publish = require('./publish');
const { waitingResumer } = require('../../appStudio/goLive/waitingPublication.mts');

const gateInputs = [];
const audiences = [];
const saved = { gate: publish.checks.goLiveGate, get: studioAppStore.getStudioApp, canWrite: studioAppStore.canWriteStudioApp, audience: appAudience.setAppAudience };
test.before(() => {
    publish.checks.goLiveGate = async (input) => { gateInputs.push(input); return { ok: false, status: 202, body: { code: 'golive.pending' } }; };
    studioAppStore.getStudioApp = async (id) => ({ id, userId: 'owner', definition: {} });
    studioAppStore.canWriteStudioApp = (app, userId) => app.userId === userId;
    appAudience.setAppAudience = async (args) => {
        audiences.push([args.actorId, args.publishing, args.sharedGroups]);
        return args.goLiveGate({}, { organizationId: null });
    };
});
test.after(() => {
    publish.checks.goLiveGate = saved.gate;
    Object.assign(studioAppStore, { getStudioApp: saved.get, canWriteStudioApp: saved.canWrite });
    appAudience.setAppAudience = saved.audience;
});

test('the stored request publishes again as it was asked, after its trip through the database', async () => {
    const resume = waitingResumer();
    assert.equal(typeof resume, 'function', 'publish.js registers how a stored request is published again');
    const reasons = [{ kind: 'field', name: 'note', reason: 'Replaced by remarks' }];
    await resume('app_1', 'owner', { isPublished: true, sharedGroups: ['g1'], goLiveAcks: ['k'], removedNameReasons: reasons, somethingElse: 'never stored' });
    const stored = gateInputs[0].request;
    assert.deepEqual(stored, { isPublished: true, sharedGroups: ['g1'], goLiveAcks: ['k'], removedNameReasons: reasons }, 'only the fields publishing reads');

    await resume('app_1', 'owner', JSON.parse(JSON.stringify(stored)));
    const again = gateInputs[1];
    assert.deepEqual([again.actorId, again.acks, again.reasons, again.sharedGroups, again.request], ['owner', ['k'], reasons, ['g1'], stored]);
    assert.deepEqual(audiences, [['owner', true, ['g1']], ['owner', true, ['g1']]]);
});

test('a stored request of someone who no longer owns the app publishes nothing', async () => {
    const out = await waitingResumer()('app_1', 'someone_else', { isPublished: true });
    assert.deepEqual(out, { ok: false, status: 404, body: { code: 'app_not_found' } });
    assert.equal(audiences.length, 2);
});
