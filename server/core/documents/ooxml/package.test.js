'use strict';
/**
 * core/documents/ooxml/package.mts: open, read, change and write back an Office package so
 * that every part not changed stays byte-identical as stored, in the same order, and content
 * types and relationships stay consistent. The refusals are in package.guards.test.js.
 *
 * Run: cd server && node --test core/documents/ooxml/package.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { openPackage } = require('./package.mts');
const x = require('./xmlSpans.mts');
const F = require('../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent, readZipEntries, partText } = require('../../../testUtils/ooxmlPackageDiff');

const EXPECTED_FORMAT = { 'xlsx (create_spreadsheet)': 'xlsx', 'xlsx (exceljs)': 'xlsx', 'docx (docx library)': 'docx', 'pptx (pptxgenjs)': 'pptx' };

/**
 * Byte offsets where two zips differ, each named by the header field it falls in. Only
 * headers are classified; a difference anywhere else is reported as 'data'.
 */
function headerDiffs(a, b) {
    const fields = new Map();
    for (let at = 0; at + 4 <= a.length; at += 1) {
        const sig = a.readUInt32LE(at);
        if (sig === 0x04034b50) { fields.set(at + 4, 'local version needed'); fields.set(at + 5, 'local version needed'); }
        if (sig === 0x02014b50) { for (const o of [4, 5]) fields.set(at + o, 'central version made by'); for (const o of [6, 7]) fields.set(at + o, 'central version needed'); }
    }
    const found = new Set();
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) found.add(fields.get(i) || 'data');
    return [...found].sort();
}

for (const [label, make] of Object.entries(F.OOXML_FIXTURES)) {
    test(`${label}: opened and written back unchanged, every part is byte-identical as stored, in order`, async () => {
        const before = await make();
        const pkg = await openPackage(before);
        assert.equal(pkg.format.format, EXPECTED_FORMAT[label]);
        assert.deepEqual(pkg.changes(), { touched: [], added: [], removed: [] });
        const after = await pkg.toBuffer();
        assertPackageDiff(before, after);
        assert.equal(after.length, before.length, 'same size');
        // Measured: a package jszip wrote comes back identical to the byte; another writer's
        // differs only in the "version needed to extract" header field jszip writes itself.
        assert.ok(after.equals(before) || headerDiffs(before, after).every((f) => f.includes('version needed')), headerDiffs(before, after).join(', '));
    });
}

test('the formats come from content types: main part, family, macros, template', async () => {
    const xlsx = await openPackage(await F.exceljsXlsx());
    assert.deepEqual(xlsx.format, {
        format: 'xlsx', family: 'spreadsheet', macroEnabled: false, template: false, mainPart: 'xl/workbook.xml',
        mainContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', strict: false,
    });
    assert.equal((await openPackage(await F.docxLibraryDocx())).format.mainPart, 'word/document.xml');
    for (const [make, kind, format] of [[F.exceljsXlsx, 'xlsx', 'xlsm'], [F.docxLibraryDocx, 'docx', 'docm'], [F.pptxgenjsPptx, 'pptx', 'pptm']]) {
        const pkg = await openPackage(await F.withMacros(await make(), kind));
        assert.equal(pkg.format.format, format);
        assert.equal(pkg.format.macroEnabled, true);
    }
    const template = await F.injectParts(await F.exceljsXlsx(), { overrides: { 'xl/workbook.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml' } });
    assert.equal((await openPackage(template)).format.template, true);
});

test('changing one part leaves every other part as stored and the text outside the change as it was', async () => {
    const before = await F.exceljsXlsx();
    const pkg = await openPackage(before);
    const shared = pkg.readXml('xl/sharedStrings.xml');
    const pens = [...x.descendants(shared.root, 't')].find((t) => x.textContent(t) === 'Pens');
    const splice = x.setText(shared.source, pens, 'Pens & <more>');
    pkg.spliceText('xl/sharedStrings.xml', [splice]);
    assert.deepEqual(pkg.changes(), { touched: ['xl/sharedStrings.xml'], added: [], removed: [] });
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: ['xl/sharedStrings.xml'], spans: { 'xl/sharedStrings.xml': [splice] } });
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(after);
    assert.equal(wb.getWorksheet('Data').getCell('A2').value, 'Pens & <more>');
});

test('a changed part keeps its compression method and date; untouched stored parts stay stored', async () => {
    const zip = new JSZip();
    for (const [name, data] of F.minimalXlsxEntries()) zip.file(name, data, { createFolders: false, compression: name === 'xl/workbook.xml' ? 'STORE' : 'DEFLATE', date: new Date('2020-02-02T10:00:00Z') });
    zip.file('xl/media/a.png', Buffer.alloc(32, 7), { createFolders: false, compression: 'STORE' });
    const before = await zip.generateAsync({ type: 'nodebuffer' });
    const pkg = await openPackage(before);
    pkg.replaceText('xl/workbook.xml', pkg.readText('xl/workbook.xml').split('<sheets/>').join('<sheets></sheets>'));
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: ['xl/workbook.xml'] });
    const [was, now] = [readZipEntries(before), readZipEntries(after)].map((list) => list.find((e) => e.name === 'xl/workbook.xml'));
    assert.equal(now.method, 0);
    assert.equal(was.method, 0);
    const dosTime = (buf, name) => { const i = buf.indexOf(Buffer.from(name)); return buf.readUInt32LE(i - 46 + 12); };
    assert.equal(dosTime(after, 'xl/workbook.xml'), dosTime(before, 'xl/workbook.xml'));
});

test('adding parts: Override only where the Default does not give the type, relationship with a fresh id, no folders', async () => {
    const before = await F.exceljsXlsx();
    const pkg = await openPackage(before);
    const xml = pkg.addPart('customXml/item1.xml', '<root xmlns="urn:test">1</root>', { contentType: 'application/xml', relationship: { source: 'xl/workbook.xml', type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml' } });
    const png = pkg.addPart('xl/media/image1.png', Buffer.from('89504e470d0a1a0a', 'hex'), { contentType: 'image/png' });
    assert.ok(xml.relationshipId.startsWith('rId'));
    assert.equal(png.relationshipId, undefined);
    assert.equal(pkg.contentType('customXml/item1.xml'), 'application/xml');
    assert.equal(pkg.contentType('xl/media/image1.png'), 'image/png');
    assert.equal(pkg.contentTypes().overrides.has('customxml/item1.xml'), false, 'the xml Default covers it');
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: ['[Content_Types].xml', 'xl/_rels/workbook.xml.rels'], added: ['customXml/item1.xml', 'xl/media/image1.png'] });
    await assertPackageConsistent(after);
    assert.deepEqual(readZipEntries(after).slice(-2).map((e) => e.name), ['customXml/item1.xml', 'xl/media/image1.png']);
    const reopened = await openPackage(after);
    assert.equal(reopened.relationships('xl/workbook.xml').find((r) => r.id === xml.relationshipId).partName, 'customXml/item1.xml');
    assert.deepEqual(await reopened.readBytes('xl/media/image1.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
});

test('removing a part takes its Override, its own rels part and every relationship to it', async () => {
    const before = await F.docxLibraryDocx();
    const pkg = await openPackage(before);
    assert.ok(pkg.hasPart('word/_rels/footnotes.xml.rels'));
    const { removedRelationships } = pkg.removePart('word/footnotes.xml');
    assert.deepEqual(removedRelationships.map((r) => r.source), ['word/document.xml']);
    assert.equal(pkg.hasPart('word/_rels/footnotes.xml.rels'), false);
    assert.equal(pkg.contentTypes().overrides.has('word/footnotes.xml'), false);
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, {
        touched: ['[Content_Types].xml', 'word/_rels/document.xml.rels'],
        removed: ['word/footnotes.xml', 'word/_rels/footnotes.xml.rels'],
    });
    await assertPackageConsistent(after);
    const mammoth = require('mammoth');
    assert.match((await mammoth.extractRawText({ buffer: after })).value, /Commented text/);
});

test('a part added and then removed leaves no trace; a part changed and then removed counts as removed', async () => {
    const before = await F.exceljsXlsx();
    const pkg = await openPackage(before);
    pkg.addPart('extra/a.xml', '<a/>', { contentType: 'application/vnd.test+xml' });
    pkg.removePart('extra/a.xml');
    pkg.replaceText('docProps/app.xml', pkg.readText('docProps/app.xml'));
    pkg.removePart('docProps/app.xml');
    assert.deepEqual(pkg.changes(), { touched: ['[Content_Types].xml', '_rels/.rels'], added: [], removed: ['docProps/app.xml'] });
    const after = await pkg.toBuffer();
    assert.equal(partText(after, '[Content_Types].xml'), partText(before, '[Content_Types].xml').split('<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>').join(''));
    await assertPackageConsistent(after);
});

test('macros are carried, never touched: vbaProject.bin passes through as stored after an edit elsewhere', async () => {
    const before = await F.withMacros(await F.exceljsXlsx(), 'xlsx');
    const pkg = await openPackage(before);
    assert.equal(pkg.contentType('xl/vbaProject.bin'), 'application/vnd.ms-office.vbaProject');
    assert.equal(pkg.isXml('xl/vbaProject.bin'), false);
    assert.throws(() => pkg.readText('xl/vbaProject.bin'), { code: 'not_xml' });
    assert.ok((await pkg.readBytes('xl/vbaProject.bin')).includes(Buffer.from('Auto_Open')));
    pkg.spliceText('docProps/core.xml', [x.insertAt(pkg.readText('docProps/core.xml').length, '')]);
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: ['docProps/core.xml'] });
    assert.equal((await openPackage(after)).format.format, 'xlsm');
});

test('a signed package opens; its signature parts are parts like any other', async () => {
    const pkg = await openPackage(await F.withSignature(await F.docxLibraryDocx()));
    const origin = pkg.relationships('').find((r) => r.type.endsWith('/digital-signature/origin'));
    assert.equal(origin.partName, '_xmlsignatures/origin.sigs');
    assert.equal(pkg.relationships('_xmlsignatures/origin.sigs')[0].partName, '_xmlsignatures/sig1.xml');
    assert.equal(pkg.partInfo('_xmlsignatures/sig1.xml').contentType, 'application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml');
});

test('part names match without regard to case or percent-encoding', async () => {
    const pkg = await openPackage(await F.exceljsXlsx());
    assert.equal(pkg.resolvePart('XL/Workbook.XML'), 'xl/workbook.xml');
    assert.equal(pkg.resolvePart('/xl/workbook.xml'), 'xl/workbook.xml');
    assert.equal(pkg.resolvePart('xl/work%62ook.xml'), 'xl/workbook.xml');
    assert.equal(pkg.resolvePart('xl/none.xml'), undefined);
    assert.throws(() => pkg.readText('xl/none.xml'), { code: 'part_missing' });
    assert.throws(() => pkg.addPart('XL/WORKBOOK.xml', '<a/>', { contentType: 'application/xml' }), { code: 'part_exists' });
});

test('a UTF-16 part is read and written back in UTF-16, byte-identical outside the change', async () => {
    const xml = '<?xml version="1.0" encoding="UTF-16"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Ünïcode ☃</dc:title></cp:coreProperties>';
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
    const before = await F.injectParts(await F.exceljsXlsx(), { set: { 'docProps/core.xml': utf16 } });
    const pkg = await openPackage(before);
    const doc = pkg.readXml('docProps/core.xml');
    const title = x.firstChild(doc.root, 'title');
    assert.equal(x.textContent(title), 'Ünïcode ☃');
    const splice = x.setText(doc.source, title, 'New ☃');
    pkg.spliceText('docProps/core.xml', [splice]);
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: ['docProps/core.xml'], spans: { 'docProps/core.xml': [splice] } });
    const raw = await (await JSZip.loadAsync(after)).file('docProps/core.xml').async('nodebuffer');
    assert.deepEqual([...raw.subarray(0, 2)], [0xff, 0xfe]);
});

test('a part whose bytes are not UTF-8 or UTF-16 is passed through but cannot be read as text', async () => {
    const latin1 = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>caf\xe9</a>', 'latin1');
    const before = await F.injectParts(await F.exceljsXlsx(), { set: { 'customXml/item1.xml': latin1 }, overrides: { 'customXml/item1.xml': 'application/xml' } });
    const pkg = await openPackage(before);
    assert.throws(() => pkg.readText('customXml/item1.xml'), { code: 'unsupported_encoding' });
    assertPackageDiff(before, await pkg.toBuffer());
});

test('removing an image from a deck drops the slide relationship to it and adds no inconsistency', async () => {
    const before = await F.pptxgenjsPptx();
    const pkg = await openPackage(before);
    const image = pkg.partNames().find((n) => n.startsWith('ppt/media/'));
    assert.ok(image);
    const { removedRelationships } = pkg.removePart(image);
    assert.ok(removedRelationships.length >= 1);
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: [...new Set(removedRelationships.map((r) => `ppt/slides/_rels/${r.source.split('/').pop()}.rels`))], removed: [image] });
    await assertPackageConsistent(after, before);
});
