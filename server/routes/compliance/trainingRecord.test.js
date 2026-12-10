'use strict';

/**
 * The Compliance Center's training record download (routes/compliance/trainingRecord.mts) with fake collaborators:
 * behind the compliance permission, format and dates checked, the file of the caller's own organisation.
 *
 * Run: cd server && node --test routes/compliance/trainingRecord.test.js
 */

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTrainingRecordRouter } = require('./trainingRecord.mts');
const { dispatcher } = require('../../testUtils/routeHarness');

function setup({ allowed = true } = {}) {
    const calls = [];
    const router = createTrainingRecordRouter({
        requireAuth: (_req, _res, next) => next(),
        requirePermission: (permission) => (_req, res, next) => (allowed && permission === 'admin_compliance' ? next() : res.status(403).json({ error: 'Forbidden' })),
        resolveOrgId: async () => 'org-a',
        makeFile: async (orgId, query, locale) => {
            calls.push({ orgId, query, locale });
            return { body: 'a,b\r\n', contentType: 'text/csv; charset=utf-8', filename: 'training-record-2026-12-10.csv' };
        },
    });
    return { calls, dispatch: dispatcher(router) };
}

test('format, dates and unknown parameters are refused before any file is made', async () => {
    const { calls, dispatch } = setup();
    for (const url of ['/iso/training/record?format=xlsx', '/iso/training/record?format=csv&from=2026-13-01', '/iso/training/record?format=pdf&orgId=other']) {
        const res = await dispatch({ method: 'GET', url });
        assert.equal(res.statusCode, 400, url);
        assert.equal(res.body.code, 'invalid_request', url);
    }
    const res = await dispatch({ method: 'GET', url: '/iso/training/record?format=csv&from=2026-12-01&to=2026-01-01' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'bad_range');
    assert.deepEqual(calls, []);
});

test('the file of the caller\'s organisation, in the asked language', async () => {
    const { calls, dispatch } = setup();
    const res = await dispatch({ method: 'GET', url: '/iso/training/record?format=csv&from=2026-01-01&to=2026-12-31&locale=nl' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, 'a,b\r\n');
    assert.deepEqual(calls, [{ orgId: 'org-a', query: { format: 'csv', from: '2026-01-01', to: '2026-12-31', locale: 'nl' }, locale: 'nl' }]);
});

test('without the compliance permission there is no file', async () => {
    const { calls, dispatch } = setup({ allowed: false });
    const res = await dispatch({ method: 'GET', url: '/iso/training/record?format=pdf' });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(calls, []);
});
