// @typecheck
/**
 * What the files of a chat are worth to the next answer (source bar, "Based on").
 *
 * Run: node --test core/documents/chatSources.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { describeChatSources, basedOnNames } = require('./chatSources.mts');
const { markPersistedSidecars } = require('../conversation/historyMerge');

test('a stored full text, an inline text and a cut text read as ready, ready and partial', () => {
    const stored = [{ role: 'user', attachments: [
        { name: 'plan.pdf', type: 'application/pdf', extractedText: 'start\n\n[…middle of plan.pdf left out here]\n\nend', extractionKey: 'users/a/extractions/1.txt', read: { state: 'read', pages: 40 } },
        { name: 'notes.txt', type: 'text/plain', extractedText: 'all of it', read: { state: 'read' } },
        { name: 'long.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extractedText: 'a\n[…middle of long.docx left out here]\nz' },
    ] }];
    markPersistedSidecars(stored);
    assert.deepEqual(describeChatSources(stored, 'me'), [
        { name: 'plan.pdf', state: 'ready' },
        { name: 'notes.txt', state: 'ready' },
        { name: 'long.docx', state: 'partial' },
    ]);
});

test('a file that was read and has no text any more is unavailable; one that never had text is left out', () => {
    const messages = [{ role: 'user', attachments: [
        { name: 'gone.pdf', type: 'application/pdf', read: { state: 'read', pages: 3 } },
        { name: 'never.bin', type: 'application/octet-stream', read: { state: 'unreadable' } },
        { name: 'old.pdf', type: 'application/pdf' },
        { name: 'photo.png', type: 'image/png', url: '/x' },
    ] }];
    assert.deepEqual(describeChatSources(messages, 'me'), [{ name: 'gone.pdf', state: 'unavailable' }]);
});

test('someone else\'s storage key sent in a request body does not make a file ready', () => {
    const fromBody = [{ role: 'user', attachments: [
        { name: 'other.pdf', type: 'application/pdf', extractionKey: 'users/someone-else/x.txt', read: { state: 'read' } },
    ] }];
    assert.deepEqual(describeChatSources(fromBody, 'me'), [{ name: 'other.pdf', state: 'unavailable' }]);
    assert.deepEqual(describeChatSources(fromBody, 'me', { trusted: true }), [{ name: 'other.pdf', state: 'ready' }]);
});

test('a name attached again is listed once, at its latest place and state', () => {
    const messages = [
        { role: 'user', attachments: [{ name: 'Plan.pdf', type: 'application/pdf', read: { state: 'read' } }, { name: 'b.txt', extractedText: 'b' }] },
        { role: 'assistant', content: 'ok' },
        { role: 'user', attachments: [{ name: 'plan.pdf', type: 'application/pdf', extractedText: 'again' }] },
    ];
    assert.deepEqual(describeChatSources(messages, 'me'), [
        { name: 'b.txt', state: 'ready' },
        { name: 'plan.pdf', state: 'ready' },
    ]);
});

test('no messages, odd rows: an empty list', () => {
    assert.deepEqual(describeChatSources(null, 'me'), []);
    assert.deepEqual(describeChatSources([null, { attachments: 'x' }, { attachments: [null, { name: '' }] }], 'me'), []);
});

test('Based on: the usable earlier files and the readable files of this turn, each once', () => {
    const history = [
        { name: 'plan.pdf', state: /** @type {const} */ ('ready') },
        { name: 'gone.pdf', state: /** @type {const} */ ('unavailable') },
        { name: 'long.docx', state: /** @type {const} */ ('partial') },
    ];
    const turn = [
        { name: 'new.xlsx', type: 'application/vnd.ms-excel', read: { state: 'read' } },
        { name: 'PLAN.pdf', type: 'application/pdf', read: { state: 'read' } },
        { name: 'broken.bin', read: { state: 'unreadable' } },
        { name: 'shot.png', type: 'image/png' },
    ];
    assert.deepEqual(basedOnNames(history, turn), ['plan.pdf', 'long.docx', 'new.xlsx']);
    assert.deepEqual(basedOnNames(null, null), []);
});
