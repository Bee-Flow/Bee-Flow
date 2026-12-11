// @typecheck
/**
 * The chunked sealed format (./chunkedSeal.mts): streams in and out, chunks bound to their index and to the end of
 * the file, byte ranges that open only the chunks they cover, and bytes in clear passed through.
 *
 * Run: cd server && node --test security/chunkedSeal.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const cs = require('./chunkedSeal.mts');

const KEY = crypto.randomBytes(32);
const PLACE = { purpose: 'meeting.audio', bindings: ['rec.webm'] };
const CHUNK = 1024;

/** @param {Buffer} input @param {import('node:stream').Transform} t */
async function through(input, t) {
    /** @type {Buffer[]} */
    const out = [];
    // Feed in odd pieces, so chunk boundaries never line up with writes.
    const pieces = [];
    for (let i = 0; i < input.length; i += 333) pieces.push(input.subarray(i, i + 333));
    await pipeline(Readable.from(pieces.length ? pieces : [Buffer.alloc(0)]), t, async function* (src) { for await (const c of src) out.push(c); });
    return Buffer.concat(out);
}

const seal = (/** @type {Buffer} */ plain) => through(plain, cs.sealStream({ key: KEY, kid: 'o:org-1:1', chunkSize: CHUNK, ...PLACE }));
const open = (/** @type {Buffer} */ stored, place = PLACE) => through(stored, cs.openStream({ keyFor: () => KEY, ...place }));

test('a file of several chunks seals and opens again, and holds nothing of the plaintext', async () => {
    const plain = Buffer.from('the minutes of the board meeting; '.repeat(200));
    const stored = await seal(plain);
    assert.ok(cs.isChunkedSealed(stored));
    assert.ok(!stored.includes(Buffer.from('board meeting')));
    assert.deepStrictEqual(await open(stored), plain);
    const header = cs.parseHeader(stored);
    assert.ok(header);
    assert.strictEqual(cs.plainLengthOf(header, stored.length), plain.length);
});

test('the empty file and a file of exactly whole chunks round-trip', async () => {
    for (const plain of [Buffer.alloc(0), crypto.randomBytes(CHUNK * 3)]) {
        const stored = await seal(plain);
        assert.deepStrictEqual(await open(stored), plain);
        const header = cs.parseHeader(stored);
        assert.ok(header);
        assert.strictEqual(cs.plainLengthOf(header, stored.length), plain.length);
    }
});

test('swapped chunks, a file cut at a chunk boundary, and another place do not open', async () => {
    const plain = crypto.randomBytes(CHUNK * 3 + 10);
    const stored = await seal(plain);
    const header = /** @type {import('./chunkedSeal.mts').ChunkedHeader} */ (cs.parseHeader(stored));
    const per = CHUNK + 16;
    const body = stored.subarray(header.length);
    const swapped = Buffer.concat([stored.subarray(0, header.length), body.subarray(per, 2 * per), body.subarray(0, per), body.subarray(2 * per)]);
    await assert.rejects(open(swapped), /does not open/);
    const cut = stored.subarray(0, header.length + 2 * per);
    await assert.rejects(open(cut), /does not open/);
    await assert.rejects(open(stored, { purpose: 'meeting.audio', bindings: ['other.webm'] }), /does not open/);
});

test('a byte range opens only the chunks it covers and gives exactly that range', async () => {
    const plain = crypto.randomBytes(CHUNK * 4 + 100);
    const stored = await seal(plain);
    const header = /** @type {import('./chunkedSeal.mts').ChunkedHeader} */ (cs.parseHeader(stored));
    for (const [start, end] of [[0, 0], [5, 2000], [CHUNK - 1, CHUNK], [CHUNK * 4, CHUNK * 4 + 99], [3000, 999999]]) {
        const plan = cs.planRange(header, stored.length, start, end);
        const part = stored.subarray(plan.storedStart, plan.storedEnd + 1);
        const got = await through(part, cs.openRangeStream({ key: KEY, header, plan, ...PLACE }));
        assert.deepStrictEqual(got, plain.subarray(start, Math.min(end, plain.length - 1) + 1), `range ${start}-${end}`);
    }
});

test('bytes in clear pass through the opener unchanged', async () => {
    const plain = Buffer.from('RIFF....WAVEfmt a recording from before');
    assert.deepStrictEqual(await open(plain), plain);
    assert.deepStrictEqual(await open(Buffer.from('ab')), Buffer.from('ab'));
});
