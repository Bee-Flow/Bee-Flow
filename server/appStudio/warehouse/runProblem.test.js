'use strict';

/**
 * What went wrong in a load, as a sentence (runProblem.mts): every code a load or a waiting run can
 * carry has its class, a connector's failure is read from what the source answered, anything else
 * is "unknown", and every class has its English and Dutch sentence.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/runProblem.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { runProblem, refusalProblem, withProblem, PROBLEM_REASONS } = require('./runProblem.mts');
const en = require('../../i18n/defaults/en/studio_warehouse.js');
const nl = require('../../i18n/defaults/nl/studio_warehouse.json');

/** The class of a failed run with this code and text; `status` null is a read or request of the owner. */
const reason = (code, message, status = 'failed') => runProblem(code, message, { status })?.reason;

test('a connector failure says what the source answered, never the bare code', () => {
    assert.deepEqual([
        reason('connector_failed', 'connector fetch failed (404)'),
        reason('connector_failed', 'connector fetch failed (410)'),
        reason('connector_failed', 'connector fetch failed (401)'),
        reason('connector_failed', 'connector fetch failed (403)'),
        reason('connector_failed', 'connector fetch failed (400)'),
        reason('connector_failed', 'connector fetch failed (500)'),
        reason('connector_failed', 'connector fetch failed (timeout)'),
        reason('connector_failed', 'connector fetch failed (unreachable)'),
        reason('connector_failed', 'connector fetch failed (no response)'),
        reason('connector_failed', 'connector response too large'),
        reason('connector_failed', 'connector response was not JSON'),
        reason('connector_failed', 'The integration said no.'),
        reason('connector_failed', 'Request failed (404): unknown customer'),
        reason('source_read_failed', 'The source could not be read: connector fetch failed (404)'),
        reason('rate_limited', 'connector fetch failed (429)'),
        reason('upstream_unavailable', 'connector fetch failed (503)'),
    ], [
        'address_not_found', 'address_not_found', 'access_denied', 'access_denied', 'request_refused', 'source_error',
        'timeout', 'unreachable', 'unreachable', 'too_large', 'not_data', 'source_failed', 'source_failed', 'address_not_found',
        'source_busy', 'source_unavailable',
    ]);
    const p = runProblem('connector_failed', 'connector fetch failed (404)');
    assert.deepEqual([p.key, p.values], ['studio_warehouse.problem.address_not_found', { status: 404 }]);
    assert.match(p.text, /address/);
});

test('every code a load or a waiting run carries has its class; an unknown one is "unknown"', () => {
    const codes = {
        key_missing: 'key_missing', source_gone: 'source_gone', warehouse_quota_exceeded: 'quota', delete_guard: 'delete_guard',
        connection_required: 'connection', file_missing: 'file_missing', header_missing: 'header_missing', sheet_missing: 'sheet_missing',
        file_unreadable: 'file_unreadable', spreadsheet_rejected: 'file_unreadable', too_many_attempts: 'too_many_attempts',
        max_run_time: 'too_long', load_failed: 'load_failed', job_failed: 'load_failed', kind_unknown: 'load_failed',
        warehouse_off: 'warehouse_off', warehouse_consent_required: 'consent', app_gone: 'app_gone', owner_inactive: 'owner_inactive',
        capability_off: 'capability_off', engine_pg_required: 'engine', awaiting_confirmation: 'unconfirmed', source_paused: 'paused',
        source_busy: 'source_busy', something_new: 'unknown', forbidden_host: 'source_settings', insecure_url: 'source_settings',
        bad_connector: 'source_settings', forbidden: 'source_settings', not_found: 'source_settings',
    };
    for (const [code, expected] of Object.entries(codes)) assert.equal(reason(code, 'Some text.'), expected, code);
    assert.equal(runProblem(null, null), null, 'a run without a code or a text has no problem');
    assert.deepEqual(withProblem({ errorCode: null, error: null, jobId: '1' }), { errorCode: null, error: null, jobId: '1', problem: null });
});

test('every class has its sentence in English and in Dutch', () => {
    for (const r of PROBLEM_REASONS) {
        const key = `studio_warehouse.problem.${r}`;
        assert.ok(typeof en[key] === 'string' && en[key].length > 20, `English ${key}`);
        assert.ok(typeof nl.translations[key] === 'string' && nl.translations[key] !== en[key], `Dutch ${key}`);
    }
});

test('the sentence follows the state of the run: only a queued run tries again by itself, a running one has none', () => {
    assert.deepEqual([
        reason('rate_limited', 'connector fetch failed (429)', 'queued'),
        reason('rate_limited', 'connector fetch failed (429)', 'failed'),
        reason('upstream_unavailable', 'connector fetch failed (503)', 'queued'),
        reason('upstream_unavailable', 'connector fetch failed (503)', 'failed'),
        reason('rate_limited', 'connector fetch failed (429)', null),
        reason('awaiting_confirmation', null, 'queued'),
        reason('awaiting_confirmation', null, 'cancelled'),
        reason(null, null, 'cancelled'),
    ], ['source_busy_retry', 'source_busy', 'source_unavailable_retry', 'source_unavailable', 'source_busy', 'unconfirmed', 'cancelled', 'cancelled']);
    assert.equal(runProblem('warehouse_off', null, { status: 'running' }), null, 'a run that waited and now loads has no problem');
    assert.doesNotMatch(runProblem('rate_limited', 'x', { status: 'failed' }).text, /by itself/);
    assert.equal(withProblem({ status: 'running', errorCode: 'warehouse_off', error: null }).problem, null);
});

test('a read in the wizard that fails in a way no class knows says the source could not be read, not that a load failed', () => {
    assert.equal(reason('something_new', 'boom', null), 'source_failed');
    assert.equal(reason('something_new', 'boom', 'failed'), 'unknown');
});

test('a refusal by its code: a known code has its sentence with its values, an unknown one none', () => {
    const inUse = refusalProblem('source_in_use', { n: 2 });
    assert.deepEqual([inUse.key, inUse.values], ['studio_warehouse.problem.source_in_use', { n: 2 }]);
    assert.match(inUse.text, /^2 other parts/, 'the English fills in its values');
    assert.equal(refusalProblem('connection_required').reason, 'connection');
    assert.equal(refusalProblem('something_new'), null);
    // A request on a source that another tab removed in the meantime says so, not "no source with that id".
    assert.match(refusalProblem('source_not_found').text, /removed in the meantime/);
});
