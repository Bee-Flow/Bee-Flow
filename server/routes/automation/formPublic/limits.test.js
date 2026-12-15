'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { visitorLimiter, tokenLimiter, pollLimiter, uploadLimiter } = require('./limits');

const request = id => ({
    ip: '192.0.2.4',
    session: id ? { user: { id } } : {},
    params: { token: 'intake' },
});

function allowed(limiter, req) {
    return new Promise(resolve => {
        const res = {
            set: (k, v) => { assert.equal(k, 'Retry-After'); assert.ok(Number(v) > 0); },
            status: status => { assert.equal(status, 429); return res; },
            json: () => resolve(false),
        };
        limiter(req, res, () => resolve(true));
    });
}

test('500 signed-in colleagues behind one proxy can each open and submit the same form', async () => {
    for (let i = 0; i < 500; i += 1) {
        const req = request(`member-${i}`);
        for (const limiter of [visitorLimiter, tokenLimiter, uploadLimiter, visitorLimiter, tokenLimiter]) {
            assert.ok(await allowed(limiter, req));
        }
    }
});

test('status reads do not spend the submission budget, and the member limit is enforced', async () => {
    const req = request('filler');
    for (let i = 0; i < 100; i += 1) assert.ok(await allowed(pollLimiter, req));
    for (let i = 0; i < 60; i += 1) assert.ok(await allowed(visitorLimiter, req));
    assert.equal(await allowed(visitorLimiter, req), false);
    assert.ok(await allowed(visitorLimiter, request('colleague')));
});

test('anonymous requests still share the IP budget, including polling', async () => {
    for (let i = 0; i < 60; i += 1) assert.ok(await allowed(visitorLimiter, request()));
    assert.equal(await allowed(pollLimiter, request()), false);
});
