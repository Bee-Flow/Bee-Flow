/**
 * Unit tests for interrupted-turn persistence message building.
 *
 * Run: node --test usecases/ai/directChat/interruptedTurn.test.js
 */

const test = require('node:test');
const assert = require('assert');
const { buildInterruptedTurnMessages } = require('./interruptedTurn');

const BASE = [{ role: 'user', content: 'earlier', timestamp: '2026-07-19T10:00:00.000Z' }];

test('returns null when no side-effecting tool ran', () => {
    const msgs = buildInterruptedTurnMessages({
        baseMessages: BASE,
        tokenizedMessage: 'find my issues',
        toolHistory: [
            { name: 'youtrack_search_issues', args: { query: 'x' }, status: 'done', resultPreview: '{"count":0}' },
        ],
        errorNote: 'stream died',
    });
    assert.strictEqual(msgs, null);
});

test('returns null for an empty/missing toolHistory', () => {
    assert.strictEqual(buildInterruptedTurnMessages({ baseMessages: BASE, tokenizedMessage: 'x', toolHistory: [], errorNote: 'e' }), null);
    assert.strictEqual(buildInterruptedTurnMessages({ baseMessages: BASE, tokenizedMessage: 'x', errorNote: 'e' }), null);
});

test('persists user + assistant rows when a side effect ran', () => {
    const toolHistory = [
        { name: 'youtrack_search_issues', args: { query: 'x' }, status: 'done', resultPreview: '{"count":0}' },
        { name: 'youtrack_create_issue', args: { projectId: '0-1', summary: 'Bug' }, status: 'done', resultPreview: 'Issue created: PROJ-42 — "Bug"' },
    ];
    const msgs = buildInterruptedTurnMessages({
        baseMessages: BASE,
        tokenizedMessage: 'maak een issue aan',
        persistedAttachments: [{ name: 'log.txt' }],
        toolHistory,
        errorNote: 'API error: stream died',
    });

    assert.strictEqual(msgs.length, 3);
    assert.strictEqual(msgs[0], BASE[0], 'base messages carried over');

    const userSave = msgs[1];
    assert.strictEqual(userSave.role, 'user');
    assert.strictEqual(userSave.content, 'maak een issue aan');
    assert.deepStrictEqual(userSave.attachments, [{ name: 'log.txt' }]);

    const assistantSave = msgs[2];
    assert.strictEqual(assistantSave.role, 'assistant');
    assert.strictEqual(assistantSave.interrupted, true);
    assert.strictEqual(assistantSave.toolHistory, toolHistory);
    assert.match(assistantSave.modelNote, /ALREADY completed and MUST NOT be repeated/);
    assert.match(assistantSave.modelNote, /youtrack_create_issue/);
    assert.match(assistantSave.modelNote, /PROJ-42/);
    assert.match(assistantSave.modelNote, /API error: stream died/);
    assert.ok(!assistantSave.modelNote.includes('youtrack_search_issues'), 'read-only calls stay out of the note');
});

test('does not mutate baseMessages and tolerates a null base', () => {
    const base = [...BASE];
    buildInterruptedTurnMessages({
        baseMessages: base,
        tokenizedMessage: 'x',
        toolHistory: [{ name: 'youtrack_create_issue', args: {}, status: 'done', resultPreview: 'ok' }],
        errorNote: 'e',
    });
    assert.strictEqual(base.length, 1);

    const msgs = buildInterruptedTurnMessages({
        baseMessages: null,
        tokenizedMessage: 'x',
        toolHistory: [{ name: 'youtrack_create_issue', args: {}, status: 'done', resultPreview: 'ok' }],
        errorNote: 'e',
    });
    assert.strictEqual(msgs.length, 2);
});

test('classifier is injectable and unknown tools default to side-effecting', () => {
    const hist = [{ name: 'mcp_thing_send', args: {}, status: 'done', resultPreview: 'sent' }];
    const msgs = buildInterruptedTurnMessages({
        baseMessages: [], tokenizedMessage: 'x', toolHistory: hist, errorNote: 'e',
    });
    assert.ok(msgs, 'unknown tool treated as side effect (fail-closed)');

    const none = buildInterruptedTurnMessages({
        baseMessages: [], tokenizedMessage: 'x', toolHistory: hist, errorNote: 'e',
        isSideEffect: () => false,
    });
    assert.strictEqual(none, null);
});

test('long args are truncated in the note', () => {
    const msgs = buildInterruptedTurnMessages({
        baseMessages: [],
        tokenizedMessage: 'x',
        toolHistory: [{ name: 'youtrack_create_issue', args: { description: 'a'.repeat(500) }, status: 'done', resultPreview: 'ok' }],
        errorNote: 'e',
    });
    const line = msgs[1].modelNote.split('\n')[1];
    assert.ok(line.length < 450, `note line stays compact (${line.length} chars)`);
});

test('an overtaken interrupted turn is placed after the message it was asked on', () => {
    const base = [
        { id: 'r1', role: 'user', content: 'earlier' },
        { id: 'r2', role: 'user', content: 'asked later, finished first' },
    ];
    const msgs = buildInterruptedTurnMessages({
        baseMessages: base,
        tokenizedMessage: 'create the issue',
        toolHistory: [{ name: 'youtrack_create_issue', args: {}, status: 'done' }],
        errorNote: 'stream died',
        anchorId: 'r1',
    });
    assert.deepStrictEqual(msgs.map(m => String(m.content).slice(0, 16)), ['earlier', 'create the issue', String(msgs[2].content).slice(0, 16), 'asked later, fin']);
    assert.strictEqual(msgs[2].role, 'assistant');
});

test('the person sees a calm line and the files the turn made; the note for the model is kept apart', () => {
    const card = { name: 'Deck.pptx', kind: 'powerpoint', officeOf: { name: 'Deck.pptx', version: 6, storageKey: 'users/u1/library/d/v6.pptx' } };
    const msgs = buildInterruptedTurnMessages({
        baseMessages: [],
        tokenizedMessage: 'make the title bigger',
        toolHistory: [{ name: 'office_edit', args: { operations: [{ op: 'format_text' }] }, status: 'done', resultPreview: '{"version":6,"url":"/api/studio-documents/x/file/download?version=6"}' }],
        errorNote: 'Error: Connection error.',
        visibleLine: 'De wijziging staat klaar als versie 6; daarna viel de verbinding weg.',
        partialContent: 'Ik maak de titel groter.',
        files: [card],
    });
    const row = msgs[1];
    assert.strictEqual(row.content, 'Ik maak de titel groter.\n\nDe wijziging staat klaar als versie 6; daarna viel de verbinding weg.');
    assert.ok(!row.content.includes('MUST NOT'), 'no note for the model in what the person reads');
    assert.ok(!row.content.includes('/api/'), 'no address in what the person reads');
    assert.match(row.modelNote, /office_edit/);
    assert.deepStrictEqual(row.files, [card]);
});

test('the calm line names the new version and why the answer stopped, in the person\'s words', async () => {
    const { interruptedLine } = require('./interruptedTurn');
    const asked = [];
    const translate = async (locale, key, vars) => { asked.push({ locale, key, vars }); return `${key}:${JSON.stringify(vars)}`; };
    const lost = Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' });
    const card = { name: 'Deck.pptx', officeOf: { name: 'Deck.pptx', version: 6 } };
    assert.strictEqual(await interruptedLine({ files: [{ name: 'a.png' }, card], error: lost, locale: 'nl', translate }), 'chat_interrupted.version_ready_connection:{"version":6}');
    assert.strictEqual(await interruptedLine({ files: [card], error: new Error('bad gateway'), locale: 'nl', translate }), 'chat_interrupted.version_ready:{"version":6}');
    assert.strictEqual(await interruptedLine({ files: [], error: lost, locale: 'nl', translate }), 'chat_interrupted.steps_done_connection:{}');
    assert.strictEqual(await interruptedLine({ files: null, error: null, locale: 'nl', translate }), 'chat_interrupted.steps_done:{}');
    assert.ok(asked.every((a) => a.locale === 'nl'));
});

test('what the person is shown of a stored conversation: never a note for the model, also of an answer stored before the split', async () => {
    const { shownMessages } = require('./interruptedTurn');
    const translate = async (_l, key) => `<${key}>`;
    const legacy = { role: 'assistant', interrupted: true, content: '[The response was interrupted by an error, but these actions had ALREADY completed and MUST NOT be repeated:\n - office_edit({}) → {"url":"/api/x"}\nError: Connection error.]' };
    const current = { role: 'assistant', interrupted: true, content: 'De wijziging staat klaar als versie 6; daarna viel de verbinding weg.', modelNote: '[The response was interrupted …]' };
    const plain = { role: 'assistant', content: 'Hallo' };
    const shown = await shownMessages([plain, legacy, current], { locale: 'nl', translate });
    assert.deepStrictEqual(shown[0], plain);
    assert.strictEqual(shown[1].content, '<chat_interrupted.steps_done_connection>');
    assert.strictEqual(shown[2].content, current.content);
    assert.ok(shown.every((m) => !('modelNote' in m)));
    assert.ok(!JSON.stringify(shown).includes('MUST NOT'));
});

test('every answer stored before the split gets its own calm line: its own files and its own error', async () => {
    const { shownMessages } = require('./interruptedTurn');
    const translate = async (/** @type {string} */ _l, /** @type {string} */ key, /** @type {Record<string, unknown> | undefined} */ vars) => key + (vars?.version ? ` v${vars.version}` : '');
    const note = (/** @type {string} */ error) => `[The response was interrupted by an error, but these actions had ALREADY completed and MUST NOT be repeated:\n - office_edit({}) → done\nError: ${error}]`;
    const first = { role: 'assistant', interrupted: true, files: [{ officeOf: { name: 'A.docx', version: 6 } }], content: note('Connection error.') };
    const asked = { role: 'user', content: 'en nu?' };
    const second = { role: 'assistant', interrupted: true, content: note('API error: overloaded') };
    const shown = /** @type {{ content: string }[]} */ (await shownMessages([first, asked, second], { locale: 'nl', translate }));
    assert.strictEqual(shown[0].content, 'chat_interrupted.version_ready_connection v6');
    assert.strictEqual(shown[2].content, 'chat_interrupted.steps_done');
});

test('the live turn ends on the calm line and a done marked as interrupted, as the stored row is', () => {
    const { endWithCalmLine } = require('./interruptedTurn');
    /** @type {[string, unknown][]} */
    const sent = [];
    const send = (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push([event, data]); };
    assert.strictEqual(endWithCalmLine({ res: {}, send, fullContent: 'Half', convId: 'c1' }, 'The steps above were done.'), true);
    assert.deepStrictEqual(sent, [['content', { text: '\n\nThe steps above were done.' }], ['done', { conversationId: 'c1', interrupted: true }]]);
    sent.length = 0;
    endWithCalmLine({ res: {}, send, convId: 'c2', incognito: true }, 'line');
    assert.deepStrictEqual(sent[1], ['done', { interrupted: true }]);
});
