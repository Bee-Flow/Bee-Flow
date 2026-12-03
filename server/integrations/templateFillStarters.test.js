/**
 * The built-in templates in the chat's template tools: listed next to the
 * person's own, and filled in like them (templateFillStarters.mts).
 */

const test = require('node:test');
const assert = require('node:assert');

const { makeTemplateFillHandlers } = require('./templateFillTools.mts');
/** No Word templates: the person's own Word templates have tests of their own (templateFillWord.test.js). */
const NO_WORD = { allowed: async () => false, list: async () => [], get: async () => null, render: async () => { throw new Error('no render'); }, keep: async () => ({ error: 'no storage' }) };
const { starterTemplates } = require('./templateFillStarters.mts');

function fakeStore() {
    const docs = new Map();
    let n = 0;
    return {
        docs,
        async getDocument(id, userId) { const d = docs.get(id); return d && d.userId === userId ? structuredClone(d) : null; },
        async listDocuments() { return []; },
        async createDocument(input) {
            n += 1;
            const doc = { ...structuredClone(input), id: `doc-${n}`, versionId: `v-${n}` };
            docs.set(doc.id, doc);
            return structuredClone(doc);
        },
        async updateDocument(id, userId, updates) {
            const d = docs.get(id);
            if (!d || d.userId !== userId) return null;
            Object.assign(d, { settings: updates.settings, versionId: `${d.versionId}+` });
            return structuredClone(d);
        },
    };
}

const scope = () => { const ids = new Set(); return { has: (id) => ids.has(id), add: (id) => ids.add(id), markCreated: (id) => ids.add(id) }; };
const setup = (locale = 'en') => {
    const store = fakeStore();
    return { store, handlers: makeTemplateFillHandlers({ store, starters: async () => starterTemplates(locale), word: NO_WORD }), ctx: { documentScope: scope(), conversationId: 'c1' } };
};

test('the built-in templates are listed, in the language the person reads, and found by name', async () => {
    const { handlers, ctx } = setup('nl');
    const all = await handlers.document_templates_list({}, ctx, 'alice');
    const quote = all.templates.find((t) => t.templateId === 'starter:proposal');
    assert.equal(quote.name, 'Offerte');
    assert.equal(quote.builtIn, true);
    const found = await handlers.document_templates_list({ query: 'offerte' }, ctx, 'alice');
    assert.deepEqual(found.templates.map((t) => t.templateId), ['starter:proposal']);
});

test('nothing found points to Documents, not Studio', async () => {
    const { handlers, ctx } = setup();
    const none = await handlers.document_templates_list({ query: 'no such thing' }, ctx, 'alice');
    assert.deepEqual(none.templates, []);
    assert.match(none.message, /Documents → Templates/);
    assert.doesNotMatch(none.message, /Studio/);
});

test('filling in a built-in template makes the person\'s own document from it', async () => {
    const { handlers, ctx, store } = setup();
    const out = await handlers.template_fill_start({ templateId: 'starter:proposal' }, ctx, 'alice');
    assert.ok(out.documentId, JSON.stringify(out));
    const doc = store.docs.get(out.documentId);
    assert.equal(doc.kind, 'document');
    assert.equal(doc.userId, 'alice');
    assert.equal(doc.docType, 'quote');
    assert.equal(doc.settings.source, undefined, 'no "Update available" link to a template that is no row');
    assert.ok(doc.settings.contract.parameters.length > 0);
    const unknown = await handlers.template_fill_start({ templateId: 'starter:nope' }, ctx, 'alice');
    assert.match(unknown.error, /Template not found/);
});
