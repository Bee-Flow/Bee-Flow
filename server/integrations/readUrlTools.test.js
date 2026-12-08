// @typecheck
const test = require('node:test');
const assert = require('node:assert');
const { executeReadUrlTool, READ_URL_TOOLS, MAX_TEXT_CHARS, findPassages } = require('./readUrlTools');
const { PRIVATE_ADDRESS_ERROR_CODE } = require('../utils/ssrfGuard');

function page(body, { title = 'Standaard 4410', type = 'text/html; charset=utf-8', status = 200, url = 'https://example.org/p' } = {}) {
    const html = `<html><head><title>${title}</title><script>var x=1;</script></head><body><nav>menu</nav>${body}</body></html>`;
    const bytes = new TextEncoder().encode(type.includes('html') || type.startsWith('text/') ? html : 'binary');
    return async () => ({
        ok: status >= 200 && status < 300,
        status,
        url,
        headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) },
        body: { getReader: () => { let sent = false; return { read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }; } },
    });
}
const run = async (args, fetchImpl) => JSON.parse(await executeReadUrlTool('read_url', args, { fetchImpl }));
const long = (n) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i} lorem ipsum dolor sit amet.</p>`).join('');

test('definition: read_url requires url, find optional', () => {
    const fn = READ_URL_TOOLS[0].function;
    assert.strictEqual(fn.name, 'read_url');
    assert.deepStrictEqual(fn.parameters.required, ['url']);
    assert.ok(fn.parameters.properties.find);
});

test('refuses private and metadata targets through the real SSRF guard', async () => {
    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://localhost:3101/api', 'http://[::1]/']) {
        const out = await run({ url });
        assert.match(out.error, /private or internal/i, url);
    }
});

test('a private-address error from the fetch layer (redirect, DNS) is refused too', async () => {
    const e = Object.assign(new Error('x'), { code: PRIVATE_ADDRESS_ERROR_CODE });
    const out = await run({ url: 'https://example.org/' }, async () => { throw e; });
    assert.match(out.error, /private or internal/i);
});

test('only http(s) and valid urls', async () => {
    assert.match((await run({ url: 'file:///etc/passwd' })).error, /http and https/);
    assert.match((await run({ url: 'ftp://example.org/' })).error, /http and https/);
    assert.match((await run({ url: 'not a url' })).error, /valid/);
    assert.match((await run({})).error, /required/);
});

test('returns title and cleaned text, drops script and nav', async () => {
    const out = await run({ url: 'https://example.org/p' }, page('<h1>Hello</h1><p>World &amp; more</p>'));
    assert.strictEqual(out.title, 'Standaard 4410');
    assert.strictEqual(out.url, 'https://example.org/p');
    assert.strictEqual(out.truncated, false);
    assert.match(out.text, /Hello\s+World & more/);
    assert.doesNotMatch(out.text, /var x|menu/);
    assert.strictEqual(out.totalChars, out.text.length);
});

test('long page is truncated at the cap and flagged', async () => {
    const out = await run({ url: 'https://example.org/p' }, page(long(4000)));
    assert.strictEqual(out.truncated, true);
    assert.strictEqual(out.text.length, MAX_TEXT_CHARS);
    assert.ok(out.totalChars > MAX_TEXT_CHARS);
    assert.match(out.note, /find/);
});

test('find returns the deep passage (38A) instead of the head', async () => {
    const body = long(3000) + '<h3>38A</h3><p>Het dossier wordt binnen twee maanden afgesloten (A61A).</p>' + long(500);
    const out = await run({ url: 'https://example.org/p', find: '38a' }, page(body));
    assert.strictEqual(out.totalMatches, 1);
    assert.strictEqual(out.text, undefined);
    assert.strictEqual(out.matches.length, 1);
    assert.match(out.matches[0].text, /38A/);
    assert.match(out.matches[0].text, /binnen twee maanden/);
    assert.ok(out.matches[0].text.length < 2300);
});

test('find merges overlapping hits and caps passages at 10', () => {
    const near = findPassages('a'.repeat(100) + 'X' + 'a'.repeat(100) + 'X' + 'a'.repeat(100), 'x');
    assert.strictEqual(near.totalMatches, 2);
    assert.strictEqual(near.passages.length, 1);
    assert.strictEqual(near.passages[0].hits, 2);
    const far = findPassages(('X' + 'a'.repeat(5000)).repeat(15), 'x');
    assert.strictEqual(far.totalMatches, 15);
    assert.strictEqual(far.passages.length, 10);
    assert.strictEqual(far.passagesOmitted, 5);
});

test('find without hits says so and returns the head of the text', async () => {
    const out = await run({ url: 'https://example.org/p', find: 'nonexistent-xyz' }, page('<p>Some real content here.</p>'));
    assert.strictEqual(out.totalMatches, 0);
    assert.match(out.note, /No hits/);
    assert.match(out.text, /Some real content/);
    assert.strictEqual(out.matches, undefined);
});

/** A response whose body is these bytes, as the fetch layer returns it. */
/** @returns {import('../core/webSearch/pageFetch').PageFetch} a fetch with only what the reader touches */
function bytesResponse(bytes, type, url = 'https://example.org/doc') {
    return async () => /** @type {any} */ ({
        ok: true, status: 200, url,
        headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) },
        body: { getReader: () => { let sent = false; return { read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }; } },
    });
}

test('a PDF is read as text', async () => {
    let handed = null;
    const pdf = new TextEncoder().encode('%PDF-1.7 fake body');
    const out = JSON.parse(await executeReadUrlTool('read_url', { url: 'https://example.org/docs/Standaard%204410.pdf' }, {
        fetchImpl: bytesResponse(pdf, 'application/pdf', 'https://example.org/docs/Standaard%204410.pdf'),
        readPdfText: async (bytes) => { handed = bytes; return 'Hoofdstuk 1\n\n\n\nDe standaard eist een dossier binnen 60 dagen.'; },
    }));
    assert.strictEqual(out.kind, 'pdf');
    assert.strictEqual(out.title, 'Standaard 4410.pdf');
    assert.match(out.text, /binnen 60 dagen/);
    assert.doesNotMatch(out.text, /\n{3}/);
    assert.strictEqual(handed.subarray(0, 5).toString('latin1'), '%PDF-');
});

test('a body that is not what it claims, or a type that is not text, gets a clear message', async () => {
    assert.match((await run({ url: 'https://example.org/a.pdf' }, page('', { type: 'application/pdf' }))).error, /did not return one/);
    assert.match((await run({ url: 'https://example.org/a.png' }, page('', { type: 'image/png' }))).error, /image\/png/);
});

test('the page keeps its tables, lists and date, in the charset it declares', async () => {
    const html = '<html><head><meta charset="iso-8859-1"><title>Tarieven</title><meta property="article:published_time" content="2026-11-02T08:00:00Z"></head>'
        + '<body><nav>menu</nav><h2>Tarieven 2026</h2><table><tr><th>Dienst</th><th>Prijs</th></tr><tr><td>Caf\xe9</td><td>\x80 12</td></tr></table>'
        + '<ul><li>Eerste</li><li>Tweede</li></ul></body></html>';
    const out = await run({ url: 'https://example.org/t' }, bytesResponse(Buffer.from(html, 'latin1'), 'text/html'));
    assert.strictEqual(out.title, 'Tarieven');
    assert.strictEqual(out.published, '2026-11-02');
    assert.match(out.text, /## Tarieven 2026/);
    assert.match(out.text, /\| Dienst \| Prijs \|\n\| --- \| --- \|\n\| Café \| € 12 \|/);
    assert.match(out.text, /- Eerste\n- Tweede/);
    assert.doesNotMatch(out.text, /menu/);
});

test('HTTP errors and network failures come back as errors, not throws', async () => {
    assert.match((await run({ url: 'https://example.org/x' }, page('', { status: 404 }))).error, /HTTP 404/);
    assert.match((await run({ url: 'https://example.org/x' }, async () => { throw new Error('boom'); })).error, /boom/);
});

test('a page that just timed out is not fetched again: the second ask is answered at once, with the same error and the advice to use another source', async () => {
    const { createFailedPages } = require('../core/webSearch/failedPages.mts');
    const clock = { now: 0 };
    const failedPages = createFailedPages({ now: () => clock.now });
    let fetches = 0;
    const slow = async () => { fetches += 1; throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); };
    const read = async (/** @type {string} */ url, /** @type {any} */ fetchImpl = slow) => JSON.parse(await executeReadUrlTool('read_url', { url, find: 'prijs' }, { fetchImpl, failedPages, member: 'u1' }));

    const first = await read('https://www.example.org/prijzen');
    assert.strictEqual(first.error, 'The page did not respond within 12 seconds.');
    const second = await read('https://example.org/prijzen/');
    assert.strictEqual(second.error, 'The page did not respond within 12 seconds. This page did not answer a moment ago and was not tried again: use another source.');
    assert.strictEqual(fetches, 1, 'the page was asked once');
    // Another member asks the page fresh: the memo tells no one what someone else asked.
    const other = JSON.parse(await executeReadUrlTool('read_url', { url: 'https://example.org/prijzen' }, { fetchImpl: slow, failedPages, member: 'u2' }));
    assert.strictEqual(other.error, 'The page did not respond within 12 seconds.');
    assert.strictEqual(fetches, 2);

    // Another page is read as always, and after a few minutes the page itself is tried again.
    assert.strictEqual((await read('https://example.org/over', page('<p>De prijs is 10 euro.</p>'))).totalMatches, 1);
    clock.now += 180_000;
    assert.strictEqual((await read('https://example.org/prijzen', page('<p>De prijs is 12 euro.</p>'))).totalMatches, 1);
    assert.strictEqual((await read('https://example.org/prijzen', page('<p>De prijs is 12 euro.</p>'))).error, undefined);
});

test('what the address or the page is does not make it a failed page: an HTTP error or a blocked address is asked again', async () => {
    const { createFailedPages } = require('../core/webSearch/failedPages.mts');
    const failedPages = createFailedPages();
    const opts = (fetchImpl) => ({ fetchImpl, failedPages, member: 'u1' });
    assert.match(JSON.parse(await executeReadUrlTool('read_url', { url: 'https://example.org/weg' }, opts(page('', { status: 404 })))).error, /HTTP 404/);
    assert.strictEqual(JSON.parse(await executeReadUrlTool('read_url', { url: 'https://example.org/weg' }, opts(page('<p>Terug.</p>')))).error, undefined);
    assert.match(JSON.parse(await executeReadUrlTool('read_url', { url: 'http://127.0.0.1/' }, { failedPages, member: 'u1' })).error, /private or internal/i);
    assert.strictEqual(failedPages.size(), 0);
});

test('a response without a body reads as an empty page instead of throwing', async () => {
    for (const type of ['text/plain', 'text/html']) {
        const fetchImpl = async () => ({
            ok: true, status: 204, url: 'https://example.org/empty',
            headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) },
            body: null,
        });
        const out = await run({ url: 'https://example.org/empty' }, fetchImpl);
        assert.strictEqual(out.error, undefined);
        assert.strictEqual(out.totalChars, 0);
    }
});
