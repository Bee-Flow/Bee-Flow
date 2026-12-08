/**
 * DB-free tests for the document chat tools.
 *
 * documentStore is stubbed via installResolveStub BEFORE the first require of
 * ./documentBuilderTools — the real store fires initDB() at load, so a test
 * that pulled it in would hang on pool retries rather than fail. Same reason
 * routes/ai/directChat/toolExec.test.js stubs this module in turn.
 */

const test = require('node:test');
const assert = require('node:assert');

const { installResolveStub } = require('../testUtils/stubRequire');

// ── Stub store ───────────────────────────────────────────────────────
const store = {
    docs: new Map(),
    calls: [],
    house: { enabled: false },
    // Project members who are not the owner, by role (documentStore answers a
    // document filed in a project with the reader's `projectRole`).
    roles: {},
};

function resetStore() {
    store.docs.clear();
    store.calls = [];
    store.house = { enabled: false };
    store.roles = {};
}
const roleOf = (d, userId) => (d.projectId && store.roles[userId]) || null;

const restore = installResolveStub({
    '../stores/documentStore': {
        DOC_TYPES: ['invoice', 'quote', 'letter', 'report', 'document', 'presentation'],
        DEFAULT_DOC_TYPE: 'document',
        createDocument: async ({ userId, name, docType, description, settings }) => {
            store.calls.push({ op: 'create', userId, name, docType, settings });
            const doc = {
                id: `doc_${store.docs.size + 1}`,
                userId,
                name: name || 'Untitled document',
                docType: ['invoice', 'quote', 'letter', 'report', 'document', 'presentation', 'page'].includes(docType) ? docType : 'document',
                description: description || '',
                bodyHtml: '',
                css: '',
                settings: settings || {},
            };
            store.docs.set(doc.id, doc);
            return doc;
        },
        getDocument: async (id, userId) => {
            const d = store.docs.get(id);
            if (!d) return null;
            if (d.userId === userId) return { ...d };
            return roleOf(d, userId) ? { ...d, projectRole: roleOf(d, userId) } : null;
        },
        updateDocument: async (id, userId, updates) => {
            store.calls.push({ op: 'update', id, updates });
            if (store.conflict || store.conflictOnce) {
                store.conflictOnce = false;
                throw Object.assign(new Error('This document changed while you were editing.'), { status: 409, errorClass: 'document_conflict' });
            }
            const d = store.docs.get(id);
            if (!d || (d.userId !== userId && !['editor', 'owner'].includes(roleOf(d, userId)))) return null;
            Object.assign(d, updates);
            return { ...d };
        },
        snapshotVersion: async (id, userId, summary) => {
            store.calls.push({ op: 'snapshot', id, summary });
            return { id: 'v1' };
        },
    },
    // Stubbed for the same reason as the store: the real one requires
    // configStore, which fires initDB() at load. `house` is what the org has
    // configured, so a test can flip it without a database.
    '../core/documents/documentHouseStyle': {
        getHouseStyle: async () => store.house,
        houseStyleFacts: (style) => (style && style.enabled
            ? { companyName: style.companyName, hasLogo: !!style.logoDataUrl, accent: style.accent }
            : null),
    },
});

const { createDocumentScope } = require('../core/documents/aiDocumentScope');
const {
    DOCUMENT_TOOLS,
    isDocumentTool,
    executeDocumentTool,
    documentUrl,
} = require('./documentBuilderTools');

test.after(() => restore());

// The scope rule (core/documents/aiDocumentScope.js) has its own tests below; the
// behaviour tests run with a scope that lets everything through.
const OPEN_SCOPE = { has: () => true, add() {}, markCreated() {}, createdInChat: () => false };
const CTX = { userId: 'u1', documentScope: OPEN_SCOPE };

// ── Tool surface ─────────────────────────────────────────────────────

test('the tool surface is exactly the document tools', () => {
    const names = DOCUMENT_TOOLS.map(t => t.function.name).sort();
    assert.deepStrictEqual(names, ['create_document', 'document_add_to_project', 'document_download', 'document_edit', 'document_read', 'document_templates_list', 'document_write',
        'sheet_create_pivot', 'sheet_evaluate', 'sheet_fill_formula', 'sheet_find', 'sheet_query', 'sheet_replace',
        'template_fill_finish', 'template_fill_review', 'template_fill_set_values', 'template_fill_start', 'template_fill_status']);
    for (const name of names) assert.ok(isDocumentTool(name), `${name} dispatches here`);
    assert.ok(!isDocumentTool('create_webpage'), 'webpage tools are somebody else\'s');
});

test('the dispatcher answers an unknown name and a missing user', async () => {
    assert.deepStrictEqual(await executeDocumentTool('document_nope', {}, CTX), { error: 'Unknown document tool: document_nope' });
    assert.deepStrictEqual(await executeDocumentTool('document_read', { documentId: 'x' }, {}), { error: 'No user context for document tools.' });
});

test('document_download: scope first, unknown ids, and xlsx for spreadsheets only', async () => {
    const { documentId } = await executeDocumentTool('create_document', { name: 'Letter', docType: 'letter' }, CTX);
    const closed = { has: (id) => id === documentId };
    assert.match((await executeDocumentTool('document_download', { documentId: 'other' }, { userId: 'u1', documentScope: closed })).error, /not been shared/);
    assert.match((await executeDocumentTool('document_download', { documentId: 'other' }, { userId: 'u1' })).error, /not been shared/);
    assert.match((await executeDocumentTool('document_download', { documentId, format: 'xlsx' }, { userId: 'u1', documentScope: closed })).error, /for spreadsheets/);
    assert.strictEqual((await executeDocumentTool('document_download', { documentId: 'doc_999' }, CTX)).error, 'Document not found.');
});

test('the sheet_ tools reach only documents in the chat\'s scope', async () => {
    const closed = { has: () => false };
    for (const name of ['sheet_find', 'sheet_replace', 'sheet_query', 'sheet_evaluate', 'sheet_fill_formula', 'sheet_create_pivot']) {
        assert.match((await executeDocumentTool(name, { documentId: 'other', value: 'x' }, { userId: 'u1', documentScope: closed })).error, /not been shared/, name);
    }
    assert.match((await executeDocumentTool('sheet_find', { documentId: 'doc_999', value: 'x' }, CTX)).error, /not found/);
});

test('no tool offers a script slot — a document does not run', () => {
    const json = JSON.stringify(DOCUMENT_TOOLS);
    const props = DOCUMENT_TOOLS.flatMap(t => Object.keys(t.function.parameters.properties || {}));
    assert.ok(!props.includes('js'), 'no js slot');
    assert.ok(!props.includes('script'), 'no script slot');
    // And the model is told so in as many words, since that is what actually
    // stops it writing an onclick into the markup.
    assert.match(json, /no <script>|Scripts are stripped|scripts are stripped/i);
});

// ── create_document ──────────────────────────────────────────────────

test('create_document returns an id, a url and the next step', async () => {
    resetStore();
    const out = await executeDocumentTool('create_document', { name: 'Factuur 2026-014', docType: 'invoice' }, CTX);
    assert.ok(out.documentId, 'has an id');
    assert.strictEqual(out.name, 'Factuur 2026-014');
    assert.strictEqual(out.docType, 'invoice');
    assert.strictEqual(out.url, documentUrl(out.documentId));
    assert.match(out.message, /document_write/, 'the message names the next call');
});

test('create_document falls back to a default name rather than failing', async () => {
    resetStore();
    const out = await executeDocumentTool('create_document', { name: '   ' }, CTX);
    assert.strictEqual(out.name, 'Untitled document');
});

test('create_document records only a DECISION to opt out, never one to opt in', async () => {
    // An ABSENT key means "nobody decided", which reads as ON — so a document
    // made before the org had a letterhead picks one up the moment it exists.
    // Writing `houseStyle: true` would freeze that document's answer forever.
    resetStore();
    await executeDocumentTool('create_document', { name: 'A' }, CTX);
    assert.deepStrictEqual(store.calls[0].settings, {}, 'the default is silence');

    resetStore();
    await executeDocumentTool('create_document', { name: 'B', useHouseStyle: true }, CTX);
    assert.deepStrictEqual(store.calls[0].settings, {}, 'an explicit yes is still silence');

    resetStore();
    await executeDocumentTool('create_document', { name: 'C', useHouseStyle: false }, CTX);
    assert.deepStrictEqual(store.calls[0].settings, { houseStyle: false }, 'only a NO is recorded');
});

test('create_document hands the model the letterhead facts when the org has one', async () => {
    resetStore();
    store.house = { enabled: true, companyName: 'Van Dijk Groep', accent: '#b0342c', logoDataUrl: 'data:image/png;base64,AAA' };
    const out = await executeDocumentTool('create_document', { name: 'Factuur' }, { ...CTX, orgId: 'org1' });
    assert.strictEqual(out.houseStyle.companyName, 'Van Dijk Groep');
    assert.match(out.message, /var\(--doc-accent\)/, 'and tells it to use the variables');
    assert.match(out.message, /doc-logo/, 'and where the logo goes');
});

test('an opted-out document is told nothing about the letterhead', async () => {
    resetStore();
    store.house = { enabled: true, companyName: 'Van Dijk Groep' };
    const out = await executeDocumentTool('create_document', { name: 'X', useHouseStyle: false }, { ...CTX, orgId: 'org1' });
    assert.strictEqual(out.houseStyle, null);
    assert.ok(!/var\(--doc-accent\)/.test(out.message));
});

test('a document made from a file of the chat keeps it in its settings and its own branding', async () => {
    resetStore();
    store.house = { enabled: true, companyName: 'Van Dijk Groep' };
    const chatFiles = [{ name: 'Offerte.pdf', kind: 'pdf', state: 'readable', storageKey: 'users/u1/uploads/Offerte.pdf', packageHash: 'h1' }];
    const out = await executeDocumentTool('create_document', { name: 'Offerte', docType: 'quote', basedOn: { name: 'Offerte.pdf' } }, { ...CTX, orgId: 'org1', chatFiles });
    assert.deepStrictEqual(store.calls[0].settings, { houseStyle: false, basedOn: { name: 'Offerte.pdf', version: 1, storageKey: 'users/u1/uploads/Offerte.pdf', sha256: 'h1' } });
    assert.strictEqual(out.houseStyle, null);
    assert.match(out.message, /Made from "Offerte.pdf".*document_download/);
    assert.match((await executeDocumentTool('create_document', { name: 'X', basedOn: { name: 'Nope.pdf' } }, { ...CTX, chatFiles })).error, /^basedOn: There is no file/);
});

test('document_write with settings keeps basedOn (never the model\'s) and its house style off', async () => {
    resetStore();
    const chatFiles = [{ name: 'Offerte.pdf', kind: 'pdf', state: 'readable', storageKey: 'users/u1/uploads/Offerte.pdf', packageHash: 'h1' }];
    const { documentId } = await executeDocumentTool('create_document', { name: 'Offerte', docType: 'quote', basedOn: { name: 'Offerte.pdf' } }, { ...CTX, chatFiles });
    const basedOn = { name: 'Offerte.pdf', version: 1, storageKey: 'users/u1/uploads/Offerte.pdf', sha256: 'h1' };
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>a</p>', settings: { accent: '#123456' } }, CTX);
    assert.deepStrictEqual(store.docs.get(documentId).settings, { accent: '#123456', houseStyle: false, basedOn });
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>b</p>', settings: { basedOn: { name: 'x', storageKey: 'users/other/x.pdf' }, houseStyle: true } }, CTX);
    assert.deepStrictEqual(store.docs.get(documentId).settings, { houseStyle: true, basedOn });
});

// ── document_read ────────────────────────────────────────────────────

test('document_read returns both slots', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>a</p>', css: '.a{}' }, CTX);
    const out = await executeDocumentTool('document_read', { documentId }, CTX);
    assert.strictEqual(out.bodyHtml, '<p>a</p>');
    assert.strictEqual(out.css, '.a{}');
});

test('a document belonging to someone else is not found, not refused', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    const out = await executeDocumentTool('document_read', { documentId }, { userId: 'someone-else', documentScope: OPEN_SCOPE });
    assert.strictEqual(out.error, 'Document not found.');
});

// ── document_write ───────────────────────────────────────────────────

test('document_write writes only the slots it was given', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>body</p>', css: '.a{color:red}' }, CTX);

    // A second write that touches only the body must not blank the stylesheet.
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>new body</p>' }, CTX);
    const after = await executeDocumentTool('document_read', { documentId }, CTX);
    assert.strictEqual(after.bodyHtml, '<p>new body</p>');
    assert.strictEqual(after.css, '.a{color:red}', 'the untouched slot survives');
});

test('an AI write is its own version: marked as the AI\'s, for the person who asked, with its summary', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>v1</p>' }, CTX);
    store.calls = [];
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>v2</p>', summary: 'Added VAT row' }, CTX);
    const update = store.calls.find(c => c.op === 'update');
    assert.strictEqual(update.updates.source, 'ai');
    assert.strictEqual(update.updates.summary, 'Added VAT row', 'the summary reaches the history (it used to be dropped)');
    assert.deepStrictEqual(update.updates.contributors, [{ userId: 'u1', kind: 'ai' }]);
    assert.ok(!store.calls.some(c => c.op === 'snapshot'), 'no separate snapshot call: the write IS the version');
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>v3</p>' }, CTX);
    assert.strictEqual(store.calls.filter(c => c.op === 'update').at(-1).updates.summary, 'AI edit', 'a default that says who');
});

test('a stale write is told to read again, not thrown', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    store.conflict = true;
    try {
        const out = await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>v2</p>', expectedVersionId: 'old' }, CTX);
        assert.match(out.error, /changed/);
    } finally { store.conflict = false; }
});

test('document_write with no slots is an error, not a silent no-op', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    const out = await executeDocumentTool('document_write', { documentId }, CTX);
    assert.match(out.error, /Nothing to write/);
});

test('document_write on a missing document reports it rather than creating one', async () => {
    resetStore();
    const out = await executeDocumentTool('document_write', { documentId: 'nope', bodyHtml: '<p>x</p>' }, CTX);
    assert.strictEqual(out.error, 'Document not found.');
    assert.strictEqual(store.docs.size, 0, 'nothing was created as a side effect');
});

// ── document_edit ────────────────────────────────────────────────────

async function seed(ctx = CTX) {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'Factuur' }, ctx);
    await executeDocumentTool('document_write', {
        documentId,
        bodyHtml: '<h1>Factuur</h1>\n<p>Bedrag: 1.140,00</p>',
        css: 'h1 { color: #123a5e; }\np { margin: 0; }',
    }, ctx);
    return documentId;
}

test('document_edit changes one snippet of the body and nothing else', async () => {
    const documentId = await seed();
    const out = await executeDocumentTool('document_edit', {
        documentId, slot: 'body', find_text: '1.140,00', replace_text: '1.320,00',
    }, CTX);
    assert.ok(!out.error, out.error);

    const after = await executeDocumentTool('document_read', { documentId }, CTX);
    assert.strictEqual(after.bodyHtml, '<h1>Factuur</h1>\n<p>Bedrag: 1.320,00</p>');
    assert.strictEqual(after.css, 'h1 { color: #123a5e; }\np { margin: 0; }', 'the stylesheet is untouched');
});

test('editing the css leaves the TEXT alone — "only the styling" really means only', async () => {
    const documentId = await seed();
    await executeDocumentTool('document_edit', {
        documentId, slot: 'css', find_text: '#123a5e', replace_text: '#b0342c',
    }, CTX);

    const after = await executeDocumentTool('document_read', { documentId }, CTX);
    assert.match(after.css, /#b0342c/);
    assert.strictEqual(after.bodyHtml, '<h1>Factuur</h1>\n<p>Bedrag: 1.140,00</p>', 'not one character of text moved');
});

test('an edit whose snippet no longer matches REFUSES rather than clobbering a hand-edit', async () => {
    // The property the whole tool exists for. The user corrected the amount by
    // hand; the model still believes the old one. A full-slot write would
    // silently revert them — this must not.
    const documentId = await seed();
    store.docs.get(documentId).bodyHtml = '<h1>Factuur</h1>\n<p>Bedrag: 1.250,00</p>';

    const out = await executeDocumentTool('document_edit', {
        documentId, slot: 'body', find_text: '1.140,00', replace_text: '1.320,00',
    }, CTX);
    assert.ok(out.error, 'refused');

    const after = await executeDocumentTool('document_read', { documentId }, CTX);
    assert.match(after.bodyHtml, /1\.250,00/, "the user's correction survived");
});

test('an edit that would leave an element open (</h1> became </p>) is refused and changes nothing', async () => {
    const documentId = await seed();
    const out = await executeDocumentTool('document_edit', {
        documentId, slot: 'body', find_text: 'Factuur</h1>', replace_text: 'Factuur 2026</p>',
    }, CTX);
    assert.match(String(out.error), /nests/);
    const after = await executeDocumentTool('document_read', { documentId }, CTX);
    assert.strictEqual(after.bodyHtml, '<h1>Factuur</h1>\n<p>Bedrag: 1.140,00</p>');
});

test('document_edit is an AI version with the summary it was given', async () => {
    const documentId = await seed();
    store.calls = [];
    await executeDocumentTool('document_edit', {
        documentId, slot: 'body', find_text: '1.140,00', replace_text: '1.320,00', summary: 'Corrected the total',
    }, CTX);
    const update = store.calls.find(c => c.op === 'update');
    assert.strictEqual(update.updates.source, 'ai');
    assert.strictEqual(update.updates.summary, 'Corrected the total');
});

test('a bad slot name is refused with the two that exist', async () => {
    const documentId = await seed();
    const out = await executeDocumentTool('document_edit', {
        documentId, slot: 'js', find_text: 'a', replace_text: 'b',
    }, CTX);
    assert.match(out.error, /slot must be "body".*"css"/);
});

test('document_edit on somebody else\'s document is not found', async () => {
    const documentId = await seed();
    const out = await executeDocumentTool('document_edit', {
        documentId, slot: 'body', find_text: '1.140,00', replace_text: 'x',
    }, { userId: 'someone-else', documentScope: OPEN_SCOPE });
    assert.strictEqual(out.error, 'Document not found.');
});

test('a snippet matching twice is refused with the line numbers', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>x</p>\n<p>x</p>' }, CTX);
    const out = await executeDocumentTool('document_edit', {
        documentId, slot: 'body', find_text: '<p>x</p>', replace_text: '<p>y</p>',
    }, CTX);
    assert.match(out.error, /matches 2 places/);
    assert.match(out.error, /replace_all/);
});

test('an unknown tool name is reported rather than swallowed', async () => {
    const out = await executeDocumentTool('document_delete_everything', {}, CTX);
    assert.match(out.error, /Unknown document tool/);
});

test('a missing user context is refused', async () => {
    const out = await executeDocumentTool('create_document', { name: 'X' }, {});
    assert.match(out.error, /No user context/);
});

// ── Presentations ────────────────────────────────────────────────────

test('a presentation: create explains the outline (no css), read returns it as `outline`, write ignores css, edit refuses the css slot', async () => {
    resetStore();
    store.house = { enabled: true, companyName: 'Van Dijk', accent: '#123456' };
    const created = await executeDocumentTool('create_document', { name: 'Kick-off', docType: 'presentation' }, CTX);
    assert.strictEqual(created.docType, 'presentation');
    assert.match(created.message, /outline/);
    assert.match(created.message, /No HTML, no css/);
    assert.match(created.message, /house style .*applied automatically/);
    assert.doesNotMatch(created.message, /var\(--doc-accent\)/, 'the CSS-variable advice is for pages');
    assert.match(created.message, new RegExp(`\\[Kick-off\\]\\(${documentUrl(created.documentId).replace(/\//g, '\\/')}\\)`));

    const written = await executeDocumentTool('document_write', { documentId: created.documentId, bodyHtml: '# Kick-off\n\n## Goals\n- a', css: 'h1 { color: red }', expectedVersionId: created.versionId }, CTX);
    assert.deepStrictEqual(written.wrote, ['bodyHtml'], 'css is not a slot a presentation has');
    const read = await executeDocumentTool('document_read', { documentId: created.documentId }, CTX);
    assert.strictEqual(read.outline, '# Kick-off\n\n## Goals\n- a');
    assert.strictEqual(read.css, undefined);
    assert.match(read.message, /slide outline/);

    const viaOutline = await executeDocumentTool('document_write', { documentId: created.documentId, outline: '# Kick-off\n\n## Goals\n- b', expectedVersionId: read.versionId }, CTX);
    assert.deepStrictEqual(viaOutline.wrote, ['bodyHtml']);
    const nothing = await executeDocumentTool('document_write', { documentId: created.documentId, css: 'x', expectedVersionId: read.versionId }, CTX);
    assert.match(nothing.hint, /no css/);

    const refused = await executeDocumentTool('document_edit', { documentId: created.documentId, slot: 'css', find_text: 'a', replace_text: 'b', expectedVersionId: read.versionId }, CTX);
    assert.match(refused.error, /no stylesheet/);
    const edited = await executeDocumentTool('document_edit', { documentId: created.documentId, slot: 'body', find_text: '- b', replace_text: '- b\n- c', expectedVersionId: read.versionId }, CTX);
    assert.strictEqual(edited.error, undefined);
    assert.strictEqual(store.docs.get(created.documentId).bodyHtml, '# Kick-off\n\n## Goals\n- b\n- c');
});

// ── A stylesheet edit ────────────────────────────────────────────────

function cssDocument(css) {
    resetStore();
    store.docs.set('inv', { id: 'inv', userId: 'u1', name: 'Offerte', docType: 'quote', bodyHtml: '<p>x</p>', css, settings: {}, versionId: 'v1', projectId: null });
    const scope = createDocumentScope();
    scope.markCreated('inv');
    return { documentScope: scope };
}

test('a stylesheet edit needs no version token: the snippet is the guard', async () => {
    const ctx = cssDocument('.top {\n  display: flex;\n  margin-bottom: 14px;\n}');
    const out = await executeDocumentTool('document_edit', { documentId: 'inv', slot: 'css', find_text: '.top{display:flex;margin-bottom:14px;}', replace_text: '.top { margin-bottom: 8px; }' }, { ...CTX, ...ctx });
    assert.ok(!out.error, out.error);
    assert.strictEqual(store.docs.get('inv').css, '.top { margin-bottom: 8px; }', 'whitespace beside punctuation is no difference');
});

test('a stylesheet edit that does not match says what was searched and shows the nearest rule', async () => {
    const ctx = cssDocument('h1 { font-size: 22pt; }\n.top {\n  display: flex;\n  margin-bottom: 14px;\n}');
    const out = await executeDocumentTool('document_edit', { documentId: 'inv', slot: 'css', find_text: '.top { margin-bottom: 20px; }', replace_text: 'x', expectedVersionId: 'v1' }, { ...CTX, ...ctx });
    assert.match(out.error, /Could not find the find_text snippet in The stylesheet/);
    assert.match(out.error, /- \.top \{ margin-bottom: 20px; \}/);
    assert.match(out.error, /\+ \.top \{⏎  display: flex;⏎  margin-bottom: 14px;⏎\}/);
    assert.ok(!store.calls.some((c) => c.op === 'update'));
});

test('a second edit in the same round, with a version that has moved on, lands on the newer text', async () => {
    const ctx = cssDocument('.a { color: red; }\n.b { color: blue; }');
    store.conflictOnce = true;
    const out = await executeDocumentTool('document_edit', { documentId: 'inv', slot: 'css', find_text: '.b { color: blue; }', replace_text: '.b { color: green; }', expectedVersionId: 'v1' }, { ...CTX, ...ctx });
    assert.ok(!out.error, out.error);
    assert.strictEqual(store.calls.filter((c) => c.op === 'update').length, 2, 'refused once, stored on the retry');
    assert.strictEqual(store.docs.get('inv').css, '.a { color: red; }\n.b { color: green; }');
});

test('a conflict that stays is reported, not retried for ever', async () => {
    const ctx = cssDocument('.a { color: red; }');
    store.conflict = true;
    try {
        const out = await executeDocumentTool('document_edit', { documentId: 'inv', slot: 'css', find_text: 'red', replace_text: 'blue', expectedVersionId: 'v1' }, { ...CTX, ...ctx });
        assert.match(out.error, /changed/);
        assert.strictEqual(store.calls.filter((c) => c.op === 'update').length, 2);
    } finally { store.conflict = false; }
});

// ── Pages ────────────────────────────────────────────────────────────

test('the chat offers a page for writing beside the designed kinds, never a spreadsheet', () => {
    const create = DOCUMENT_TOOLS.find((t) => t.function.name === 'create_document');
    assert.strictEqual(create.function.parameters.properties.docType.enum[0], 'page');
    assert.ok(create.function.parameters.properties.docType.enum.includes('letter'));
    assert.ok(!create.function.parameters.properties.docType.enum.includes('spreadsheet'));
});

test('a created page is written as plain HTML, without a letterhead to copy into it', async () => {
    resetStore();
    store.house = { enabled: true, company: { name: 'Van Dijk' } };
    const out = await executeDocumentTool('create_document', { name: 'Kick-off notes', docType: 'page' }, { ...CTX, orgId: 'org1' });
    assert.strictEqual(out.docType, 'page');
    assert.strictEqual(out.houseStyle, null);
    assert.match(out.message, /document_write\(\{ documentId: "doc_1", bodyHtml \}\)/);
    assert.match(out.message, /no css/);
});

/**
 * A page that is being edited live, with a live layer that behaves like
 * core/collab: `read` answers the state and the update it is at. `typed()` is
 * a colleague typing.
 */
function withLivePage(t, { projectRole } = {}) {
    resetStore();
    store.docs.set('pg1', { id: 'pg1', userId: 'u1', name: 'Minutes', docType: 'page', bodyHtml: '<p>a</p>', css: '', settings: {}, versionId: 'v1', projectId: 'p1' });
    if (projectRole) store.roles.member = projectRole;
    const live = { html: '<p>live a</p>', seq: 3, edits: [] };
    live.typed = (html) => { live.html = html; live.seq += 1; };
    const documentFeed = require('../core/documents/documentFeed');
    const saved = documentFeed.liveCollabFor;
    t.after(() => { documentFeed.liveCollabFor = saved; });
    const facade = {
        read: async () => ({ html: live.html, seq: live.seq }),
        readHtml: async () => live.html,
        applyServerEdit: async (kind, id, actor, change) => { live.edits.push([kind, id, actor, change]); return { applied: true, seq: live.seq }; },
    };
    documentFeed.liveCollabFor = async (doc) => (doc.docType === 'page' ? facade : null);
    return { live, facade };
}

// The engine is a seam (core/documents/suggestions/engine.js): a fake that
// treats the "AST" as the HTML string itself, one hunk per changed body.
const fakeEngine = {
    htmlToAst: (html) => html,
    astToHtml: (ast) => ast,
    hunksFrom: (current, proposed) => ({
        hunks: current === proposed ? [] : [{ anchor: { quote: current, prefix: '', suffix: '', blockIndex: 0 }, before: [current], after: [proposed], summary: `Rewrote "${current}"` }],
        replaceAll: false,
    }),
};

/** An in-memory stand-in for stores/documentSuggestionStore. */
function fakeSuggestionStore() {
    const rows = [];
    return {
        rows,
        async createBatch(args) {
            const batchId = `b${rows.length + 1}`;
            const made = args.hunks.map((h, i) => ({ id: `s${rows.length + i + 1}`, batchId, status: 'open', ...h }));
            rows.push(...made.map((m) => ({ ...m, args })));
            return { batchId, suggestions: made };
        },
        async list(_type, id, { status } = {}) { return rows.filter((r) => r.args.targetId === id && (!status || r.status === status)); },
        async countOpen(_type, id) { return rows.filter((r) => r.args.targetId === id && r.status === 'open').length; },
    };
}

function suggestCtx(extra = {}) {
    const suggestionStore = fakeSuggestionStore();
    const announced = [];
    return { userId: 'u1', documentScope: OPEN_SCOPE, suggestionStore, engine: fakeEngine, announceSuggestions: async (e) => { announced.push(e); }, announced, ...extra };
}

test('a page edited live is never written: the model\'s body becomes suggestions; css is refused', async (t) => {
    const { live } = withLivePage(t);
    const ctx = suggestCtx();
    const read = await executeDocumentTool('document_read', { documentId: 'pg1' }, ctx);
    assert.strictEqual(read.bodyHtml, '<p>live a</p>', 'the model reads what people see now');
    assert.strictEqual(read.versionId, 'v1@live:3', 'and the versionId names the live state it read');
    assert.deepStrictEqual(read.openSuggestions, []);
    const cssOnly = await executeDocumentTool('document_write', { documentId: 'pg1', css: 'p{}', expectedVersionId: read.versionId }, ctx);
    assert.match(cssOnly.error, /no stylesheet/);

    const out = await executeDocumentTool('document_write', { documentId: 'pg1', bodyHtml: '<p>b</p>', expectedVersionId: read.versionId, summary: 'Tighten' }, ctx);
    assert.ok(!out.error, out.error);
    assert.strictEqual(out.suggested, 1);
    assert.strictEqual(out.applied, false, 'the result says in so many words that nothing is in the page yet');
    assert.strictEqual(out.batchId, 'b1');
    assert.strictEqual(out.documentId, 'pg1');
    assert.match(out.message, /Proposed 1 change to "Minutes".*Do not claim they are applied/);
    const [row] = ctx.suggestionStore.rows;
    assert.deepStrictEqual([row.before, row.after], [['<p>live a</p>'], ['<p>b</p>']], 'hunks are computed against the LIVE state');
    assert.deepStrictEqual([row.args.targetId, row.args.projectId, row.args.authorKind, row.args.authorUserId, row.args.baseToken], ['pg1', 'p1', 'ai', 'u1', 'v1@live:3']);
    assert.deepStrictEqual(ctx.announced, [{ documentId: 'pg1', projectId: 'p1', batchId: 'b1', open: 1 }]);
    assert.deepStrictEqual(live.edits, [], 'the live layer is not touched');
    assert.ok(!store.calls.some(c => c.op === 'update'), 'nor the stored body');
});

test('document_edit on a page proposes the find/replace result; a snippet that does not match still refuses', async (t) => {
    withLivePage(t);
    const ctx = suggestCtx();
    const out = await executeDocumentTool('document_edit', { documentId: 'pg1', slot: 'body', find_text: 'live a', replace_text: 'live b', expectedVersionId: 'v1' }, ctx);
    assert.ok(!out.error, out.error);
    assert.strictEqual(out.suggested, 1);
    assert.deepStrictEqual([ctx.suggestionStore.rows[0].before, ctx.suggestionStore.rows[0].after], [['<p>live a</p>'], ['<p>live b</p>']]);
    const missing = await executeDocumentTool('document_edit', { documentId: 'pg1', slot: 'body', find_text: 'not there', replace_text: 'x', expectedVersionId: 'v1' }, ctx);
    assert.ok(missing.error);
    assert.strictEqual(ctx.suggestionStore.rows.length, 1);
    const same = await executeDocumentTool('document_edit', { documentId: 'pg1', slot: 'body', find_text: 'live a', replace_text: 'live a', expectedVersionId: 'v1' }, ctx);
    assert.strictEqual(same.suggested, 0, 'a change that changes nothing proposes nothing');
    assert.strictEqual(ctx.suggestionStore.rows.length, 1);
});

test('a stored page in a project is suggested too, from its stored body', async (t) => {
    withLivePage(t);
    require('../core/documents/documentFeed').liveCollabFor = async () => null;
    const ctx = suggestCtx();
    const out = await executeDocumentTool('document_write', { documentId: 'pg1', bodyHtml: '<p>new</p>', expectedVersionId: 'v1' }, ctx);
    assert.strictEqual(out.suggested, 1);
    assert.deepStrictEqual(ctx.suggestionStore.rows[0].before, ['<p>a</p>']);
    assert.ok(!store.calls.some(c => c.op === 'update'));
});

test('an open page of your own that the chat did not make is suggested, one it made (private, unfiled, not live) is written directly', async (t) => {
    resetStore();
    const documentFeed = require('../core/documents/documentFeed');
    const saved = documentFeed.liveCollabFor;
    t.after(() => { documentFeed.liveCollabFor = saved; });
    documentFeed.liveCollabFor = async () => null;
    store.docs.set('own', { id: 'own', userId: 'u1', name: 'Own', docType: 'page', bodyHtml: '<p>a</p>', css: '', settings: {}, versionId: 'v1', projectId: null, sharing: { audience: 'private' } });

    const opened = suggestCtx({ documentScope: createDocumentScope({ sidePanelDocument: { id: 'own' } }) });
    const proposed = await executeDocumentTool('document_write', { documentId: 'own', bodyHtml: '<p>b</p>', expectedVersionId: 'v1' }, opened);
    assert.strictEqual(proposed.suggested, 1, 'merely opened: proposed');
    assert.ok(!store.calls.some(c => c.op === 'update'));

    const scope = createDocumentScope({ sidePanelDocument: { id: 'own' } });
    scope.markCreated('own');
    const made = suggestCtx({ documentScope: scope });
    const direct = await executeDocumentTool('document_write', { documentId: 'own', bodyHtml: '<p>b</p>', expectedVersionId: 'v1' }, made);
    assert.ok(!direct.error, direct.error);
    assert.strictEqual(direct.suggested, undefined);
    assert.strictEqual(store.docs.get('own').bodyHtml, '<p>b</p>', 'written directly');
    assert.strictEqual(made.suggestionStore.rows.length, 0);

    // Made in this chat but shared since: back to suggestions.
    store.docs.get('own').sharing = { audience: 'organisation' };
    const shared = await executeDocumentTool('document_edit', { documentId: 'own', slot: 'body', find_text: 'b', replace_text: 'c', expectedVersionId: 'v1' }, made);
    assert.strictEqual(shared.suggested, 1);
    assert.strictEqual(store.docs.get('own').bodyHtml, '<p>b</p>');
});

test('a title colour on a page the chat made: css is refused with the one call that works, and that call is applied directly', async (t) => {
    resetStore();
    const documentFeed = require('../core/documents/documentFeed');
    const saved = documentFeed.liveCollabFor;
    t.after(() => { documentFeed.liveCollabFor = saved; });
    documentFeed.liveCollabFor = async () => null;
    const body = '<h1>Projectplan</h1><p>Doel</p>';
    store.docs.set('plan', { id: 'plan', userId: 'u1', name: 'Projectplan', docType: 'page', bodyHtml: body, css: '', settings: {}, versionId: 'v1', projectId: null, sharing: { audience: 'private' } });
    const scope = createDocumentScope();
    scope.markCreated('plan');
    const ctx = suggestCtx({ documentScope: scope });

    const viaWrite = await executeDocumentTool('document_write', { documentId: 'plan', css: 'h1 { color: #17365D; }', expectedVersionId: 'v1' }, ctx);
    const viaEdit = await executeDocumentTool('document_edit', { documentId: 'plan', slot: 'css', find_text: 'h1', replace_text: 'h1 { color: navy }', expectedVersionId: 'v1' }, ctx);
    for (const refused of [viaWrite, viaEdit]) {
        assert.match(refused.error, /A page has no stylesheet/);
        assert.match(refused.error, /document_edit\(\{ documentId: "plan", slot: "body", find_text: "<h1>Title<\/h1>", replace_text: "<h1><span style=\\"color: #1F3864\\">Title<\/span><\/h1>" \}\)/);
    }
    assert.ok(!store.calls.some((c) => c.op === 'update'), 'nothing written by the refused calls');

    const coloured = await executeDocumentTool('document_edit', {
        documentId: 'plan', slot: 'body', find_text: '<h1>Projectplan</h1>', replace_text: '<h1><span style="color: #17365D">Projectplan</span></h1>', expectedVersionId: 'v1',
    }, ctx);
    assert.ok(!coloured.error, coloured.error);
    assert.strictEqual(coloured.suggested, undefined, 'applied, not proposed');
    assert.strictEqual(store.docs.get('plan').bodyHtml, '<h1><span style="color: #17365D">Projectplan</span></h1><p>Doel</p>');
    assert.strictEqual(ctx.suggestionStore.rows.length, 0);
});

test('a page the chat made but that the person has open is proposed, and the model is told to say an Accept waits', async (t) => {
    withLivePage(t);
    store.docs.get('pg1').projectId = null;
    const scope = createDocumentScope();
    scope.markCreated('pg1');
    const ctx = suggestCtx({ documentScope: scope });
    const read = await executeDocumentTool('document_read', { documentId: 'pg1' }, ctx);
    const out = await executeDocumentTool('document_edit', { documentId: 'pg1', slot: 'body', find_text: 'live a', replace_text: 'live b', expectedVersionId: read.versionId }, ctx);
    assert.strictEqual(out.suggested, 1);
    assert.match(out.message, /tell the user in your reply that the change waits for them to accept it/);
});

test('document_read lists the open suggestions of a page, so the model does not propose them twice', async (t) => {
    withLivePage(t);
    require('../core/documents/documentFeed').liveCollabFor = async () => null;
    const ctx = suggestCtx();
    await executeDocumentTool('document_write', { documentId: 'pg1', bodyHtml: '<p>new</p>', expectedVersionId: 'v1' }, ctx);
    ctx.suggestionStore.rows.push({ id: 'done', status: 'accepted', summary: 'old', args: { targetId: 'pg1' } });
    const read = await executeDocumentTool('document_read', { documentId: 'pg1' }, ctx);
    assert.deepStrictEqual(read.openSuggestions, [{ id: 's1', summary: 'Rewrote "<p>a</p>"' }]);
    assert.match(read.message, /1 suggestion\(s\) are already proposed/);
    const broken = suggestCtx();
    broken.suggestionStore.list = async () => { throw new Error('db down'); };
    const still = await executeDocumentTool('document_read', { documentId: 'pg1' }, broken);
    assert.strictEqual(still.openSuggestions, undefined, 'a failing list never fails the read');
    assert.strictEqual(still.bodyHtml, '<p>a</p>');
});

test('a project viewer cannot change a live page through the chat, nor a stored one', async (t) => {
    const { live } = withLivePage(t, { projectRole: 'viewer' });
    const member = suggestCtx({ userId: 'member' });
    const read = await executeDocumentTool('document_read', { documentId: 'pg1' }, member);
    assert.strictEqual(read.readOnly, true, 'the model is told it may only read');
    const write = await executeDocumentTool('document_write', { documentId: 'pg1', bodyHtml: '<p>vic</p>', expectedVersionId: read.versionId }, member);
    assert.strictEqual(write.error, 'Document is read-only.');
    const edit = await executeDocumentTool('document_edit', { documentId: 'pg1', slot: 'body', find_text: 'live a', replace_text: 'vic', expectedVersionId: read.versionId }, member);
    assert.strictEqual(edit.error, 'Document is read-only.');
    assert.deepStrictEqual(live.edits, [], 'nothing reached the live layer');
    assert.strictEqual(member.suggestionStore.rows.length, 0, 'and no suggestion was made');
    assert.ok(!store.calls.some(c => c.op === 'update'), 'nor the stored body');

    // The same page when nobody has it open live: refused before the store.
    const documentFeed = require('../core/documents/documentFeed');
    documentFeed.liveCollabFor = async () => null;
    const stored = await executeDocumentTool('document_write', { documentId: 'pg1', bodyHtml: '<p>vic</p>', expectedVersionId: 'v1' }, member);
    assert.strictEqual(stored.error, 'Document is read-only.');
    assert.strictEqual(store.docs.get('pg1').bodyHtml, '<p>a</p>');
});

test('a project editor proposes suggestions on a page through the chat, in their own name', async (t) => {
    withLivePage(t, { projectRole: 'editor' });
    const ctx = suggestCtx({ userId: 'member', conversationId: 'c9' });
    const read = await executeDocumentTool('document_read', { documentId: 'pg1' }, ctx);
    assert.strictEqual(read.readOnly, undefined);
    const out = await executeDocumentTool('document_write', { documentId: 'pg1', bodyHtml: '<p>ed</p>', expectedVersionId: read.versionId }, ctx);
    assert.ok(!out.error, out.error);
    assert.deepStrictEqual([ctx.suggestionStore.rows[0].args.authorUserId, ctx.suggestionStore.rows[0].args.conversationId], ['member', 'c9']);
});

// ── Document scope: the AI touches only what the person pointed at ───

const SCOPE_ERROR = /has not been shared with this chat/;

test('document_read/write/edit fail closed when the caller passes no scope', async () => {
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    for (const [tool, args] of [
        ['document_read', { documentId }],
        ['document_write', { documentId, bodyHtml: '<p>x</p>' }],
        ['document_edit', { documentId, slot: 'body', find_text: 'a', replace_text: 'b' }],
    ]) {
        const out = await executeDocumentTool(tool, args, { userId: 'u1' });
        assert.match(out.error, SCOPE_ERROR, tool);
    }
});

test('an id outside the scope is refused with the same answer as one that does not exist', async () => {
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    const scope = createDocumentScope({});
    const real = await executeDocumentTool('document_read', { documentId }, { userId: 'u1', documentScope: scope });
    const missing = await executeDocumentTool('document_read', { documentId: 'does-not-exist' }, { userId: 'u1', documentScope: scope });
    assert.match(real.error, SCOPE_ERROR);
    assert.deepStrictEqual(real, missing, 'no hint whether the document exists');
});

test('a document in the scope (the open one) can be read, written and edited', async () => {
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    const ctx = { userId: 'u1', documentScope: createDocumentScope({ sidePanelDocument: { id: documentId } }) };
    const read = await executeDocumentTool('document_read', { documentId }, ctx);
    assert.strictEqual(read.error, undefined);
    const wrote = await executeDocumentTool('document_write', { documentId, bodyHtml: '<p>a</p>', expectedVersionId: read.versionId }, ctx);
    assert.strictEqual(wrote.error, undefined);
});

test('a workbook made in this conversation is in its scope for the next turn, only for its owner', async () => {
    resetStore();
    const id = 'cccccccc-3333-4333-8333-333333333333';
    store.docs.set(id, { id, userId: 'u1', name: 'Uren', docType: 'letter', bodyHtml: '<p>a</p>', css: '', settings: {}, versionId: 'v1' });
    const history = [{ role: 'assistant', content: 'klaar', toolHistory: [{ name: 'create_spreadsheet', args: { title: 'Uren' }, document: { id, name: 'Uren', kind: 'spreadsheet' } }] }];
    const owner = await executeDocumentTool('document_read', { documentId: id }, { userId: 'u1', documentScope: createDocumentScope({ history }) });
    assert.strictEqual(owner.error, undefined);
    const otherConversation = await executeDocumentTool('document_read', { documentId: id }, { userId: 'u1', documentScope: createDocumentScope({ history: [] }) });
    assert.match(otherConversation.error, SCOPE_ERROR);
    // Somebody else's conversation history naming it (it is never loaded for them; even so): their access is checked.
    const otherUser = await executeDocumentTool('document_read', { documentId: id }, { userId: 'u2', documentScope: createDocumentScope({ history }) });
    assert.strictEqual(otherUser.error, 'Document not found.');
});

test('create_document adds its new id to the scope for the rest of the turn', async () => {
    const scope = createDocumentScope({});
    const ctx = { userId: 'u1', documentScope: scope };
    const created = await executeDocumentTool('create_document', { name: 'Fresh' }, ctx);
    assert.ok(scope.has(created.documentId));
    const read = await executeDocumentTool('document_read', { documentId: created.documentId }, ctx);
    assert.strictEqual(read.error, undefined);
});

test('create_document marks its document as made in this chat (the only way to a direct write)', async () => {
    const scope = createDocumentScope({});
    const created = await executeDocumentTool('create_document', { name: 'Fresh' }, { userId: 'u1', documentScope: scope });
    assert.ok(scope.createdInChat(created.documentId));
});

test('a missing version id names every result that carries one, not only document_read', async () => {
    resetStore();
    const created = await executeDocumentTool('create_document', { name: 'Twice' }, CTX);
    Object.assign(store.docs.get(created.documentId), { versionId: 'v2', bodyHtml: '<p>a</p>' });
    const again = await executeDocumentTool('document_write', { documentId: created.documentId, css: 'p{}' }, CTX);
    assert.match(again.error, /create_document, document_write or document_edit/);
    const edit = await executeDocumentTool('document_edit', { documentId: created.documentId, slot: 'body', find_text: 'a', replace_text: 'b' }, CTX);
    assert.match(edit.error, /create_document, document_write or document_edit/);
    const { DOCUMENT_TOOLS } = require('./documentBuilderToolDefs');
    const def = (name) => DOCUMENT_TOOLS.find((t) => t.function.name === name).function;
    assert.match(def('document_write').parameters.properties.expectedVersionId.description, /document_write or document_edit/);
    assert.doesNotMatch(def('document_edit').description, /document_read` FIRST/);
});

test('a write with nothing to write says what happened in `error` and keeps the advice in `hint`', async () => {
    resetStore();
    const { documentId } = await executeDocumentTool('create_document', { name: 'X' }, CTX);
    const out = await executeDocumentTool('document_write', { documentId }, CTX);
    assert.doesNotMatch(out.error, /bodyHtml/);
    assert.match(out.hint, /bodyHtml/);
});

// A spreadsheet the person attached is imported as a document too (routes/ai/directChat/spreadsheetImportIntake.js),
// and the model is told its id. On a later turn of the conversation that id must still be readable; any other
// document stays refused, with an answer that sends the model to the file tools rather than back to the person.
test('the analysis copy of a workbook attached earlier in the chat can be read on a later turn; an unrelated document cannot', async () => {
    resetStore();
    const copy = 'da5d2c16-1111-4222-8333-444444444444';
    const unrelated = 'eeeeeeee-5555-4666-8777-888888888888';
    for (const id of [copy, unrelated]) store.docs.set(id, { id, userId: 'u1', name: 'Bankafschriften', docType: 'letter', bodyHtml: '<p>a</p>', css: '', settings: {}, versionId: 'v1' });
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const history = [
        { role: 'user', content: 'Maak een dashboard op basis van beide bestanden', attachments: [
            { name: 'Bankafschriften.xlsx', type: XLSX, storageKey: 'users/u1/uploads/1_Bankafschriften.xlsx', format: 'xlsx', extractedText: '[Spreadsheet: Bankafschriften.xlsx]\n---\nDatum;Bedrag\n---', analysisCopy: { documentId: copy } },
            { name: '2. Alle financiële mutaties.xlsx', type: XLSX, storageKey: 'users/u1/uploads/2_mutaties.xlsx', format: 'xlsx', extractedText: '[Spreadsheet: 2. Alle financiële mutaties.xlsx]\n---\nx\n---' },
        ] },
        { role: 'assistant', content: 'Het dashboard is nog niet klaar.' },
    ];
    const { collectChatFiles } = require('../core/documents/chatFiles.mts');
    const ctx = { userId: 'u1', documentScope: createDocumentScope({ history, message: 'Ja dat is ook wat ik vroeg' }), chatFiles: collectChatFiles(history, 'u1') };
    const read = await executeDocumentTool('document_read', { documentId: copy, mode: 'outline' }, ctx);
    assert.strictEqual(read.error, undefined, read.error);
    assert.strictEqual(read.documentId, copy);

    const refused = await executeDocumentTool('document_read', { documentId: unrelated, mode: 'outline' }, ctx);
    assert.match(refused.error, SCOPE_ERROR, 'an unrelated document of the person is still refused');
    assert.match(refused.error, /"Bankafschriften\.xlsx", "2\. Alle financiële mutaties\.xlsx"/, 'names the files the chat does hold');
    assert.match(refused.error, /office_inspect[^.]*view "cells"/, 'and the tool that reads the cells of a workbook');
    assert.match(refused.error, /never ask the user to attach them again or to open them beside the chat/i);
    const missing = await executeDocumentTool('document_read', { documentId: 'does-not-exist' }, ctx);
    assert.deepStrictEqual(refused, missing, 'still no hint whether the document exists');
    for (const tool of ['sheet_query', 'document_write']) {
        assert.strictEqual((await executeDocumentTool(tool, { documentId: unrelated, value: 'x', bodyHtml: '<p>x</p>' }, ctx)).error, refused.error, tool);
    }
});

test('the files of this very turn count for that answer as well', async () => {
    const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
    const officeFiles = createOfficeTurnFiles(() => [{ name: 'Uren.xlsx', storageKey: 'users/u1/uploads/u.xlsx', format: 'xlsx', extractedText: '[Spreadsheet: Uren.xlsx]\n---\nx\n---' }]);
    const out = await executeDocumentTool('document_read', { documentId: 'eeeeeeee-5555-4666-8777-888888888888' }, { userId: 'u1', documentScope: createDocumentScope({}), chatFiles: [], officeFiles });
    assert.match(out.error, /"Uren\.xlsx"/);
});
