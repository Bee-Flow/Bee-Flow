/**
 * routes/filePreviews.mts part=map for a Word file: with `refs` (the paragraphs a new version
 * changed) the answer carries each paragraph's text, so the file panel can find it on the converter's
 * pages and outline it; refs the version does not have, and table refs, are left out. With `quote`
 * and `page` (text selected on a page) the paragraphs that text lies in, whole, so the panel can
 * mark every line of them, not just the line the text layer gave. Another person's file is a 404
 * as for every part.
 *
 * Run: cd server && node --test routes/filePreviews.word.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { serve } = require('../testUtils/routeHarness');
const { makeFilePreviewsRouter } = require('./filePreviews.mts');
const { runOoxmlJobInProcess } = require('../core/documents/ooxml/worker.mts');
const { paragraphRefsOf } = require('../core/documents/preview/wordParagraphs.mts');

const ANN = { id: 'ann', organizationId: 'org-a', role: 'user' };
const BOB = { id: 'bob', organizationId: 'org-b', role: 'user' };

/** One build: ordinal paragraph ids carry the package hash, so every read must see the same bytes. */
let built = null;
const wordDoc = () => (built ??= buildWordDoc());

async function buildWordDoc() {
    const d = require('docx');
    const doc = new d.Document({ sections: [{ children: [
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Offer')] }),
        new d.Paragraph('Payment within 30 days of the invoice date.'),
    ] }] });
    return d.Packer.toBuffer(doc);
}

let api;
const jobs = [];
test.before(async () => {
    const files = new Map([['users/ann/uploads/Offer.docx', await wordDoc()]]);
    const storage = {
        isAvailable: () => true,
        streamFile: async (key) => {
            if (!files.has(key)) throw new Error('missing');
            return { stream: Readable.from([files.get(key)]), contentLength: files.get(key).length };
        },
    };
    const router = makeFilePreviewsRouter({
        requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
        storage,
        renderer: { renderOfficeToPdf: async () => ({ status: 'unavailable' }) },
        runJob: (request) => { jobs.push(request.handler); return runOoxmlJobInProcess(request); },
        limits: { maxFileBytes: 0, maxVersions: 20 },
        conversations: () => ({ readMessages: async () => null, appendRow: async () => {} }),
    });
    api = serve('/api/file-previews', router, { user: ANN });
});
after(() => api && api.close());

const map = (refs, user = ANN) => api.call('GET', `/api/file-previews?file=${encodeURIComponent('users/ann/uploads/Offer.docx')}&part=map${refs === null ? '' : `&refs=${encodeURIComponent(refs)}`}`, { user });

test('a Word file without refs has no map; with refs, the text of each paragraph it has', async () => {
    assert.deepEqual((await map(null)).body, { selectable: false, pages: [] });
    assert.deepEqual(jobs, [], 'nothing is read without refs');
    // The paragraph ids of this document: the second paragraph's ref, as the quotes job maps it.
    const { result } = await runOoxmlJobInProcess({ handler: 'docx.quotes', buffer: await wordDoc(), args: { quotes: [{ quote: 'Payment within 30 days', page: 1 }] } });
    const [ref] = result.known;
    const res = await map(`${ref},p:gone,t2`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { selectable: false, pages: [], paragraphs: [{ ref, text: 'Payment within 30 days of the invoice date.' }] });
});

test('another person asking for the paragraphs of my file gets 404', async () => {
    const res = await map('p:1', BOB);
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'file_not_found');
});

test('refs: paragraph refs only, each once, at most fifty', () => {
    assert.deepEqual(paragraphRefsOf('p:a, p:b,p:a,t2,t2!A1,,p:'), ['p:a', 'p:b']);
    assert.equal(paragraphRefsOf(Array.from({ length: 80 }, (_, i) => `p:${i}`).join(',')).length, 50);
    assert.deepEqual(paragraphRefsOf(undefined), []);
});

const quoteMap = (quote, page = 1, user = ANN) => api.call('GET', `/api/file-previews?file=${encodeURIComponent('users/ann/uploads/Offer.docx')}&part=map&quote=${encodeURIComponent(quote)}&page=${page}`, { user });

test('a quote selected on a page: the whole paragraph it lies in, to mark every line of it', async () => {
    const { result } = await runOoxmlJobInProcess({ handler: 'docx.quotes', buffer: await wordDoc(), args: { quotes: [{ quote: 'Payment within 30 days', page: 1 }] } });
    const [ref] = result.known;
    const res = await quoteMap('within 30 days');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { selectable: false, pages: [], paragraphs: [{ ref, text: 'Payment within 30 days of the invoice date.' }] });
    assert.deepEqual((await quoteMap('no such words anywhere')).body, { selectable: false, pages: [], paragraphs: [] });
    assert.equal((await quoteMap('within 30 days', 1, BOB)).status, 404);
});
