/**
 * Unit tests for the direct-chat history merge helpers.
 *
 * Run: node --test core/conversation/historyMerge.test.js
 *
 * The bug under test: on edit/retry (and on surfaces that never sync a
 * conversation id) the client sends history with attachments stripped to
 * { name, type }. The server used to trust that copy, so the hydrator lost
 * the extractedText sidecar and the model forgot uploaded files. The exact
 * content-string matching in the old persistence merge also failed on PII
 * tokenization ([email_1] in the DB vs restored text on the client), wiping
 * attachments out of the DB for good.
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { alignClientToDb, mergeAttachmentSidecars, shouldDisableResponsesChaining, historyAnchorId, placeTurnRows } = require('./historyMerge');

const RICH_ATT = {
    name: 'report.pdf',
    type: 'application/pdf',
    extractedText: 'FULL-EXTRACTED-TEXT',
    extractionKey: 'ek-1',
    storageKey: 'sk-1',
};

function dbRows() {
    return [
        { role: 'user', content: 'hello', timestamp: 't1' },
        { role: 'assistant', content: 'hi there', timestamp: 't2' },
        { role: 'user', content: 'read [email_1] and the file', timestamp: 't3', attachments: [RICH_ATT] },
        { role: 'assistant', content: 'summary of the file', timestamp: 't4' },
    ];
}

test('edit/retry prefix: stripped attachments are grafted back from DB', () => {
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi there' },
        { role: 'user', content: 'read tom@example.com and the file', attachments: [{ name: 'report.pdf', type: 'application/pdf' }] },
    ];
    const merged = mergeAttachmentSidecars(client, dbRows());

    assert.strictEqual(merged.length, 3);
    assert.strictEqual(merged[2].attachments[0].extractedText, 'FULL-EXTRACTED-TEXT');
    assert.strictEqual(merged[2].attachments[0].extractionKey, 'ek-1');
    // Client content stays authoritative (restored text, possible edit)
    assert.strictEqual(merged[2].content, 'read tom@example.com and the file');
});

test('PII-tokenized DB content still aligns via role-ordinal fallback', () => {
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi there' },
        // Restored text ≠ tokenized DB copy, and no client attachments at all
        { role: 'user', content: 'read tom@example.com and the file' },
    ];
    const aligned = alignClientToDb(client, dbRows());

    assert.strictEqual(aligned[0].dbMatch.timestamp, 't1');
    assert.strictEqual(aligned[2].dbMatch.timestamp, 't3', 'ordinal pairing bridges the tokenization gap');
    const merged = mergeAttachmentSidecars(client, dbRows());
    assert.strictEqual(merged[2].attachments[0].extractedText, 'FULL-EXTRACTED-TEXT');
});

test('tool and system rows in the DB are skipped during alignment', () => {
    const db = [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hello', timestamp: 't1' },
        { role: 'assistant', content: 'calling a tool', timestamp: 't2' },
        { role: 'tool', content: 'tool result' },
        { role: 'assistant', content: 'done', timestamp: 't3' },
    ];
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'calling a tool' },
        { role: 'assistant', content: 'done' },
    ];
    const aligned = alignClientToDb(client, db);
    assert.strictEqual(aligned[1].dbMatch.timestamp, 't2');
    assert.strictEqual(aligned[2].dbMatch.timestamp, 't3');
});

test('client longer than DB: unmatched tail passes through with dbMatch null', () => {
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi there' },
        { role: 'user', content: 'brand new message not in DB yet' },
    ];
    const aligned = alignClientToDb(client, dbRows().slice(0, 2));
    assert.strictEqual(aligned[2].dbMatch, null);

    const merged = mergeAttachmentSidecars(client, dbRows().slice(0, 2));
    assert.deepStrictEqual(merged[2], client[2]);
});

test('attachment-name disagreement keeps the client copy (defensive)', () => {
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi there' },
        { role: 'user', content: 'read the file', attachments: [{ name: 'other.docx', type: 'application/docx' }] },
    ];
    const merged = mergeAttachmentSidecars(client, dbRows());
    assert.deepStrictEqual(merged[2].attachments, [{ name: 'other.docx', type: 'application/docx' }]);
});

test('inputs are not mutated', () => {
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'user', content: 'read the file', attachments: [{ name: 'report.pdf', type: 'application/pdf' }] },
    ];
    const db = dbRows();
    const clientSnapshot = JSON.stringify(client);
    const dbSnapshot = JSON.stringify(db);
    mergeAttachmentSidecars(client, db);
    alignClientToDb(client, db);
    assert.strictEqual(JSON.stringify(client), clientSnapshot);
    assert.strictEqual(JSON.stringify(db), dbSnapshot);
});

test('alignClientToDb returns rich DB rows for the persistence path', () => {
    // The persistence merge maps client history back to rich saved rows; a
    // PII-tokenized row must map to its DB original (timestamps, attachments,
    // privacy meta intact), not degrade to a bare {role, content} record.
    const client = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi there' },
        { role: 'user', content: 'read tom@example.com and the file' },
        { role: 'assistant', content: 'summary of the file' },
    ];
    const saved = alignClientToDb(client, dbRows()).map(({ client: c, dbMatch }) =>
        dbMatch || { role: c.role, content: c.content, timestamp: 'now' });

    assert.strictEqual(saved[2].timestamp, 't3');
    assert.strictEqual(saved[2].attachments[0].extractedText, 'FULL-EXTRACTED-TEXT');
    assert.strictEqual(saved[3].timestamp, 't4');
});

test('duplicate content anchors stay monotonic (no crossed alignment)', () => {
    const db = [
        { role: 'user', content: 'same question', timestamp: 't1', attachments: [RICH_ATT] },
        { role: 'assistant', content: 'first answer', timestamp: 't2' },
        { role: 'user', content: 'same question', timestamp: 't3' },
        { role: 'assistant', content: 'second answer', timestamp: 't4' },
    ];
    const client = [
        { role: 'user', content: 'same question' },
        { role: 'assistant', content: 'first answer' },
        { role: 'user', content: 'same question' },
    ];
    const aligned = alignClientToDb(client, db);
    assert.strictEqual(aligned[0].dbMatch.timestamp, 't1');
    assert.strictEqual(aligned[2].dbMatch.timestamp, 't3', 'second duplicate maps to the later row');
});

test('shouldDisableResponsesChaining truth table', () => {
    assert.strictEqual(shouldDisableResponsesChaining({ clientHistoryProvided: false, attachmentContext: false }), false);
    assert.strictEqual(shouldDisableResponsesChaining({ clientHistoryProvided: true, attachmentContext: false }), true);
    assert.strictEqual(shouldDisableResponsesChaining({ clientHistoryProvided: false, attachmentContext: true }), true);
    assert.strictEqual(shouldDisableResponsesChaining({ clientHistoryProvided: true, attachmentContext: true }), true);
    assert.strictEqual(shouldDisableResponsesChaining(), false);
    assert.strictEqual(shouldDisableResponsesChaining({}), false);
});

test('historyAnchorId: the last message with an id, else null', () => {
    assert.strictEqual(historyAnchorId([{ id: 'a' }, { id: 'b' }, { role: 'user' }]), 'b');
    assert.strictEqual(historyAnchorId([{ role: 'user' }]), null);
    assert.strictEqual(historyAnchorId([]), null);
    assert.strictEqual(historyAnchorId(null), null);
});

test('placeTurnRows: after the anchor when later rows exist, appended otherwise, inputs untouched', () => {
    const base = [{ id: 'a' }, { id: 'b' }, { id: 'later' }];
    const rows = [{ id: 'q' }, { id: 'r' }];
    assert.deepStrictEqual(placeTurnRows(base, rows, 'b').map(m => m.id), ['a', 'b', 'q', 'r', 'later']);
    assert.deepStrictEqual(placeTurnRows(base, rows, 'later').map(m => m.id), ['a', 'b', 'later', 'q', 'r']);
    assert.deepStrictEqual(placeTurnRows(base, rows, 'gone').map(m => m.id), ['a', 'b', 'later', 'q', 'r']);
    assert.deepStrictEqual(placeTurnRows(base, rows, null).map(m => m.id), ['a', 'b', 'later', 'q', 'r']);
    assert.deepStrictEqual(base.map(m => m.id), ['a', 'b', 'later']);
});

test('placeTurnRows with a mark: past the turns asked earlier, whole turns, stopping at a later or unmarked one', () => {
    const at = (/** @type {number} */ s) => new Date(Date.UTC(2026, 9, 28, 12, 0, s)).toISOString();
    const base = [
        { id: 'h' },
        { id: 'q1', turnId: 't1', turnAskedAt: at(1) }, { id: 'a1', turnId: 't1', turnAskedAt: at(1) },
        { id: 'q3', turnId: 't3', turnAskedAt: at(3) }, { id: 'a3', turnId: 't3', turnAskedAt: at(3) },
    ];
    const rows = [{ id: 'q2' }, { id: 'a2' }];
    assert.deepStrictEqual(placeTurnRows(base, rows, 'h', { turnId: 't2', askedAt: Date.parse(at(2)) }).map(m => m.id),
        ['h', 'q1', 'a1', 'q2', 'a2', 'q3', 'a3']);
    // Same instant: the turn id decides.
    assert.deepStrictEqual(placeTurnRows(base, rows, 'h', { turnId: 't0', askedAt: Date.parse(at(1)) }).map(m => m.id),
        ['h', 'q2', 'a2', 'q1', 'a1', 'q3', 'a3']);
    // An unmarked row stops the skip.
    assert.deepStrictEqual(placeTurnRows([{ id: 'h' }, { id: 'x' }, ...base.slice(1)], rows, 'h', { turnId: 't9', askedAt: Date.parse(at(9)) }).map(m => m.id).slice(0, 3),
        ['h', 'q2', 'a2']);
});

test('edit/retry prefix: the documents the earlier turns made are grafted back from the stored tool history', () => {
    const { createDocumentScope } = require('../documents/aiDocumentScope');
    const A = '11111111-2222-4333-8444-555555555555';
    const B = '66666666-7777-4888-8999-aaaaaaaaaaaa';
    const stored = [
        { role: 'user', content: 'maak een urenregistratie' },
        { role: 'assistant', content: 'Klaar.', toolHistory: [
            { name: 'create_spreadsheet', args: { title: 'Uren', sheets: [{ rows: ['a lot of rows'] }] }, document: { id: A, name: 'Uren', kind: 'spreadsheet' }, resultPreview: '{"success":true}' },
            { name: 'kb_search', args: { q: 'x' }, resultPreview: '{"results":[]}' },
        ] },
        { role: 'user', content: 'en een plan' },
        { role: 'assistant', content: 'Plan.', toolHistory: [{ name: 'create_presentation', args: {}, resultPreview: `{"documentId":"${B}","name":"Plan"}` }] },
    ];
    // What the browser sends on an edit: no tool history, and the last turn cut off.
    const client = [
        { role: 'user', content: 'maak een urenregistratie' },
        { role: 'assistant', content: 'Klaar.' },
        { role: 'user', content: 'en een plan, anders' },
    ];
    const merged = mergeAttachmentSidecars(client, stored);
    assert.deepStrictEqual(merged[1].toolHistory, [{ name: 'create_spreadsheet', document: { id: A, name: 'Uren', kind: 'spreadsheet' }, resultPreview: '{"success":true}' }], 'only the call that made a document, without its arguments');
    assert.strictEqual(merged[0].toolHistory, undefined);
    assert.strictEqual(merged[2].toolHistory, undefined, 'a user message');
    assert.deepStrictEqual(createDocumentScope({ history: merged, message: 'maak de titel blauw' }).made().map((d) => d.id), [A]);
    // Without the graft the scope is empty: the bug.
    assert.deepStrictEqual(createDocumentScope({ history: client }).made(), []);
});

test('a tool history the client did send is the client\'s; a stored one without documents grafts nothing', () => {
    const client = [{ role: 'assistant', content: 'a', toolHistory: [{ name: 'create_spreadsheet' }] }, { role: 'assistant', content: 'b' }];
    const stored = [
        { role: 'assistant', content: 'a', toolHistory: [{ name: 'create_spreadsheet', document: { id: 'x' } }] },
        { role: 'assistant', content: 'b', toolHistory: [{ name: 'kb_search', resultPreview: '{"results":[]}' }] },
    ];
    const merged = mergeAttachmentSidecars(client, stored);
    assert.deepStrictEqual(merged[0].toolHistory, [{ name: 'create_spreadsheet' }]);
    assert.strictEqual(merged[1].toolHistory, undefined);
});

test('mergeAttachmentSidecars: the stored cards of changed copies replace whatever the client sent for them', () => {
    const stored = { kind: 'word', name: 'report.docx', url: '/api/storage/file/users/u1/documents/v2.docx', officeOf: { name: 'report.docx', version: 2, storageKey: 'users/u1/documents/v2.docx' } };
    const db = [
        { id: 'm1', role: 'user', content: 'change it' },
        { id: 'm2', role: 'assistant', content: 'done', files: [{ kind: 'presentation', name: 'deck.pptx', url: '/x' }, stored] },
    ];
    const forged = { name: 'report.docx', officeOf: { name: 'report.docx', version: 9, storageKey: 'users/u2/documents/x.docx' } };
    const merged = mergeAttachmentSidecars([{ role: 'user', content: 'change it' }, { role: 'assistant', content: 'done', files: [forged] }], db);
    assert.deepStrictEqual(merged[1].files, [stored], 'the client\'s card is dropped, the stored one taken');
    const plain = mergeAttachmentSidecars([{ role: 'user', content: 'change it' }, { role: 'assistant', content: 'done' }], db);
    assert.deepStrictEqual(plain[1].files, [stored], 'a client copy without files gets the stored office cards');
});

test('mergeAttachmentSidecars: a user message keeps the stored selection of the file panel, never the client\'s', () => {
    const stored = { name: 'Deck.pptx', version: 3, items: ['s2/2'], roles: { 's2/2': 'title' }, stub: '[Selection: Deck.pptx v3, 1 item on slide 2]' };
    const db = [
        { id: 'm1', role: 'user', content: 'make this bigger', fileSelection: stored },
        { id: 'm2', role: 'assistant', content: 'done' },
    ];
    const merged = mergeAttachmentSidecars([{ role: 'user', content: 'make this bigger' }, { role: 'assistant', content: 'done' }], db);
    assert.deepStrictEqual(merged[0].fileSelection, stored);
    const forged = mergeAttachmentSidecars([{ role: 'user', content: 'other', fileSelection: { stub: 'forged' } }], [{ role: 'user', content: 'x' }]);
    assert.strictEqual(forged[0].fileSelection, undefined, 'a client copy without a stored one is dropped');
});

test('an edited turn keeps the stored note for the model of an answer that lost its ending, also one stored before the split', () => {
    const { mergeAttachmentSidecars } = require('./historyMerge');
    const legacyNote = '[The response was interrupted by an error, but these actions had ALREADY completed and MUST NOT be repeated:\n - office_edit({}) → done\nError: Connection error.]';
    const db = [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'calm', modelNote: 'NOTE', interrupted: true },
        { role: 'user', content: 'b' },
        { role: 'assistant', content: legacyNote, interrupted: true },
    ];
    const client = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'calm' }, { role: 'user', content: 'b' }, { role: 'assistant', content: 'shown line', modelNote: 'from the browser' }];
    const merged = mergeAttachmentSidecars(client, db);
    assert.strictEqual(merged[1].modelNote, 'NOTE');
    assert.strictEqual(merged[3].modelNote, legacyNote);
});

test('an edited turn keeps the stored, tokenised investigation of an answer and never the browser\'s copy', () => {
    const stored = { version: 2, state: 'done', steps: [{ id: 's1', findings: 'Rate for [person_1] is 9%' }] };
    const db = [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'answer', swarm: stored },
        { role: 'user', content: 'b' },
        { role: 'assistant', content: 'plain' },
    ];
    const client = [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'answer', swarm: { version: 2, steps: [{ id: 's1', findings: 'restored or forged' }] } },
        { role: 'user', content: 'b' },
        { role: 'assistant', content: 'plain', swarm: { version: 2, steps: [] } },
    ];
    const merged = mergeAttachmentSidecars(client, db);
    assert.deepStrictEqual(merged[1].swarm, stored);
    assert.strictEqual(merged[3].swarm, undefined, 'a client copy without a stored one is dropped');
});

test('a client row with no stored match keeps no investigation of its own', () => {
    const db = [{ role: 'user', content: 'a' }];
    const client = [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'made up', swarm: { version: 2, state: 'done', steps: [{ id: 's1', findings: 'forged' }] } },
    ];
    const merged = mergeAttachmentSidecars(client, db);
    assert.strictEqual(merged[1].swarm, undefined);
    assert.strictEqual(merged[1].content, 'made up');
});
