// @typecheck strict
/**
 * Which tool results become a file card under the answer: a file the tool made (it has an address), never the
 * `file: { name, version }` a reading tool names to say which file it read (office_inspect). Those became bare cards
 * without buttons above the real one.
 *
 * Run: cd server && node --test usecases/ai/directChat/toolResultEvents.files.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const emit = require(path.join(process.cwd(), 'usecases/ai/directChat/toolResultEvents.js'));
const fn = typeof emit === 'function' ? emit : emit.emitToolResultEvents;

test('a card the tool made is kept; a file a tool only read is not a card', () => {
    /** @type {Array<{ event: string, data: unknown }>} */
    const sent = [];
    const turn = { send: (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push({ event, data }); }, collectedEmailDrafts: [], collectedCalendarDrafts: [], generatedAudio: [], generatedFiles: /** @type {unknown[]} */ ([]) };
    const card = { kind: 'word', name: 'Memo.docx', url: '/api/studio-documents/d1/file/download?version=2', source: 'office_edit' };
    fn(turn, [
        { _toolName: 'office_inspect', _toolResult: { file: { name: 'Naamloos document.docx', version: 1 }, view: 'outline' } },
        { _toolName: 'office_edit', _toolResult: { file: card, version: 2 } },
    ], { streamed: true });
    assert.deepStrictEqual(turn.generatedFiles, [card]);
    assert.deepStrictEqual(sent.filter((s) => s.event === 'file').map((s) => s.data), [card]);
});
