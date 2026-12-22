'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { findMaskedToken, maskedTokensIn, withoutMaskedTokens, needsPriorTokens } = require('./maskedTokens.mts');

test('a fresh turn needs no lookup, a restored history still needs its previous masking rules', () => {
    const user = { role: 'user', content: 'hello' };
    const system = { role: 'system', content: 'example [person_1]' };
    assert.equal(needsPriorTokens([system, user]), false);
    assert.equal(needsPriorTokens([user, { role: 'assistant', content: 'previous reply' }, user]), true);
    assert.equal(needsPriorTokens([system, user, user]), true);
    assert.equal(needsPriorTokens([{ role: 'user', content: [{ type: 'text', text: '[email_7]' }] }]), true);
    assert.equal(needsPriorTokens([{ role: 'user', content: [{ type: 'image_url', url: '[x_7]' }] }]), false);
});

test('placeholder search handles nested lists, long bracket runs and unterminated input', () => {
    const nested = '['.repeat(200000) + 'email_7]';
    assert.equal(findMaskedToken([{ role: 'user', content: [{ text: nested }] }]), '[email_7]');
    assert.equal(findMaskedToken(nested.slice(0, -1)), null);
    assert.deepEqual(maskedTokensIn(nested + ' [unknown] [phone_12]'), ['[email_7]', '[phone_12]']);
    assert.equal(withoutMaskedTokens('[[email_7]]'), '[]');
});

test('one grammar applies to lookup, listing and removal, preserving order and duplicates', () => {
    const text = '[[bad name_0]] [x_1] [x_1] [bank_account_9]';
    assert.equal(findMaskedToken(text), '[x_1]');
    assert.deepEqual(maskedTokensIn(text, 2), ['[x_1]', '[x_1]']);
    assert.deepEqual(maskedTokensIn(text, 0), []);
    assert.deepEqual(maskedTokensIn(text), ['[x_1]', '[x_1]', '[bank_account_9]']);
    assert.equal(withoutMaskedTokens(text), '[[bad name_0]]');
    assert.equal(withoutMaskedTokens('[organization_1]-dossier for team-[person_1]'), 'dossier for team');
    for (const s of ['[a_]', '[_1]', '[ABC_9]', '[name10]', '[' + 'x'.repeat(79) + '_1]']) {
        assert.equal(findMaskedToken(s), null);
        assert.deepEqual(maskedTokensIn(s), []);
        assert.equal(withoutMaskedTokens(s), s);
    }
});
