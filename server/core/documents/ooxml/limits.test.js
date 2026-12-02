'use strict';
/**
 * core/documents/ooxml/limits.mts: the env tunables of the Office package engine, their
 * defaults, 0 = unlimited, a bad value falling back to the default, and openPackage honouring
 * them. Also the error helpers of errors.mts.
 *
 * Run: cd server && node --test core/documents/ooxml/limits.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { officeEditLimits, officeFormatLimits, OFFICE_EDIT_DEFAULTS, OFFICE_FORMAT_DEFAULTS, exceeds } = require('./limits.mts');
const { openPackage } = require('./package.mts');
const errors = require('./errors.mts');
const { exceljsXlsx } = require('../../../testUtils/ooxmlFixtures');

const NAMES = ['OFFICE_EDIT_MAX_FILE_BYTES', 'OFFICE_EDIT_MAX_OPS', 'OFFICE_EDIT_TIMEOUT_MS', 'OFFICE_INSPECT_MAX_CHARS', 'OFFICE_INSPECT_MAX_ROWS', 'OFFICE_EDIT_MAX_VERSIONS', 'OFFICE_PACKAGE_MAX_ENTRIES',
    'OFFICE_EDIT_MAX_TARGETS', 'OFFICE_EDIT_MAX_IMAGES', 'OFFICE_IMAGE_MAX_LONG_EDGE', 'OFFICE_IMAGE_MAX_BYTES'];

async function withEnv(values, fn) {
    const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
    try {
        for (const n of NAMES) delete process.env[n];
        Object.assign(process.env, values);
        return await fn();
    } finally {
        for (const [n, v] of Object.entries(saved)) {
            if (v === undefined) delete process.env[n];
            else process.env[n] = v;
        }
    }
}

test('the defaults of the design', () => withEnv({}, () => {
    const l = officeEditLimits();
    assert.deepEqual({ ...l, package: undefined }, { ...OFFICE_EDIT_DEFAULTS, package: undefined });
    assert.deepEqual(OFFICE_EDIT_DEFAULTS, { maxFileBytes: 50 * 1024 * 1024, maxOps: 200, timeoutMs: 30000, inspectMaxChars: 40000, inspectMaxRows: 200, maxVersions: 20 });
    assert.deepEqual(l.package, { maxEntries: 10000, maxTotalBytes: 256 * 1024 * 1024, maxPartBytes: 64 * 1024 * 1024 });
}));

test('each tunable is read from its variable; 0 is kept (unlimited); a bad value gives the default', () => withEnv({
    OFFICE_EDIT_MAX_FILE_BYTES: '1000', OFFICE_EDIT_MAX_OPS: '0', OFFICE_EDIT_TIMEOUT_MS: '-5', OFFICE_INSPECT_MAX_CHARS: 'lots',
    OFFICE_INSPECT_MAX_ROWS: ' 12 ', OFFICE_EDIT_MAX_VERSIONS: '2.5', OFFICE_PACKAGE_MAX_ENTRIES: '7',
}, () => {
    const l = officeEditLimits();
    assert.equal(l.maxFileBytes, 1000);
    assert.equal(l.maxOps, 0);
    assert.equal(l.timeoutMs, 30000);
    assert.equal(l.inspectMaxChars, 40000);
    assert.equal(l.inspectMaxRows, 12);
    assert.equal(l.maxVersions, 20);
    assert.equal(l.package.maxEntries, 7);
}));

test('the caps of formatting and pictures: defaults, each from its variable, 0 kept', () => withEnv({ OFFICE_EDIT_MAX_IMAGES: '0', OFFICE_IMAGE_MAX_LONG_EDGE: '1024', OFFICE_EDIT_MAX_TARGETS: 'many' }, () => {
    assert.deepEqual(OFFICE_FORMAT_DEFAULTS, { maxTargets: 2000, maxImages: 10, imageMaxLongEdge: 2560, imageMaxBytes: 2 * 1024 * 1024 });
    assert.deepEqual(officeFormatLimits(), { maxTargets: 2000, maxImages: 0, imageMaxLongEdge: 1024, imageMaxBytes: 2 * 1024 * 1024 });
}));

test('exceeds: a cap of 0 is never passed', () => {
    assert.equal(exceeds(10, 0), false);
    assert.equal(exceeds(10, 10), false);
    assert.equal(exceeds(11, 10), true);
});

test('openPackage honours OFFICE_EDIT_MAX_FILE_BYTES and OFFICE_PACKAGE_MAX_ENTRIES from the environment', async () => {
    const buffer = await exceljsXlsx();
    await withEnv({ OFFICE_EDIT_MAX_FILE_BYTES: String(buffer.length - 1) }, () => assert.rejects(openPackage(buffer), { code: 'too_large' }));
    await withEnv({ OFFICE_EDIT_MAX_FILE_BYTES: String(buffer.length) }, async () => assert.ok(await openPackage(buffer)));
    await withEnv({ OFFICE_PACKAGE_MAX_ENTRIES: '3' }, () => assert.rejects(openPackage(buffer), { code: 'package_limits' }));
    await withEnv({ OFFICE_PACKAGE_MAX_ENTRIES: '3' }, async () => assert.ok(await openPackage(buffer, { limits: { maxEntries: 0 } }), 'a caller cap wins'));
});

test('errors: a plain sentence per code, a shape that crosses a thread, foreign errors mapped', () => {
    for (const [code, message] of Object.entries(errors.OFFICE_ERROR_MESSAGES)) {
        const err = errors.officeError(code, 'detail');
        assert.equal(err.code, code);
        assert.equal(err.message, message);
        assert.ok(message.endsWith('.') && !message.includes('undefined'), code);
        const back = errors.officeErrorFromShape(JSON.parse(JSON.stringify(errors.officeErrorShape(err))));
        assert.deepEqual([back.code, back.message, back.detail, back instanceof errors.OfficeFileError], [code, message, 'detail', true]);
    }
    assert.equal(errors.officeErrorFromShape({ code: 'nonsense' }).code, 'worker_failed');
    assert.equal(errors.toOfficeFileError(Object.assign(new Error('x'), { code: 'zip_rejected', reason: 'not_a_zip' })).code, 'not_office');
    assert.equal(errors.toOfficeFileError(Object.assign(new Error('x'), { code: 'zip_rejected', reason: 'ratio' })).code, 'package_limits');
    const foreign = errors.toOfficeFileError(new TypeError('boom'));
    assert.deepEqual([foreign.code, foreign.detail], ['worker_failed', 'boom']);
    assert.equal(errors.isOfficeFileError(foreign), true);
});
