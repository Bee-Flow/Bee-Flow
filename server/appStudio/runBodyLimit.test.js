'use strict';

/**
 * The body limit of the App Studio action routes (runBodyLimit.mts): the default, a raised
 * value and 0, the public page's tighter limit, the 413 answer that names what is too big
 * with both sizes, and the MCP run's scope that follows the same setting.
 *
 * Run: cd server && node --test appStudio/runBodyLimit.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const L = require('./runBodyLimit.mts');
const { readScope } = require('./mcpRunActionPolicy.mts');

const SAVED = { run: process.env.STUDIO_APP_RUN_BODY_BYTES, pub: process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES };
afterEach(() => {
    for (const [name, value] of [['STUDIO_APP_RUN_BODY_BYTES', SAVED.run], ['STUDIO_APP_PUBLIC_RUN_BODY_BYTES', SAVED.pub]]) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
});

const KB = 1024;
const MB = 1024 * 1024;
/** A body of about `bytes` bytes, all in one variable. */
const bodyWithVar = (name, bytes) => ({ stepIndex: 0, formValues: {}, vars: { small: 1, [name]: 'x'.repeat(bytes) } });

test('default: 1 MB signed in, 256 KB on a public page', () => {
    delete process.env.STUDIO_APP_RUN_BODY_BYTES;
    delete process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES;
    assert.equal(L.runBodyLimit(), MB);
    assert.equal(L.publicRunBodyLimit(), 256 * KB);
});

test('a body just under the limit passes, just over is refused', () => {
    delete process.env.STUDIO_APP_RUN_BODY_BYTES;
    const overhead = Buffer.byteLength(JSON.stringify(bodyWithVar('rows', 0)), 'utf8');
    assert.equal(L.oversize(bodyWithVar('rows', MB - overhead), L.runBodyLimit()), null);
    const o = L.oversize(bodyWithVar('rows', MB - overhead + 1), L.runBodyLimit());
    assert.ok(o);
    assert.equal(o.bytes, MB + 1);
});

test('a raised limit lets a larger body through; 0 sets no limit of its own', () => {
    process.env.STUDIO_APP_RUN_BODY_BYTES = String(4 * MB);
    assert.equal(L.runBodyLimit(), 4 * MB);
    assert.equal(L.oversize(bodyWithVar('rows', 2 * MB), L.runBodyLimit()), null);
    process.env.STUDIO_APP_RUN_BODY_BYTES = '0';
    assert.equal(L.runBodyLimit(), null);
    assert.equal(L.oversize(bodyWithVar('rows', 5 * MB), L.runBodyLimit()), null);
    // The app-level JSON parser still bounds it, and the MCP scope reads that bound.
    assert.equal(L.scopeBodyLimit(), L.APP_JSON_LIMIT_BYTES);
});

test('the public limit stays at or below the signed-in one', () => {
    process.env.STUDIO_APP_RUN_BODY_BYTES = String(128 * KB);
    delete process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES;
    assert.equal(L.publicRunBodyLimit(), 128 * KB);
    process.env.STUDIO_APP_RUN_BODY_BYTES = '0';
    assert.equal(L.publicRunBodyLimit(), 256 * KB, 'no signed-in limit does not lift the public one');
    process.env.STUDIO_APP_PUBLIC_RUN_BODY_BYTES = '0';
    assert.equal(L.publicRunBodyLimit(), null);
    process.env.STUDIO_APP_RUN_BODY_BYTES = String(MB);
    assert.equal(L.publicRunBodyLimit(), MB, 'public 0 follows the signed-in limit');
});

test('the refusal names the variable and both sizes, with a stable code', () => {
    const body = bodyWithVar('orders', Math.round(2.1 * MB));
    const answer = L.oversizeBody(L.oversize(body, MB));
    assert.equal(answer.code, 'body_too_large');
    assert.equal(answer.part, 'vars');
    assert.equal(answer.name, 'orders');
    assert.equal(answer.limit, MB);
    assert.ok(answer.bytes > 2 * MB && answer.bytes < answer.total);
    assert.equal(answer.error, 'The variable "orders" is 2.1 MB; an action can send at most 1 MB. Load long lists inside the action with a query instead of keeping them in a variable.');
    assert.doesNotMatch(answer.error, /Request body too large/);
});

test('the refusal names a form field, the row, or else the whole body', () => {
    const form = L.oversizeBody(L.oversize({ formValues: { notes: 'y'.repeat(90 * KB) }, vars: {} }, 64 * KB));
    assert.equal(form.part, 'formValues');
    assert.equal(form.name, 'notes');
    assert.match(form.error, /^The form field "notes" is 90 KB; an action can send at most 64 KB\.$/);
    const row = L.oversizeBody(L.oversize({ item: 'z'.repeat(80 * KB) }, 64 * KB));
    assert.match(row.error, /^The row this action runs for is 80 KB; an action can send at most 64 KB\.$/);
    const parser = L.parserOversizeBody({ length: 3 * MB, limit: MB }, MB);
    assert.equal(parser.code, 'body_too_large');
    assert.match(parser.error, /^This action sends 3 MB; an action can send at most 1 MB\.$/);
});

test('the MCP run scope follows the same setting', () => {
    const scope = { vars: { rows: 'x'.repeat(200 * KB) } };
    delete process.env.STUDIO_APP_RUN_BODY_BYTES;
    assert.ok(!('error' in readScope(scope)), 'what a click may send, an MCP run may carry');
    process.env.STUDIO_APP_RUN_BODY_BYTES = String(64 * KB);
    assert.match(readScope(scope).error, /scope is 200 KB; a click can send at most 64 KB/);
});
