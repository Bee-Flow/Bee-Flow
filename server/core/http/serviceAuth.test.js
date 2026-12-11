/**
 * Which key a service call carries (core/http/serviceAuth.js): the search service gets
 * SEARCH_API_KEY (SERVICES_API_KEY only while that is not set); the sidecars that share
 * SERVICES_API_KEY never get the search key.
 *
 * Run: cd server && node --test core/http/serviceAuth.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { getServiceHeaders, getSidecarHeaders, searchServiceKey } = require('./serviceAuth');

test('the search service gets SEARCH_API_KEY; the sidecars get SERVICES_API_KEY', () => {
    const env = { SEARCH_API_KEY: 'search-key', SERVICES_API_KEY: 'sidecar-key' };
    assert.equal(getServiceHeaders({}, env)['X-API-Key'], 'search-key');
    assert.equal(searchServiceKey(env), 'search-key');
    assert.equal(getSidecarHeaders({}, env)['X-API-Key'], 'sidecar-key');
    assert.equal(getServiceHeaders({ 'X-Extra': '1' }, env)['X-Extra'], '1');
});

test('without SEARCH_API_KEY the search service still gets SERVICES_API_KEY (accepted during the transition window)', () => {
    assert.equal(getServiceHeaders({}, { SERVICES_API_KEY: 'sidecar-key' })['X-API-Key'], 'sidecar-key');
});

test('without any key no X-API-Key is sent', () => {
    assert.equal(getServiceHeaders({}, {})['X-API-Key'], undefined);
    assert.equal(getSidecarHeaders({}, {})['X-API-Key'], undefined);
    assert.equal(searchServiceKey({}), '');
});
