'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { fetchPageText, PDF_BYTE_CAP, _internals } = require('./pageFetch');
const { PRIVATE_ADDRESS_ERROR_CODE } = require('../../utils/ssrfGuard');

function respond(bytes, { type = 'text/html; charset=utf-8', status = 200, url = 'https://example.org/p', length = null } = {}) {
    let asked = null;
    const fetchImpl = async (u, init) => {
        asked = { u, init };
        return {
            ok: status < 400, status, url,
            headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : h.toLowerCase() === 'content-length' ? length : null) },
            body: { getReader: () => { let sent = false; return { read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }; } },
        };
    };
    return { fetchImpl, asked: () => asked };
}

test('kindOf: by the declared type, a .pdf download by its address', () => {
    assert.strictEqual(_internals.kindOf('text/html; charset=utf-8', 'https://x/'), 'html');
    assert.strictEqual(_internals.kindOf('application/xhtml+xml', 'https://x/'), 'html');
    assert.strictEqual(_internals.kindOf('application/json', 'https://x/'), 'text');
    assert.strictEqual(_internals.kindOf('application/pdf', 'https://x/'), 'pdf');
    assert.strictEqual(_internals.kindOf('application/octet-stream', 'https://x/a.PDF'), 'pdf');
    assert.strictEqual(_internals.kindOf('', 'https://x/'), 'html');
    assert.strictEqual(_internals.kindOf('image/png', 'https://x/a.png'), null);
});

test('an HTML page: its main text and metadata, the final address, a browser-like request', async () => {
    const { fetchImpl, asked } = respond(Buffer.from('<html><head><title>T</title></head><body><main><h2>Kop</h2><p>Tekst.</p></main></body></html>'), { url: 'https://example.org/final' });
    const doc = await fetchPageText('https://example.org/start', { fetchImpl, userAgent: 'Test/1.0' });
    assert.deepStrictEqual([doc.ok, doc.kind, doc.url, doc.title, doc.text], [true, 'html', 'https://example.org/final', 'T', '## Kop\n\nTekst.']);
    assert.strictEqual(asked().init.headers['User-Agent'], 'Test/1.0');
    assert.match(asked().init.headers.Accept, /application\/pdf/);
});

test('an HTML page carries its og:image, resolved against the final address', async () => {
    const html = '<html><head><meta property="og:image" content="/media/top.jpg"></head><body><main><p>Tekst.</p></main></body></html>';
    const { fetchImpl } = respond(Buffer.from(html), { url: 'https://example.org/news/final' });
    const doc = await fetchPageText('https://example.org/start', { fetchImpl });
    assert.strictEqual(doc.ok && doc.image, 'https://example.org/media/top.jpg');
    const text = await fetchPageText('https://example.org/t.txt', { fetchImpl: respond(Buffer.from('plain'), { type: 'text/plain' }).fetchImpl });
    assert.strictEqual(text.ok && text.image, '');
});

test('a page over the cap is cut and says so', async () => {
    const { fetchImpl } = respond(Buffer.from(`<p>${'x'.repeat(1_600_000)}</p>`));
    const doc = await fetchPageText('https://example.org/', { fetchImpl });
    assert.strictEqual(doc.capped, true);
});

test('a PDF: read whole and parsed; too large or not a PDF is refused', async () => {
    const pdf = respond(Buffer.from('%PDF-1.4 body'), { type: 'application/pdf', url: 'https://example.org/r/Jaarverslag%202025.pdf' });
    const doc = await fetchPageText('https://example.org/r/Jaarverslag%202025.pdf', { fetchImpl: pdf.fetchImpl, readPdfText: async () => 'Omzet steeg.\n\n\n\nWinst ook.' });
    assert.deepStrictEqual([doc.kind, doc.title, doc.text], ['pdf', 'Jaarverslag 2025.pdf', 'Omzet steeg.\n\nWinst ook.']);

    const big = respond(Buffer.from('%PDF-'), { type: 'application/pdf', length: String(PDF_BYTE_CAP + 1) });
    assert.strictEqual((await fetchPageText('https://example.org/big.pdf', { fetchImpl: big.fetchImpl })).reason, 'too_large');
    const fake = respond(Buffer.from('<html>no</html>'), { type: 'application/pdf' });
    assert.strictEqual((await fetchPageText('https://example.org/fake.pdf', { fetchImpl: fake.fetchImpl })).reason, 'not_pdf');
});

test('failures carry a reason: private address, timeout, network, HTTP status, type, a broken PDF parser', async () => {
    const throwing = (e) => async () => { throw e; };
    assert.strictEqual((await fetchPageText('https://x/', { fetchImpl: throwing(Object.assign(new Error('x'), { code: PRIVATE_ADDRESS_ERROR_CODE })) })).reason, 'private');
    assert.strictEqual((await fetchPageText('https://x/', { fetchImpl: throwing(Object.assign(new Error('t'), { name: 'TimeoutError' })) })).reason, 'timeout');
    const net = await fetchPageText('https://x/', { fetchImpl: throwing(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } })) });
    assert.deepStrictEqual([net.reason, net.detail], ['network', 'ECONNREFUSED']);
    assert.deepStrictEqual(await fetchPageText('https://x/', { fetchImpl: respond(Buffer.alloc(0), { status: 503 }).fetchImpl }), { ok: false, reason: 'http', status: 503 });
    assert.deepStrictEqual(await fetchPageText('https://x/a.zip', { fetchImpl: respond(Buffer.alloc(0), { type: 'application/zip' }).fetchImpl }), { ok: false, reason: 'type', contentType: 'application/zip' });
    const broken = await fetchPageText('https://x/a.pdf', { fetchImpl: respond(Buffer.from('%PDF-1'), { type: 'application/pdf' }).fetchImpl, readPdfText: async () => { throw new Error('bad xref'); } });
    assert.deepStrictEqual([broken.reason, broken.detail], ['read', 'bad xref']);
});

test('the real SSRF guard refuses a private address before any request', async () => {
    const doc = await fetchPageText('http://127.0.0.1:3101/api/health');
    assert.strictEqual(doc.reason, 'private');
});

test('a search fetch reads a smaller page and a smaller PDF when the caller says so', async () => {
    const page = respond(Buffer.from(`<p>${'x'.repeat(200_000)}</p>`));
    assert.strictEqual((await fetchPageText('https://example.org/', { fetchImpl: page.fetchImpl, byteCap: 100_000 })).capped, true);
    assert.strictEqual((await fetchPageText('https://example.org/', { fetchImpl: page.fetchImpl })).capped, false, 'read_url keeps the large cap');

    const pdf = respond(Buffer.from(`%PDF-${'x'.repeat(5000)}`), { type: 'application/pdf' });
    const small = await fetchPageText('https://example.org/r.pdf', { fetchImpl: pdf.fetchImpl, pdfByteCap: 1000, readPdfText: async () => 'tekst' });
    assert.strictEqual(small.reason, 'too_large');
    const declared = respond(Buffer.from('%PDF-'), { type: 'application/pdf', length: '2000' });
    assert.strictEqual((await fetchPageText('https://example.org/r.pdf', { fetchImpl: declared.fetchImpl, pdfByteCap: 1000 })).reason, 'too_large');
});

test('the caller\'s signal ends the request and a PDF parse that is still running', async () => {
    let seen = null;
    const pdf = respond(Buffer.from('%PDF-1.4 body'), { type: 'application/pdf' });
    const fetchImpl = async (u, init) => { seen = init.signal; return pdf.fetchImpl(u, init); };
    const controller = new AbortController();
    const pending = fetchPageText('https://example.org/r.pdf', { fetchImpl, signal: controller.signal, readPdfText: () => new Promise(() => {}) });
    setTimeout(() => controller.abort(), 20);
    const doc = await pending;
    assert.strictEqual(doc.ok, false);
    assert.strictEqual(doc.reason, 'timeout');
    assert.ok(seen && seen !== controller.signal, 'the request gets a signal that also carries the time-out');
});
