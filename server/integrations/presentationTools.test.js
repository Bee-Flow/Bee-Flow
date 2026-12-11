/**
 * create_presentation — the chat's .pptx tool. Pinned here: where the file
 * lands (the caller's own storage prefix, served by the storage proxy), the
 * link the model is told to write, filename sanitising, and the two refusals
 * (no content, no storage).
 *
 * DB-free: storage and config are stubbed.
 *
 * Run: node --test --test-force-exit integrations/presentationTools.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { installResolveStub } = require('../testUtils/stubRequire');

const uploads = [];
const storage = {
    available: true,
    isAvailable: () => storage.available,
    buildKey: (userId, category, filename) => `users/${userId}/${category}/${filename}`,
    buildProxyUrl: (key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`,
    uploadFile: async (key, buffer, contentType) => { uploads.push({ key, size: buffer.length, contentType }); },
    uploadSealedFile: async (key, buffer, contentType) => { uploads.push({ key, size: buffer.length, contentType }); },
};
const library = [];
/** @type {Record<string, string>} */
const houseStyles = {};
// OneDrive (officeFileDelivery → msGraphClient): one Graph PUT, or a refusal.
const graphPuts = [];
const graph = { status: 201 };
const msGraph = {
    isMicrosoftConnected: (session) => !!(session?.accessToken && session?.oauthProvider === 'microsoft'),
    graphRequest: async (path, _session, options) => {
        graphPuts.push({ path, method: options.method });
        const body = graph.status < 300 ? { id: 'I1', name: 'Q3.pptx', webUrl: 'https://contoso-my.sharepoint.com/q3' } : { error: { message: 'no licence' } };
        return { ok: graph.status < 300, status: graph.status, json: async () => body, text: async () => JSON.stringify(body) };
    },
};
installResolveStub({
    '../stores/storageStore': storage,
    './msGraphClient': msGraph,
    // The organisation's house style (core/documents/documentHouseStyle.js), per org id.
    '../../stores/configStore': { getConfig: async (key) => houseStyles[key] || null, setConfig: async () => {} },
    // The library the deck is also kept in (core/documents/deckDocument.js).
    '../../stores/documentStore': {
        createDocument: async (input) => { if (library.fail) throw new Error('library down'); library.push(input); return { id: `doc-${library.length}`, name: input.name, versionId: 'v1' }; },
    },
});

const { executePresentationTool, PRESENTATION_TOOLS, isPresentationTool, safePresentationFileName, withoutRepeatedCover } = require('./presentationTools');

test('the tool schema spreads the shared deck inputs and requires only a title', () => {
    const fn = PRESENTATION_TOOLS[0].function;
    assert.strictEqual(fn.name, 'create_presentation');
    assert.deepStrictEqual(fn.parameters.required, ['title']);
    for (const k of ['title', 'subtitle', 'slides', 'markdown', 'fileName', 'houseStyle']) assert.ok(fn.parameters.properties[k], k);
    assert.strictEqual(isPresentationTool('create_presentation'), true);
    assert.strictEqual(isPresentationTool('nextcloud_create_presentation'), false);
});

test('a structured deck is built, stored under the user\'s own prefix and linked in the message', async () => {
    uploads.length = 0;
    const res = await executePresentationTool({
        title: 'Kwartaalcijfers Q3',
        slides: [{ title: 'Omzet', bullets: ['Groei 12%'], notes: 'zeg dit' }, { title: 'Quote', quote: 'Wij groeien door.' }],
    }, { userId: 'u1', orgId: null });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.filename, 'Kwartaalcijfers-Q3.pptx');
    assert.strictEqual(res.slideCount, 3);
    assert.match(res.downloadUrl, /^\/api\/storage\/file\/users\/u1\/presentations\/\d+_[0-9a-f]{6}_Kwartaalcijfers-Q3\.pptx$/);
    assert.strictEqual(uploads.length, 1);
    assert.strictEqual(uploads[0].contentType, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    assert.ok(uploads[0].size > 1000 && res.size === uploads[0].size);
    assert.match(res.message, /\[Kwartaalcijfers-Q3\.pptx\]\(\/api\/storage\/file\/users\/u1\/presentations\//);
    assert.strictEqual(res.houseStyle, false);
    assert.strictEqual(res.marking, null);
});

test('a markdown outline works too, and deck warnings are surfaced to the model', async () => {
    const res = await executePresentationTool({
        title: 'Outline', markdown: '# Outline\n\n## One\n- a\n\n![x](https://example.com/x.png)',
    }, { userId: 'u1' });
    assert.strictEqual(res.success, true);
    assert.ok(res.warnings.some((w) => /example\.com/.test(w)));
    assert.match(res.message, /Notes: remote image/);
});

test('filename: the caller\'s name wins, traversal and non-ASCII never reach the key', async () => {
    const res = await executePresentationTool({ title: 'T', fileName: '../../résumé déck.pptx', slides: [{ title: 'a' }] }, { userId: 'u1' });
    assert.strictEqual(res.filename, 'resume-deck.pptx');
    assert.ok(!res.downloadUrl.includes('..'));
    assert.strictEqual(safePresentationFileName(''), 'presentation.pptx');
    assert.strictEqual(safePresentationFileName('q3-review.pptx'), 'q3-review.pptx');
    assert.strictEqual(safePresentationFileName('..hidden'), 'hidden.pptx');
});

test('refusals: no content, no user, no storage — each a message the model can act on', async () => {
    const noContent = await executePresentationTool({ title: 'T' }, { userId: 'u1' });
    assert.match(noContent.error, /`slides`.*`markdown`/);
    const noUser = await executePresentationTool({ title: 'T', slides: [{ title: 'a' }] }, {});
    assert.match(noUser.error, /user context/);
    storage.available = false;
    try {
        const noStorage = await executePresentationTool({ title: 'T', slides: [{ title: 'a' }] }, { userId: 'u1' });
        assert.match(noStorage.error, /nextcloud_create_presentation/);
    } finally {
        storage.available = true;
    }
});

test('a deck the model made too big is an error, not a crash', async () => {
    const res = await executePresentationTool({
        title: 'Huge', slides: Array.from({ length: 70 }, (_, i) => ({ title: `s${i}` })),
    }, { userId: 'u1' });
    assert.match(res.error, /limit is 60/);
});

test('the deck is also kept in Studio → Documents as a presentation: the outline, its look, and a link the model is told to give', async () => {
    library.length = 0;
    const res = await executePresentationTool({
        title: 'Roadmap', slides: [{ title: 'Q4', bullets: ['ship', 'learn'], notes: 'n' }], theme: { preset: 'bold', footerText: 'Intern' },
    }, { userId: 'u1' });
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.documentId, 'doc-1');
    assert.strictEqual(res.documentUrl, '/app/studio/documents/doc-1');
    assert.strictEqual(res.file.documentId, 'doc-1');
    assert.match(res.message, /\[Roadmap\]\(\/app\/studio\/documents\/doc-1\)/);
    assert.match(res.message, /\[Roadmap\.pptx\]\(\/api\/storage\/file\//);
    const doc = library[0];
    assert.strictEqual(doc.userId, 'u1');
    assert.strictEqual(doc.docType, 'presentation');
    assert.match(doc.bodyHtml, /^# Roadmap\n\n## Q4\n- ship\n- learn\n<!-- notes: n -->/);
    assert.deepStrictEqual(doc.settings.deck, { preset: 'bold', footerText: 'Intern' });
    assert.strictEqual(doc.settings.generatedFrom.source, 'create_presentation');
    // Opting out, and a library that is down: the file still comes back.
    const off = await executePresentationTool({ title: 'Once', slides: [{ title: 'a' }], saveToLibrary: false }, { userId: 'u1' });
    assert.strictEqual(off.documentId, undefined);
    assert.strictEqual(library.length, 1);
    library.fail = true;
    const warn = console.warn; console.warn = () => {};
    try {
        const down = await executePresentationTool({ title: 'Still', slides: [{ title: 'a' }] }, { userId: 'u1' });
        assert.strictEqual(down.success, true);
        assert.strictEqual(down.documentId, undefined);
        assert.match(down.message, /the download link \[/);
    } finally { library.fail = false; console.warn = warn; }
});

test('oneDrivePath: the deck also lands in the user\'s OneDrive; the download link stays, a refusal is reported', async () => {
    const MS = { accessToken: 't', oauthProvider: 'microsoft' };
    graphPuts.length = 0;
    const res = await executePresentationTool({ title: 'Q3', slides: [{ title: 'a' }], oneDrivePath: '/Presentaties', saveToLibrary: false }, { userId: 'u1', session: MS });
    assert.strictEqual(res.success, true, JSON.stringify(res));
    assert.deepStrictEqual(graphPuts, [{ path: '/me/drive/root:/Presentaties/Q3.pptx:/content?@microsoft.graph.conflictBehavior=rename', method: 'PUT' }]);
    assert.ok(res.downloadUrl, 'still a download');
    assert.strictEqual(res.onedrive.webUrl, 'https://contoso-my.sharepoint.com/q3');
    assert.match(res.message, /\[Open in OneDrive\]\(https:\/\/contoso-my\.sharepoint\.com\/q3\)/);

    graph.status = 403;
    try {
        const refused = await executePresentationTool({ title: 'Q3', slides: [{ title: 'a' }], oneDrivePath: '/Presentaties', saveToLibrary: false }, { userId: 'u1', session: MS });
        assert.ok(refused.downloadUrl);
        assert.match(refused.message, /could NOT be saved to OneDrive \(OneDrive refused the upload \(403: no licence\)\)/);
    } finally { graph.status = 201; }

    graphPuts.length = 0;
    const none = await executePresentationTool({ title: 'Q3', slides: [{ title: 'a' }], saveToLibrary: false }, { userId: 'u1', session: MS });
    assert.strictEqual(none.onedrive, undefined);
    assert.strictEqual(graphPuts.length, 0, 'no OneDrive without oneDrivePath');
});

test('the cover is made from the title: a first slide that only repeats it is not a second cover', async () => {
    library.length = 0;
    const res = await executePresentationTool({
        title: 'Working from home',
        slides: [{ title: 'working from home', bullets: ['More focus, less travel'] }, { title: 'For people', bullets: ['a', 'b', 'c'] }, { title: 'For the organisation', bullets: ['a', 'b', 'c'] }, { title: 'Conclusion', bullets: ['a'] }],
    }, { userId: 'u1' });
    assert.strictEqual(res.slideCount, 4, 'the cover and three more, as asked');
    assert.match(library[0].bodyHtml, /^# Working from home\n/);
    assert.doesNotMatch(library[0].bodyHtml, /## working from home/);
    assert.match(res.message, /built: 4 slides \(the cover and 3 more\)/);
});

test('a first slide with content of its own, or another title, stays a slide', () => {
    assert.strictEqual(withoutRepeatedCover([{ title: 'Plan', bullets: ['a', 'b'] }, { title: 'x' }], 'Plan'), null);
    assert.strictEqual(withoutRepeatedCover([{ title: 'Plan', table: { rows: [] } }, { title: 'x' }], 'Plan'), null);
    assert.strictEqual(withoutRepeatedCover([{ title: 'Intro' }, { title: 'x' }], 'Plan'), null);
    assert.strictEqual(withoutRepeatedCover([{ title: 'Plan' }], 'Plan'), null, 'a deck of one slide keeps it');
    assert.deepStrictEqual(withoutRepeatedCover([{ title: ' PLAN ', body: 'For the board' }, { title: 'x' }], 'Plan'), { slides: [{ title: 'x' }], subtitle: 'For the board', coverNotes: null });
});

test('speaker notes: the cover takes `coverNotes`, every slide its own, into the .pptx and the deck kept in Documents; the message says which slides have them', async () => {
    const JSZip = require('jszip');
    uploads.length = 0; library.length = 0;
    const bytes = [];
    const upload = storage.uploadSealedFile;
    storage.uploadSealedFile = async (key, buffer, contentType, scope) => { bytes.push(buffer); return upload(key, buffer, contentType, scope); };
    try {
        const res = await executePresentationTool({
            title: 'Nova Logistics', coverNotes: 'Welcome everyone.',
            slides: [{ title: 'Q3', bullets: ['a'], notes: 'Say a.' }, { title: 'Next', bullets: ['b'], notes: 'Say b.' }],
        }, { userId: 'u1' });
        assert.match(res.message, /built: 3 slides \(the cover and 2 more\)\. Every slide has speaker notes, the cover included\. Look: the neutral theme\./);
        const zip = await JSZip.loadAsync(bytes[0]);
        const cover = await zip.file('ppt/notesSlides/notesSlide1.xml').async('string');
        assert.match(cover, /Welcome everyone\./, 'the cover slide carries its notes in the file');
        assert.match(library[0].bodyHtml, /^# Nova Logistics\n\n<!-- notes: Welcome everyone\. -->/, 'and in the outline the editor opens');
        const { normalizeDeck } = require('../core/documents/deckModel');
        assert.strictEqual(normalizeDeck(library[0].bodyHtml).coverNotes, 'Welcome everyone.', 'the outline reads back with the cover notes');

        const missing = await executePresentationTool({ title: 'Nova Logistics', slides: [{ title: 'Q3', bullets: ['a'], notes: 'Say a.' }, { title: 'Next', bullets: ['b'] }] }, { userId: 'u1' });
        assert.match(missing.message, /Speaker notes on slide 2; none on slides 1, 3 \(1 is the cover\)\. If the user asked for speaker notes, build the deck again/);
    } finally {
        storage.uploadSealedFile = upload;
    }
});

test('a first slide that repeats the title hands its notes to the cover', () => {
    assert.deepStrictEqual(withoutRepeatedCover([{ title: 'Plan', notes: ' Hello. ' }, { title: 'x' }], 'Plan'), { slides: [{ title: 'x' }], subtitle: null, coverNotes: 'Hello.' });
});

test('the look: the neutral theme without a house style, the organisation\'s template deck only when it set one, and the message says which', async () => {
    const { normaliseDeckStyle } = require('../core/documents/deckThemeOptions');
    const sharp = require('sharp');
    const jpeg = `data:image/jpeg;base64,${(await sharp({ create: { width: 32, height: 18, channels: 3, background: '#1E86DA' } }).jpeg().toBuffer()).toString('base64')}`;
    const deck = { title: 'Nova', slides: [{ title: 'A', bullets: ['a'] }] };

    const plain = await executePresentationTool(deck, { userId: 'u1', orgId: 'org-plain' });
    assert.match(plain.message, /Look: the neutral theme\./, 'an organisation without a house style gets the neutral theme');

    houseStyles['org_document_style_org-house'] = JSON.stringify({ enabled: true, accent: '#123A5E', companyName: 'Example Org B.V.' });
    const house = await executePresentationTool(deck, { userId: 'u1', orgId: 'org-house' });
    assert.match(house.message, /Look: the organisation's house style\./);

    const template = { name: 'Conference', background: '#1E86DA', text: '#FFFFFF', cover: { image: jpeg, overlays: [] }, content: { image: jpeg, overlays: [] } };
    assert.ok(normaliseDeckStyle({ template }).template, 'a valid template');
    houseStyles['org_document_style_org-template'] = JSON.stringify({ enabled: true, accent: '#123A5E', deck: { template } });
    const templated = await executePresentationTool(deck, { userId: 'u1', orgId: 'org-template' });
    assert.match(templated.message, /Look: the template deck "Conference"\./, 'the template the organisation set as its default');
    const opted = await executePresentationTool({ ...deck, theme: { template: 'none' } }, { userId: 'u1', orgId: 'org-template' });
    assert.match(opted.message, /Look: the organisation's house style\./, '"none" leaves it off for one deck');
});

test('an incognito chat: the deck reaches the browser on its card and is stored nowhere, also without storage on the server', async () => {
    uploads.length = 0; library.length = 0;
    storage.available = false;
    try {
        const sent = [];
        const res = await executePresentationTool({ title: 'Plan', slides: [{ title: 'Doel', bullets: ['Groei'] }], saveToLibrary: true },
            { userId: 'u1', orgId: null, incognito: true, send: (event, data) => sent.push({ event, data }) });
        assert.strictEqual(res.success, true, JSON.stringify(res).slice(0, 300));
        assert.deepStrictEqual([uploads.length, library.length], [0, 0], 'no object, no copy in Documents');
        assert.deepStrictEqual([res.file, res.downloadUrl, res.documentId], [undefined, undefined, undefined]);
        assert.doesNotMatch(JSON.stringify(res), /data:|api\/storage/);
        assert.match(res.message, /stores nothing/);
        assert.deepStrictEqual(sent.map((s) => [s.event, s.data.kind, s.data.name, s.data.source]), [['file', 'presentation', 'Plan.pptx', 'create_presentation']]);
        const bytes = Buffer.from(sent[0].data.url.split(',')[1], 'base64');
        assert.strictEqual(bytes.subarray(0, 2).toString(), 'PK');
        assert.strictEqual(sent[0].data.size, bytes.length);
    } finally { storage.available = true; }
});
