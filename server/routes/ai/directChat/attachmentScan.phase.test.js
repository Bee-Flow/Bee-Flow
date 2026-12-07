// @typecheck
/**
 * The Privacy Shield scan of an attachment is its own named step on the chat's
 * activity line ("Protecting personal data in cv.pdf…", then the part it is
 * on), instead of the whole scan reading as "Reading attachment…"
 * (./attachmentScan.js scanUnderPhase, which makeAttachmentScanner wraps every scan in).
 *
 * Run: cd server && node --test routes/ai/directChat/attachmentScan.phase.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { scanUnderPhase } = require('./attachmentScan');

/** @param {[string, any][]} sent */
const phasesOf = (sent) => sent.filter(([e]) => e === 'phase').map(([, d]) => `${d.stage}:${d.status}:${d.detail ?? ''}`);

test('the scan of an attachment is a named step with the file and the part it is on', async () => {
    /** @type {[string, any][]} */
    const sent = [];
    const out = await scanUnderPhase((e, d) => sent.push([e, d]), 'cv.pdf', async (onProgress) => {
        onProgress({ done: 1, total: 3 });
        onProgress({ done: 2, total: 3 });
        onProgress({ done: 3, total: 3 });
        return 'scanned';
    });
    assert.equal(out, 'scanned');
    assert.deepEqual(phasesOf(sent), [
        'privacy_scan_file:start:cv.pdf',
        'privacy_scan_file:start:cv.pdf (2/3)',
        'privacy_scan_file:start:cv.pdf (3/3)',
        'privacy_scan_file:end:',
    ]);
});

test('a scan that fails still ends its step', async () => {
    /** @type {[string, any][]} */
    const sent = [];
    await assert.rejects(scanUnderPhase((e, d) => sent.push([e, d]), 'a.txt', async () => { throw new Error('blocked'); }), /blocked/);
    assert.deepEqual(phasesOf(sent), ['privacy_scan_file:start:a.txt', 'privacy_scan_file:end:']);
});
