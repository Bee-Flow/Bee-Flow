'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { buildDocumentContext, buildSelectionContext, buildSystemPrompt } = require('./context');
const { buildToolList } = require('../../../usecases/ai/notebookChat/toolLoop');

const NO_SCANS = { _failClosed: false, _abortFailClosed: () => {}, _scanViaLedger: async () => ({}), _abortBlocked: () => {} };
const docCtx = (markdown, extra = {}) => buildDocumentContext({
    documentContent: '<p>x</p>', notebook: { documentMd: markdown }, notebookId: 'nb-1', docShield: { enabled: false }, scans: NO_SCANS, ...extra,
});
const LONG_DOC = Array.from({ length: 4000 }, (_, i) => `## Section ${i}\nSome text about part ${i} of the report.`).join('\n\n');

// "the notebook_doc_* tools" is a family, not a tool name.
const namedNotebookTools = (text) => [...new Set(String(text).match(/\bnotebook_[a-z_]+/g) || [])].filter((n) => !n.endsWith('_'));
const offered = (opts) => new Set(buildToolList(opts).map((t) => t.function?.name));

test('a truncated document points the model at notebook_doc_read, not at the sources or the user', async () => {
    const { documentContext, documentTruncation } = await docCtx(LONG_DOC);
    assert.ok(documentTruncation, 'the fixture is over the budget');
    assert.match(documentContext, /call notebook_doc_read: it returns the whole document/);
    assert.doesNotMatch(documentContext, /notebook_kb_search/);
    assert.doesNotMatch(documentContext, /ask them to quote/);
});

test('a viewer turn is told it can read the document but not change it, and names no tool its menu lacks', async () => {
    const menu = offered({ canWrite: false, kbIds: [], searchAvailable: true });
    for (const markdown of ['Short document.', LONG_DOC]) {
        const { documentContext } = await docCtx(markdown, { canWrite: false });
        assert.match(documentContext, /You can read this document \(notebook_doc_read\) but not change it/);
        assert.doesNotMatch(documentContext, /write, or edit/);
    }
    const empty = await buildDocumentContext({ documentContent: '', notebook: {}, notebookId: 'nb-1', docShield: { enabled: false }, scans: NO_SCANS, canWrite: false });
    assert.doesNotMatch(empty.documentContext, /notebook_doc_write/);
    const selectionContext = buildSelectionContext({ text: 'A paragraph.', action: 'shorten' }, { canWrite: false });
    assert.doesNotMatch(selectionContext, /notebook_doc_replace/);
    assert.match(selectionContext, /give the revised version in the chat/);

    const prompt = buildSystemPrompt({
        today: 'Monday', notebook: { name: 'N' }, sourceSummary: '(No sources added yet)', searchAvailable: true,
        kbContext: '', documentContext: (await docCtx('Short document.', { canWrite: false })).documentContext, selectionContext, timezone: 'UTC',
        canWrite: false,
    });
    const missing = namedNotebookTools(prompt).filter((n) => !menu.has(n));
    assert.deepEqual(missing, [], 'the viewer prompt names tools the viewer menu does not offer');
    assert.match(prompt, /Never say you changed the document/);
    assert.doesNotMatch(prompt, /do NOT just return the modified text in chat/);
});

test('an editor turn keeps the write tools in its prompt', async () => {
    const { documentContext } = await docCtx('Short document.');
    const prompt = buildSystemPrompt({
        today: 'Monday', notebook: { name: 'N' }, sourceSummary: '(No sources added yet)', searchAvailable: true,
        kbContext: '', documentContext, selectionContext: '', timezone: 'UTC',
    });
    const menu = offered({ canWrite: true, kbIds: [], searchAvailable: true });
    assert.deepEqual(namedNotebookTools(prompt).filter((n) => !menu.has(n)), []);
    assert.match(prompt, /notebook_doc_replace/);
    assert.match(prompt, /notebook_add_source/);
});
