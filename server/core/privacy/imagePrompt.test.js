'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { keepsTokensInArgs, tokeniseImagePrompt } = require('./imagePrompt.mts');
const { classifyToolClass } = require('./orgShield');

const map = { '[person_1]': 'Jan de Vries', '[email_1]': 'jan@example.nl' };

test('the image prompt goes to the image provider with the placeholders, never the real values', () => {
    const out = tokeniseImagePrompt('A portrait of Jan de Vries holding a sign with jan@example.nl', 'c1', () => map);
    assert.equal(out, 'A portrait of [person_1] holding a sign with [email_1]');
});

test('a prompt the model already wrote in placeholders stays as it is', () => {
    assert.equal(tokeniseImagePrompt('A portrait of [person_1]', 'c1', () => map), 'A portrait of [person_1]');
});

test('no conversation or no map: the prompt is unchanged', () => {
    assert.equal(tokeniseImagePrompt('A cat', null, () => map), 'A cat');
    assert.equal(tokeniseImagePrompt('A cat', 'c1', () => ({})), 'A cat');
});

test('the image tool keeps the placeholders in its arguments (the real values are not put back)', () => {
    assert.equal(keepsTokensInArgs('generate_image'), true);
    assert.equal(keepsTokensInArgs('gmail_send'), false);
});

test('the image provider is outside Bee Flow: the "Outside tools" rules apply to the image prompt', () => {
    assert.equal(classifyToolClass('generate_image', {}), 'external');
});

test('no placeholder reaches the image either: the model would draw it as text, and nothing real goes in its place', () => {
    const { imagePromptForProvider } = require('./imagePrompt.mts');
    const maps = { '[organization_6]': 'Wmo', ...map };
    assert.equal(imagePromptForProvider('Infographic titled "[organization_6]-dossier in beeld", 2026', 'c1', () => maps), 'Infographic titled "dossier in beeld", 2026');
    assert.equal(imagePromptForProvider('A dossier-[organization_6] cover', 'c1', () => maps), 'A dossier cover');
    assert.equal(imagePromptForProvider('A portrait of Jan de Vries next to [person_1]', 'c1', () => map), 'A portrait of next to');
    assert.equal(imagePromptForProvider('A cat on a mat [not a token]', null, () => map), 'A cat on a mat [not a token]');
});
