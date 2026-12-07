/**
 * The web results cards of a direct-chat answer are stored with it, so the card is there after a reload.
 *
 * Run: cd server && node --test usecases/ai/directChat/finalizeRows.webSearches.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { buildAssistantRow } = require('./finalizeRows');

/** @param {Record<string, unknown>} t */
function assistantRow(t) {
    return buildAssistantRow(/** @type {any} */ ({
        fullContent: 'Antwoord.', modelId: 'm', resolvedTier: 'standard', modelTier: 'standard',
        tokenisationInfo: null, memoryUsed: [], thinkingParts: [], thinkingContent: '', convId: null,
        generatedImages: [], generatedAudio: [], generatedFiles: [], collectedEmailDrafts: [], collectedCalendarDrafts: [],
        collectedMapEmbeds: [], collectedToolHistory: [], sessionSkills: [], kbSources: [], chatSources: [], persistedAttachments: [],
        ...t,
    }));
}

test('the answer keeps the cards of its web searches', () => {
    const search = { query: 'q', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z', sources: [{ url: 'https://a.nl/', title: 'A', host: 'a.nl' }] };
    assert.deepStrictEqual(assistantRow({ webSearches: [search] }).webSearches, [search]);
});

test('an answer without a web search stores no field', () => {
    assert.ok(!('webSearches' in assistantRow({ webSearches: [] })));
    assert.ok(!('webSearches' in assistantRow({})));
});
