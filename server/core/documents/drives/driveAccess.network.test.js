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
    assert.deepEqual(e.details, { setting: 'NEXTCLOUD_ALLOW_PRIVATE_HOSTS' }, 'the setting to change, for every caller');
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

test('a Nextcloud on a literal private address the server does not allow is a 503 that says so, not a 500', async () => {
    const prev = process.env.NEXTCLOUD_ALLOW_PRIVATE_HOSTS;
    delete process.env.NEXTCLOUD_ALLOW_PRIVATE_HOSTS;
    try {
        const { nextcloudFetch } = require('../../../utils/nextcloudTarget');
        let thrown = null;
        try { await nextcloudFetch('http://127.0.0.1:9/remote.php/dav/files/ann/'); } catch (err) { thrown = err; }
        assert.ok(thrown, 'the host gate refuses before connecting');
        const e = await refusal(thrown);
        assert.equal(e.name, 'HttpError');
        assert.equal(e.status, 503);
        assert.equal(e.code, 'drive_address_refused');
        assert.equal(e.refusedHost, '127.0.0.1', 'the host to allow, kept off the details');
    } finally {
        if (prev === undefined) delete process.env.NEXTCLOUD_ALLOW_PRIVATE_HOSTS; else process.env.NEXTCLOUD_ALLOW_PRIVATE_HOSTS = prev;
    }
});

test('a refusal deeper in the cause chain (several addresses tried) is still the address refusal', async () => {
    const inner = Object.assign(new Error('Refused'), { code: 'EPRIVATEADDRESS', host: 'nc.lan' });
    const err = new TypeError('fetch failed');
    err.cause = new AggregateError([inner], 'connect failed');
    const e = await refusal(err);
    assert.equal(e.code, 'drive_address_refused');
});

test('a sign-in that failed because the address was refused says so, not "reconnect your account"', async () => {
    const linker = Object.assign(new Error('no working Nextcloud connection'), { code: 'linker_unavailable' });
    linker.cause = Object.assign(new Error('private'), { code: 'ENEXTCLOUDPRIVATEHOST', host: 'nc.lan' });
    const e = await refusal(linker);
    assert.equal(e.code, 'drive_address_refused');
    assert.equal(e.refusedHost, 'nc.lan');
});
