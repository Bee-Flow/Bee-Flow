'use strict';
// A drive that cannot be called at all answers as "not reachable", never as an internal error.
const test = require('node:test');
const assert = require('node:assert/strict');
const { onDrive } = require('./driveAccess.mts');

const viewer = { userId: 'u-net', orgId: 'o1' };

/** What a failed fetch throws: a TypeError whose cause names the reason. */
function fetchFailed(code) {
    const err = new TypeError('fetch failed');
    err.cause = Object.assign(new Error('refused'), { code });
    return err;
}

async function refusal(thrown) {
    try { await onDrive(viewer, 'nextcloud', async () => { throw thrown; }); } catch (e) { return e; }
    return null;
}

test('an internal address the server may not call is a 503 that says so', async () => {
    const e = await refusal(fetchFailed('EPRIVATEADDRESS'));
    assert.equal(e.name, 'HttpError');
    assert.equal(e.status, 503);
    assert.equal(e.code, 'drive_address_refused');
    assert.match(e.message, /NEXTCLOUD_ALLOW_PRIVATE_HOSTS/);
});

test('a connection that fails or times out is a 503 "could not be reached"', async () => {
    for (const thrown of [fetchFailed('ECONNREFUSED'), fetchFailed('ENOTFOUND'), Object.assign(new Error('timed out'), { name: 'TimeoutError' })]) {
        const e = await refusal(thrown);
        assert.equal(e.status, 503);
        assert.equal(e.code, 'drive_unavailable');
    }
});

test('any other error is passed on unchanged', async () => {
    const boom = new Error('boom');
    assert.equal(await refusal(boom), boom);
});
