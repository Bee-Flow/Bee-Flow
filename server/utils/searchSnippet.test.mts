import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snippetAround } from './searchSnippet.mts';

test('a markdown link in the excerpt shows its label, not the path behind it', () => {
    const text = 'Klaar: [Offerte 2026-0412 Bakkerij](/app/studio/documents/70ba0a13-86bb-4cde-9f00-123456789abc) staat in Documenten.';
    assert.equal(snippetAround(text, 'offerte'), 'Klaar: Offerte 2026-0412 Bakkerij staat in Documenten.');
});

test('text without a link is cut around the term as before', () => {
    assert.equal(snippetAround('Een korte tekst met offerte erin', 'offerte'), 'Een korte tekst met offerte erin');
    assert.equal(snippetAround('niets', 'offerte'), null);
});

test('brackets that are no link stay', () => {
    assert.equal(snippetAround('Zie [bijlage] en (haakjes) voor offerte', 'offerte'), 'Zie [bijlage] en (haakjes) voor offerte');
});
