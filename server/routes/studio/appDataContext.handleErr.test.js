'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { handleErr } = require('./appDataContext');
const { HttpError } = require('../../core/http/errors');

function mockRes() {
    return {
        statusCode: null,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
}

test('a plain error with a 4xx status becomes a generic 500, not its own message', () => {
    for (const status of [404, 413, 429]) {
        const err = Object.assign(new Error(`internal detail ${status}`), { status });
        const res = mockRes();
        assert.throws(() => handleErr(res, err, 'x'), (thrown) => {
            assert.equal(thrown.status, undefined, 'no status rides along, so the terminal handler answers 500');
            assert.ok(!thrown.message.includes('internal detail'));
            assert.strictEqual(thrown.cause, err, 'the cause is kept for the log');
            return true;
        });
        assert.equal(res.statusCode, null, 'nothing is written here');
    }
});

test('an HttpError, a safe refusal and the frozen 4xx contracts keep their answer', () => {
    const http = new HttpError(404, 'not_found', 'Table not found');
    assert.throws(() => handleErr(mockRes(), http, 'x'), (thrown) => thrown === http);

    // A safe refusal leaves as an HttpError carrying its own message and status.
    assert.throws(() => handleErr(mockRes(), Object.assign(new Error('Forbidden'), { status: 403, safe: true }), 'x'), (thrown) => {
        assert.ok(thrown instanceof HttpError);
        assert.deepEqual([thrown.status, thrown.message], [403, 'Forbidden']);
        return true;
    });

    const quota = mockRes();
    handleErr(quota, Object.assign(new Error('Quota'), { status: 409, code: 'quota_exceeded', limit: 5, used: 5 }), 'x');
    assert.deepEqual([quota.statusCode, quota.body], [409, { error: 'Quota', code: 'quota_exceeded', limit: 5, used: 5 }]);
});

test('a field rule refusal keeps its status and names each field in details.fieldErrors', () => {
    const { FieldValidationError } = require('../../core/dataEngine/fieldRules.mts');
    const err = new FieldValidationError({ qty: '"Quantity" must be at least 1.' });
    assert.throws(() => handleErr(mockRes(), err, 'x'), (thrown) => {
        assert.ok(thrown instanceof HttpError);
        assert.deepEqual([thrown.status, thrown.code, thrown.message], [422, 'field_invalid', '"Quantity" must be at least 1.']);
        assert.deepEqual(thrown.details, { fieldErrors: { qty: '"Quantity" must be at least 1.' } });
        return true;
    });
    // Any other 422 carries no details, as before.
    assert.throws(() => handleErr(mockRes(), Object.assign(new Error('unknown field: x'), { status: 422 }), 'x'), (thrown) => thrown.details === undefined);
});

test('a read that ran out of time answers 504 query_timeout on either engine, without the engine text', () => {
    const { StatementTimeoutError } = require('../../stores/lib/sqliteStatementRunner');
    const { mapPgError } = require('../../stores/lib/pgAppEngineHelpers');
    const errors = [
        new StatementTimeoutError('app statement exceeded the 5000 ms limit and was stopped'),
        mapPgError(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })),
    ];
    for (const err of errors) {
        assert.throws(() => handleErr(mockRes(), err, 'records.list'), (thrown) => {
            assert.ok(thrown instanceof HttpError);
            assert.deepEqual([thrown.status, thrown.code], [504, 'query_timeout']);
            assert.ok(!/5000|canceling/.test(thrown.message));
            return true;
        });
    }
});

test('a filter that does not fit its column on Postgres is a 422, not a 500', () => {
    const { mapPgError } = require('../../stores/lib/pgAppEngineHelpers');
    const err = mapPgError(Object.assign(new Error('operator does not exist: numeric ~~* unknown'), { code: '42883' }));
    assert.throws(() => handleErr(mockRes(), err, 'records.list'), (thrown) => thrown instanceof HttpError && thrown.status === 422 && thrown.code === 'type_mismatch');
});
