/**
 * What the viewer may be handed (driveViewer.mts) and the throttle memory (driveThrottle.mts): the format table and
 * its one content type per extension, the byte check per format, the streaming size cap, sealed page tokens bound to
 * one scope and folder, and a drive's Retry-After honoured and capped.
 *
 * Run: cd server && node --test core/documents/drives/driveViewer.test.js
 */

'use strict';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-viewer-test-secret-0123456789abcdef';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const v = require('./driveViewer.mts');
const t = require('./driveThrottle.mts');

const bytes = (...b) => Uint8Array.from(b);

test('viewerFormatOf: known extensions only, served with the table\'s content type', () => {
    assert.equal(v.viewerFormatOf('Report.PDF').contentType, 'application/pdf');
    assert.equal(v.viewerFormatOf('notes.md').contentType, 'text/markdown; charset=utf-8');
    for (const name of ['page.html', 'image.svg', 'run.exe', 'noext', '.pdf', 'archive.zip', 'trailingdot.']) assert.equal(v.viewerFormatOf(name), null, name);
});

test('bytesMatch: each format\'s signature; plain text has no NUL; an empty file fits', () => {
    const f = (name) => v.viewerFormatOf(name);
    assert.ok(v.bytesMatch(f('a.pdf'), Buffer.from('%PDF-1.7')));
    assert.ok(!v.bytesMatch(f('a.pdf'), Buffer.from('<html>')));
    assert.ok(v.bytesMatch(f('a.docx'), bytes(0x50, 0x4b, 0x03, 0x04, 1)));
    assert.ok(!v.bytesMatch(f('a.xlsx'), Buffer.from('MZ\x90\x00')));
    assert.ok(v.bytesMatch(f('a.xls'), bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)));
    assert.ok(v.bytesMatch(f('a.png'), bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)));
    assert.ok(v.bytesMatch(f('a.jpg'), bytes(0xff, 0xd8, 0xff, 0xe0)));
    assert.ok(v.bytesMatch(f('a.gif'), Buffer.from('GIF89a')));
    assert.ok(v.bytesMatch(f('a.webp'), Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])));
    assert.ok(v.bytesMatch(f('a.csv'), Buffer.from('a;b\n1;2')));
    assert.ok(!v.bytesMatch(f('a.txt'), bytes(0x41, 0x00, 0x42)));
    assert.ok(v.bytesMatch(f('a.pdf'), new Uint8Array(0)));
});

test('cappedChunks stops with a 413 past the cap and tells the caller to abort; 0 is no cap', async () => {
    async function* source() { yield Buffer.alloc(6); yield Buffer.alloc(6); yield Buffer.alloc(6); }
    let stopped = false;
    const got = [];
    await assert.rejects(async () => { for await (const c of v.cappedChunks(source(), 10, () => { stopped = true; })) got.push(c); }, (e) => e.status === 413);
    assert.equal(got.length, 1, 'the chunk past the cap is never handed on');
    assert.ok(stopped);
    let total = 0;
    for await (const c of v.cappedChunks(source(), 0)) total += c.length;
    assert.equal(total, 18);
});

test('page tokens are sealed and bound to their scope and folder', () => {
    const token = v.sealPageToken({ scope: 'dc_1', folder: '/Clients', next: 'https://graph.microsoft.com/v1.0/x?$skiptoken=abc' });
    assert.ok(!token.includes('graph.microsoft.com'), 'the continuation is not readable');
    assert.equal(v.openPageToken(token, 'dc_1', '/Clients'), 'https://graph.microsoft.com/v1.0/x?$skiptoken=abc');
    assert.throws(() => v.openPageToken(token, 'dc_2', '/Clients'), (e) => e.code === 'drive_page_invalid');
    assert.throws(() => v.openPageToken(token, 'dc_1', '/Other'), (e) => e.code === 'drive_page_invalid');
    const changed = token.slice(0, -2) + (token.endsWith('00') ? '11' : '00');
    assert.notEqual(changed, token);
    assert.throws(() => v.openPageToken(changed, 'dc_1', '/Clients'), (e) => e.code === 'drive_page_invalid');
    assert.throws(() => v.openPageToken('garbage', 'dc_1', '/Clients'), (e) => e.code === 'drive_page_invalid');
});

test('throttle: a Retry-After is honoured per person and provider, capped, and runs out', () => {
    t._resetThrottleForTests();
    const now = 1_000_000;
    assert.equal(t.waitSeconds('ann', 'onedrive', now), 0);
    assert.equal(t.noteThrottled('ann', 'onedrive', 7000, now), 7);
    assert.equal(t.waitSeconds('ann', 'onedrive', now + 1000), 6);
    assert.equal(t.waitSeconds('ann', 'nextcloud', now), 0, 'another provider');
    assert.equal(t.waitSeconds('ben', 'onedrive', now), 0, 'another person');
    assert.equal(t.waitSeconds('ann', 'onedrive', now + 8000), 0);
    assert.equal(t.noteThrottled('ann', 'onedrive', 24 * 3600_000, now), t.MAX_WAIT_MS / 1000, 'capped');
    assert.equal(t.noteThrottled('cas', 'onedrive', null, now), t.DEFAULT_WAIT_MS / 1000);
    t._resetThrottleForTests();
});
