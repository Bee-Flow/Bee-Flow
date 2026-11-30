'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { sealText, openText, SealUnavailableError } = require('./sealedText.mts');

const key = crypto.randomBytes(32);
const owner = { userId: 'u1', orgId: 'o1' };
const on = { resolveCrypto: async () => ({ backgroundKey: key, encryptMessages: true }) };
const off = { resolveCrypto: async () => ({ backgroundKey: null, encryptMessages: false }) };

test('an organisation that encrypts messages gets an envelope, never the text', async () => {
    const sealed = await sealText('Jan de Vries could not open the quote', owner, 'bfreport:v1:r1:comment', on);
    assert.ok(!sealed.includes('Jan de Vries'));
    assert.equal(JSON.parse(sealed)._bfenc, 1);
    assert.equal(await openText(sealed, owner, 'bfreport:v1:r1:comment', on), 'Jan de Vries could not open the quote');
});

test('the envelope is bound to its place: another row or field does not open it', async () => {
    const sealed = await sealText('text', owner, 'bfreport:v1:r1:comment', on);
    assert.equal(await openText(sealed, owner, 'bfreport:v1:r2:comment', on), null);
});

test('without encryption the text is stored as it is, and read back as it is', async () => {
    assert.equal(await sealText('plain', owner, 'a', off), 'plain');
    assert.equal(await openText('plain', owner, 'a', on), 'plain');
});

test('encryption asked for and no key: nothing is stored', async () => {
    const noKey = { resolveCrypto: async () => ({ backgroundKey: null, encryptMessages: true }) };
    await assert.rejects(sealText('text', owner, 'a', noKey), SealUnavailableError);
    const broken = { resolveCrypto: async () => { throw new Error('escrow down'); } };
    await assert.rejects(sealText('text', owner, 'a', broken), SealUnavailableError);
});

test('no text is null', async () => {
    assert.equal(await sealText('', owner, 'a', on), null);
    assert.equal(await sealText(null, owner, 'a', on), null);
    assert.equal(await openText(null, owner, 'a', on), null);
});
