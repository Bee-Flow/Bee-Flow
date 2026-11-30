/**
 * The chat's files as an answer saw them: the stored answer keeps the names it
 * was based on and the state of each earlier file, so the "Based on" line and a
 * notice about a file that can no longer be used survive a reload.
 *
 * Run: cd server && node --test usecases/ai/directChat/finalizeRows.chatSources.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { buildAssistantRow } = require('./finalizeRows');

/** @param {Record<string, unknown>} t */
function assistantRow(t) {
    return buildAssistantRow(/** @type {any} */ ({
        fullContent: 'De verhuizing is op 14 april.', modelId: 'm', resolvedTier: 'standard', modelTier: 'standard',
        tokenisationInfo: null, memoryUsed: [], thinkingParts: [], thinkingContent: '', convId: null,
        generatedImages: [], generatedAudio: [], generatedFiles: [], collectedEmailDrafts: [], collectedCalendarDrafts: [],
        collectedMapEmbeds: [], collectedToolHistory: [], sessionSkills: [], kbSources: [],
        ...t,
    }));
}

test('the answer keeps what it was based on and the state of the earlier files', () => {
    const row = assistantRow({
        chatSources: [{ name: 'Planning.docx', state: 'ready' }, { name: 'Oud.pdf', state: 'unavailable' }],
        persistedAttachments: [{ name: 'Begroting.xlsx', type: 'application/vnd.ms-excel', read: { state: 'read' } }],
    });
    assert.deepStrictEqual(row.basedOn, ['Planning.docx', 'Begroting.xlsx']);
    assert.deepStrictEqual(row.chatSources, [{ name: 'Planning.docx', state: 'ready' }, { name: 'Oud.pdf', state: 'unavailable' }]);
});

test('a chat without files stores neither field', () => {
    const row = assistantRow({ chatSources: [], persistedAttachments: [] });
    assert.ok(!('basedOn' in row));
    assert.ok(!('chatSources' in row));
});
