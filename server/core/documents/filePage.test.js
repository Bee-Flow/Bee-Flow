'use strict';

/**
 * A Word or PDF file as a page (filePage.mts), through the real parse worker:
 * what comes back fits the page and is safe to parse, whatever the file does.
 *
 * Run: cd server && node --test core/documents/filePage.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { parseAsPage } = require('./documentParser');
const { closeDocumentParsePool } = require('./documentParsePool');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PICTURE = '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="rId5" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
const P = '<w:p><w:r><w:t>a b</w:t></w:r></w:p>';

async function word(body, picture = PNG) {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/i.png"/></Relationships>');
    zip.file('word/media/i.png', picture);
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
const read = async (body, maxBytes = 512 * 1024, picture = undefined) => parseAsPage(await word(body, picture), DOCX, 'a.docx', { maxBytes });

test.after(closeDocumentParsePool);

test('a Word file comes as a page, with its pictures', async () => {
    const page = await read(PICTURE + P);
    assert.equal(page.picturesLeftOut, false);
    assert.match(page.html, /^<p><img src="data:image\/png;base64,[^"]+" ?\/?><\/p><p>a b<\/p>$/);
});

test('pictures that do not fit are left out, and the answer says so', async () => {
    assert.deepEqual(await read(PICTURE + P, 1000, Buffer.alloc(4000, 1)), { html: '<p>a b</p>', picturesLeftOut: true });
});

test('a file that is small on the wire and a book once unpacked never reaches the server\'s thread', async () => {
    const buffer = await word(PICTURE + P.repeat(60_000));
    assert.ok(buffer.length < 30 * 1024, `${buffer.length} bytes on the wire`);
    assert.deepEqual(await parseAsPage(buffer, DOCX, 'a.docx', { maxBytes: 512 * 1024 }), { problem: 'too_large' });
});

test('a page of more pieces than a person writes is refused, whatever its size', async () => {
    assert.deepEqual(await read(P.repeat(21_000)), { problem: 'too_large' });
});

test('tables nested in tables are refused before anything parses the HTML', async () => {
    const nested = (depth) => '<w:tbl><w:tr><w:tc>'.repeat(depth) + P + '</w:tc></w:tr></w:tbl>'.repeat(depth);
    assert.match((await read(nested(3))).html, /^<table>/);
    assert.ok('problem' in await read(nested(200)));
});

test('a file that cannot be read says so', async () => {
    assert.deepEqual(await parseAsPage(Buffer.from('no zip'), DOCX, 'a.docx', { maxBytes: 1000 }), { problem: 'unreadable' });
    assert.deepEqual(await parseAsPage(Buffer.from('no pdf'), 'application/pdf', 'a.pdf', { maxBytes: 1000 }), { problem: 'unreadable' });
});
