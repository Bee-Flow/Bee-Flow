// @typecheck
/**
 * The Privacy Shield scan of an attachment is its own named step on the chat's
 * activity line ("Protecting personal data in cv.pdf…", then the part it is
 * on), instead of the whole scan reading as "Reading attachment…".
 *
 * Run: cd server && node --test routes/ai/directChat/attachmentScan.phase.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../../../testUtils/stubRequire');

/** @type {{ onProgress?: (p: { done: number, total: number }) => void }[]} */
const scanCalls = [];
const restore = installResolveStub({
    '../../../core/dlp/attachmentScanner': {
        AttachmentPrivacyBlock: class extends Error {},
        scanAttachmentText: async (/** @type {any} */ args) => {
            scanCalls.push(args);
            args.onProgress?.({ done: 1, total: 3 });
            args.onProgress?.({ done: 2, total: 3 });
            args.onProgress?.({ done: 3, total: 3 });
            return { action: 'pass', text: args.text, findings: [], summary: null };
        },
    },
});
after(restore);

const { makeAttachmentScanner } = require('./attachmentScan');

test('the scan of an attachment is a named step with the file and the part it is on', async () => {
    /** @type {[string, any][]} */
    const sent = [];
    const scan = makeAttachmentScanner({
        shield: /** @type {any} */ ({ enabled: true }), config: { providerType: 'claude' }, convId: 'c1', userId: 'u1',
        send: (event, data) => sent.push([event, data]), summaries: [],
    });
    const out = await scan('some text', undefined, 'cv.pdf');
    assert.equal(out, 'some text');
    const phases = sent.filter(([e]) => e === 'phase').map(([, d]) => `${d.stage}:${d.status}:${d.detail ?? ''}`);
    assert.deepEqual(phases, [
        'privacy_scan_file:start:cv.pdf',
        'privacy_scan_file:start:cv.pdf (2/3)',
        'privacy_scan_file:start:cv.pdf (3/3)',
        'privacy_scan_file:end:',
    ]);
});

test('no shield, no step', async () => {
    /** @type {[string, any][]} */
    const sent = [];
    const scan = makeAttachmentScanner({ shield: null, config: null, convId: 'c1', userId: 'u1', send: (e, d) => sent.push([e, d]), summaries: [] });
    await scan('text', undefined, 'a.txt');
    assert.deepEqual(sent, []);
});
