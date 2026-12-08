// @typecheck
/**
 * The envelope format with a key id (./envelope.mts): both forms round-trip, a value opens only under the key, the
 * key id, the purpose and the place it was sealed for, and every way it can fail has its own code.
 *
 * Run: cd server && node --test security/envelope.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { seal, open, openSync, isV2, kidOf, isKid, aadOf, readEither, EnvelopeError, BYTES_MAGIC } = require('./envelope.mts');

const KID = 'p:4f2c1a:1';
const key = crypto.randomBytes(32);
const other = crypto.randomBytes(32);
const place = { purpose: 'message.content', bindings: ['org-1', 'conversation_messages', 'row-7', 'content'] };
/** @param {Record<string, Buffer>} keys */
const resolver = (keys) => async (/** @type {string} */ kid) => keys[kid] ?? null;
const resolveKey = resolver({ [KID]: key });

/** @param {() => Promise<unknown>} fn @param {string} code */
async function rejectsWith(fn, code) {
    await assert.rejects(fn, (err) => {
        assert.ok(err instanceof EnvelopeError, `an EnvelopeError, got ${err}`);
        assert.strictEqual(/** @type {InstanceType<typeof EnvelopeError>} */ (err).code, code);
        return true;
    });
}

test('a string round-trips through the text form', async () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'Hallo, wereld · ünïcode' });
    assert.strictEqual(typeof value, 'string');
    const [prefix, kid, iv, sealed] = value.split('.');
    assert.strictEqual(prefix, 'e2');
    assert.strictEqual(kid, KID);
    assert.strictEqual(Buffer.from(iv, 'base64url').length, 12);
    assert.ok(Buffer.from(sealed, 'base64url').length >= 16);
    assert.strictEqual(await open({ resolveKey, ...place, value }), 'Hallo, wereld · ünïcode');
});

test('a Buffer round-trips through the bytes form', async () => {
    const plaintext = crypto.randomBytes(1000);
    const value = seal({ key, kid: KID, ...place, plaintext });
    assert.ok(Buffer.isBuffer(value));
    assert.ok(value.subarray(0, 4).equals(BYTES_MAGIC));
    assert.strictEqual(value[4], Buffer.byteLength(KID));
    assert.strictEqual(value.length, 4 + 1 + Buffer.byteLength(KID) + 12 + plaintext.length + 16);
    const opened = await open({ resolveKey, ...place, value });
    assert.ok(Buffer.isBuffer(opened) && opened.equals(plaintext));
});

test('bytes can be kept in the text form, and text in the bytes form', async () => {
    const secret = crypto.randomBytes(32);
    const text = seal({ key, kid: KID, ...place, plaintext: secret, as: 'string' });
    assert.strictEqual(typeof text, 'string');
    assert.ok((await open({ resolveKey, ...place, value: text, output: 'buffer' })).equals(secret));

    const bytes = seal({ key, kid: KID, ...place, plaintext: 'tekst', as: 'bytes' });
    assert.ok(Buffer.isBuffer(bytes));
    assert.strictEqual(await open({ resolveKey, ...place, value: bytes, output: 'utf8' }), 'tekst');
});

test('an empty value round-trips in both forms', async () => {
    assert.strictEqual(await open({ resolveKey, ...place, value: seal({ key, kid: KID, ...place, plaintext: '' }) }), '');
    assert.strictEqual((await open({ resolveKey, ...place, value: seal({ key, kid: KID, ...place, plaintext: Buffer.alloc(0) }) })).length, 0);
});

test('two seals of the same value differ (a fresh IV each time)', () => {
    assert.notStrictEqual(seal({ key, kid: KID, ...place, plaintext: 'same' }), seal({ key, kid: KID, ...place, plaintext: 'same' }));
});

test('a value moved to another row does not open', async () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'secret' });
    await rejectsWith(() => open({ resolveKey, purpose: place.purpose, bindings: ['org-1', 'conversation_messages', 'row-8', 'content'], value }), 'auth_failed');
});

test('a value moved to another field, or read for another purpose, does not open', async () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'secret' });
    await rejectsWith(() => open({ resolveKey, purpose: place.purpose, bindings: ['org-1', 'conversation_messages', 'row-7', 'meta_json'], value }), 'auth_failed');
    await rejectsWith(() => open({ resolveKey, purpose: 'message.meta', bindings: place.bindings, value }), 'auth_failed');
});

test('two rows whose bindings are swapped do not open each other', async () => {
    const a = seal({ key, kid: KID, purpose: 'studio.record.cell', bindings: ['org-1', 'row-1', 'iban'], plaintext: 'A' });
    const b = seal({ key, kid: KID, purpose: 'studio.record.cell', bindings: ['org-1', 'row-2', 'iban'], plaintext: 'B' });
    await rejectsWith(() => open({ resolveKey, purpose: 'studio.record.cell', bindings: ['org-1', 'row-1', 'iban'], value: b }), 'auth_failed');
    await rejectsWith(() => open({ resolveKey, purpose: 'studio.record.cell', bindings: ['org-1', 'row-2', 'iban'], value: a }), 'auth_failed');
});

test('bindings are a list, not a joined string: a separator inside one does not make two lists equal', async () => {
    assert.ok(!aadOf('x.y', KID, ['a|b', 'c']).equals(aadOf('x.y', KID, ['a', 'b|c'])));
    assert.ok(!aadOf('x.y', KID, ['a\\', 'b']).equals(aadOf('x.y', KID, ['a', '\\b'])));
    assert.strictEqual(aadOf('x.y', KID, ['org', 7]).toString('utf8'), `bf-env-v2|x.y|${KID}|org|7`);
    const value = seal({ key, kid: KID, purpose: 'x.y', bindings: ['a|b', 'c'], plaintext: 'v' });
    await rejectsWith(() => open({ resolveKey, purpose: 'x.y', bindings: ['a', 'b|c'], value }), 'auth_failed');
});

test('changed additional data, IV or ciphertext does not open', async () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'secret text' });
    const [p, kid, iv, sealed] = value.split('.');
    const flip = (/** @type {string} */ text) => {
        const buf = Buffer.from(text, 'base64url');
        buf[0] ^= 1;
        return buf.toString('base64url');
    };
    await rejectsWith(() => open({ resolveKey, ...place, value: [p, kid, flip(iv), sealed].join('.') }), 'auth_failed');
    await rejectsWith(() => open({ resolveKey, ...place, value: [p, kid, iv, flip(sealed)].join('.') }), 'auth_failed');
});

test('a value relabelled with another key id does not open, even when both ids give the same key', async () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'secret' });
    const relabelled = value.replace(KID, 'p:4f2c1a:2');
    assert.strictEqual(kidOf(relabelled), 'p:4f2c1a:2');
    await rejectsWith(() => open({ resolveKey: resolver({ [KID]: key, 'p:4f2c1a:2': key }), ...place, value: relabelled }), 'auth_failed');

    const bytes = seal({ key, kid: KID, ...place, plaintext: Buffer.from('secret') });
    const swapped = Buffer.from(bytes);
    swapped.write('p:4f2c1a:2', 5, 'utf8');
    await rejectsWith(() => open({ resolveKey: resolver({ [KID]: key, 'p:4f2c1a:2': key }), ...place, value: swapped }), 'auth_failed');
});

test('a key id nobody knows is its own failure, and the error names it', async () => {
    const value = seal({ key, kid: 'a:app-9:3', ...place, plaintext: 'secret' });
    await assert.rejects(() => open({ resolveKey, ...place, value }), (err) => {
        assert.ok(err instanceof EnvelopeError);
        assert.strictEqual(/** @type {any} */ (err).code, 'unknown_kid');
        assert.strictEqual(/** @type {any} */ (err).kid, 'a:app-9:3');
        return true;
    });
});

test('the wrong key does not open', async () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'secret' });
    await rejectsWith(() => open({ resolveKey: resolver({ [KID]: other }), ...place, value }), 'auth_failed');
});

test('a tag that is cut short is refused, never accepted as a shorter tag', async () => {
    // Text form: an empty plaintext is tag only, so cutting it leaves fewer than 16 bytes.
    const empty = seal({ key, kid: KID, ...place, plaintext: '' });
    const [p, kid, iv, sealed] = empty.split('.');
    const cut = Buffer.from(sealed, 'base64url').subarray(0, 12).toString('base64url');
    await rejectsWith(() => open({ resolveKey, ...place, value: [p, kid, iv, cut].join('.') }), 'short_tag');

    // Bytes form, the same.
    const bytes = seal({ key, kid: KID, ...place, plaintext: Buffer.alloc(0) });
    await rejectsWith(() => open({ resolveKey, ...place, value: bytes.subarray(0, bytes.length - 4) }), 'short_tag');

    // With ciphertext in front of it a cut tag is 16 other bytes, which do not authenticate.
    const full = seal({ key, kid: KID, ...place, plaintext: Buffer.from('a longer plaintext than one tag') });
    await rejectsWith(() => open({ resolveKey, ...place, value: full.subarray(0, full.length - 4) }), 'auth_failed');
});

test('what is not an envelope is refused as bad_format', async () => {
    for (const value of ['', 'plain text', 'e2.only.three', 'e1.kid.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA', 'e2.bad kid.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA',
        'e2.k.short.AAAAAAAAAAAAAAAAAAAAAA', 'e2.k.AAAAAAAAAAAAAAAA.not+base64url', Buffer.from('nope'), Buffer.concat([BYTES_MAGIC, Buffer.from([0])])]) {
        await rejectsWith(() => open({ resolveKey, ...place, value }), 'bad_format');
    }
    await rejectsWith(() => open({ resolveKey, ...place, value: /** @type {any} */ (null) }), 'bad_format');
    assert.throws(() => kidOf('plain text'), (err) => err instanceof EnvelopeError && err.code === 'bad_format');
});

test('isV2 tells an envelope from stored text in another shape, and kidOf reads the key id of both forms', () => {
    const text = seal({ key, kid: KID, ...place, plaintext: 'x' });
    const bytes = seal({ key, kid: KID, ...place, plaintext: Buffer.from('x') });
    assert.strictEqual(isV2(text), true);
    assert.strictEqual(isV2(bytes), true);
    assert.strictEqual(kidOf(text), KID);
    assert.strictEqual(kidOf(bytes), KID);
    for (const value of ['', 'plain', 'e2.1.2.3', '{"_bfenc":1}', 'v1:abc:def', null, undefined, 7, Buffer.from('BFE'), Buffer.from('plain bytes')]) {
        assert.strictEqual(isV2(value), false, String(value));
    }
});

test('key ids: letters, digits, underscore, colon and dash, at most 80, never a dot', () => {
    for (const kid of ['p:4f2c:1', 'ud:user_1:12', 'sys:ork:org-1', 'a'.repeat(80)]) assert.strictEqual(isKid(kid), true, kid);
    for (const kid of ['', 'a.b', 'a b', 'a|b', 'a'.repeat(81), null, 5]) assert.strictEqual(isKid(kid), false, String(kid));
    assert.throws(() => seal({ key, kid: 'has.dot', ...place, plaintext: 'x' }), TypeError);
});

test('seal refuses a key that is not 32 bytes, a purpose that is no name and a binding that is missing', () => {
    assert.throws(() => seal({ key: crypto.randomBytes(16), kid: KID, ...place, plaintext: 'x' }), TypeError);
    assert.throws(() => seal({ key, kid: KID, purpose: 'has|bar', bindings: [], plaintext: 'x' }), TypeError);
    assert.throws(() => seal({ key, kid: KID, purpose: 'a.b', bindings: /** @type {any} */ (['org', undefined]), plaintext: 'x' }), TypeError);
    assert.throws(() => seal({ key, kid: KID, purpose: 'a.b', bindings: /** @type {any} */ (['org', null]), plaintext: 'x' }), TypeError);
});

test('openSync opens with a resolver that answers at once', () => {
    const value = seal({ key, kid: KID, ...place, plaintext: 'sync' });
    assert.strictEqual(openSync({ resolveKey: (kid) => (kid === KID ? key : null), ...place, value }), 'sync');
    assert.throws(() => openSync({ resolveKey: () => null, ...place, value }), (err) => err instanceof EnvelopeError && err.code === 'unknown_kid');
});

test('readEither opens an envelope itself and hands every other value to the helper\'s own reader', async () => {
    /** @type {string[]} */
    const noted = [];
    const read = (/** @type {string} */ value) => readEither({
        value, ...place, resolveKey,
        legacy: (stored) => `legacy:${stored}`,
        onLegacy: (purpose) => noted.push(purpose),
    });
    assert.strictEqual(await read(seal({ key, kid: KID, ...place, plaintext: 'new' })), 'new');
    assert.deepStrictEqual(noted, []);
    assert.strictEqual(await read('{"_bfenc":"old"}'), 'legacy:{"_bfenc":"old"}');
    assert.deepStrictEqual(noted, ['message.content']);
});
