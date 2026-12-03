'use strict';
/**
 * core/documents/ooxml/package.mts: what openPackage and the edit methods refuse, each with
 * its typed error code. Bombs are made small by passing small caps; the caps themselves come
 * from ./limits.mts (limits.test.js).
 *
 * Run: cd server && node --test core/documents/ooxml/package.guards.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { openPackage } = require('./package.mts');
const F = require('../../../testUtils/ooxmlFixtures');

const MIB = 1024 * 1024;
const minimal = () => F.zipWithEntries(F.minimalXlsxEntries());

test('a password-protected Office file (CFB with EncryptedPackage) is refused as encrypted', async () => {
    await assert.rejects(openPackage(F.cfbContainer({ encrypted: true })), (err) => {
        assert.equal(err.code, 'encrypted');
        assert.match(err.message, /password/);
        return true;
    });
});

test('another CFB file (an old .doc, .xls or .ppt) is refused as a legacy format', async () => {
    await assert.rejects(openPackage(F.cfbContainer()), { code: 'legacy_format' });
});

test('bytes that are no Office package are refused as not_office', async () => {
    await assert.rejects(openPackage(Buffer.from('just some text')), { code: 'not_office' });
    await assert.rejects(openPackage(Buffer.alloc(0)), { code: 'not_office' });
    await assert.rejects(openPackage(await F.zipWithEntries([['readme.txt', 'hello']])), { code: 'not_office' });
    const entries = F.minimalXlsxEntries().filter(([name]) => name !== '_rels/.rels');
    const noMain = entries.map(([n, d]) => [n, n === '[Content_Types].xml' ? d.split('spreadsheetml.sheet.main+xml').join('spreadsheetml.worksheet+xml') : d]);
    await assert.rejects(openPackage(await F.zipWithEntries(noMain)), { code: 'not_office' });
});

test('an Office package of a kind that is not edited in place is unsupported', async () => {
    const xlsb = F.minimalXlsxEntries().map(([n, d]) => [n, n === '[Content_Types].xml' ? d.split('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml').join('application/vnd.ms-excel.sheet.binary.macroEnabled.main') : d]);
    await assert.rejects(openPackage(await F.zipWithEntries(xlsb)), { code: 'unsupported_format' });
});

test('the main part is found through the officeDocument relationship, in either conformance', async () => {
    const strict = F.minimalXlsxEntries().map(([n, d]) => [n, n === '_rels/.rels' ? d.split('http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument').join('http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument') : d]);
    const pkg = await openPackage(await F.zipWithEntries(strict));
    assert.deepEqual([pkg.format.format, pkg.format.strict], ['xlsx', true]);
    const noRels = F.minimalXlsxEntries().filter(([n]) => n !== '_rels/.rels');
    assert.equal((await openPackage(await F.zipWithEntries(noRels))).format.mainPart, 'xl/workbook.xml');
});

test('a DOCTYPE or ENTITY in any XML part is refused before a parser sees it, in UTF-8 and UTF-16', async () => {
    for (const part of ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', '[Content_Types].xml', 'docProps/core.xml']) {
        await assert.rejects(openPackage(await F.withDoctype(await F.exceljsXlsx(), part)), { code: 'xml_doctype', detail: part }, part);
    }
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>', 'utf16le')]);
    await assert.rejects(openPackage(await F.injectParts(await F.exceljsXlsx(), { set: { 'docProps/core.xml': utf16 } })), { code: 'xml_doctype' });
});

test('an edit cannot bring in a DOCTYPE or malformed XML; an added XML part is checked too', async () => {
    const pkg = await openPackage(await F.exceljsXlsx());
    assert.throws(() => pkg.replaceText('xl/workbook.xml', '<!DOCTYPE w [<!ENTITY a "b">]><workbook>&a;</workbook>'), { code: 'xml_doctype' });
    assert.throws(() => pkg.replaceText('xl/workbook.xml', '<workbook>'), { code: 'malformed_xml' });
    assert.throws(() => pkg.addPart('customXml/a.xml', '<a>', { contentType: 'application/xml' }), { code: 'malformed_xml' });
    assert.deepEqual(pkg.changes(), { touched: [], added: [], removed: [] });
});

test('entry names an Office application could not have written are refused', async () => {
    const base = F.minimalXlsxEntries();
    for (const bad of ['../evil.xml', 'xl/../../evil.xml', 'xl/./a.xml', '/abs.xml', 'xl\\a.xml', 'xl//a.xml', 'xl/a.', '0', 'a\u0001b.xml']) {
        await assert.rejects(openPackage(await F.zipWithEntries([...base, [bad, '<a/>']])), { code: 'unsafe_part_name' }, JSON.stringify(bad));
    }
    await assert.rejects(openPackage(await F.zipWithEntries([...base, ['XL/Workbook.xml', '<a/>']])), { code: 'unsafe_part_name' }, 'two names differing in case');
    const pkg = await openPackage(await minimal());
    for (const bad of ['../x.xml', '/x.xml', 'a\\b.xml', 'a/../b.xml', '']) {
        assert.throws(() => pkg.addPart(bad, '<a/>', { contentType: 'application/xml' }), { code: 'unsafe_part_name' }, JSON.stringify(bad));
    }
});

test('two central-directory entries with one name are refused (the reader would keep only one)', async () => {
    const one = await F.zipWithEntries([...F.minimalXlsxEntries(), ['xl/a.xml', '<a/>'], ['xl/b.xml', '<b/>']]);
    // Rename the last entry to the name of the one before it, in the local and the central header.
    const twin = Buffer.from(one);
    for (let i = twin.indexOf('xl/b.xml'); i >= 0; i = twin.indexOf('xl/b.xml', i + 1)) twin.write('xl/a.xml', i, 'latin1');
    await assert.rejects(openPackage(twin), { code: 'unsafe_part_name' });
});

test('a file over OFFICE_EDIT_MAX_FILE_BYTES is refused before it is read', async () => {
    const buffer = await F.exceljsXlsx();
    await assert.rejects(openPackage(buffer, { limits: { maxFileBytes: 1024 } }), (err) => {
        assert.equal(err.code, 'too_large');
        assert.match(err.message, /larger than the 1 MB/);
        return true;
    });
    assert.ok(await openPackage(buffer, { limits: { maxFileBytes: 0 } }), '0 = unlimited');
});

test('zip bombs: entry count, unpacked total, one part, compression ratio', async () => {
    const zeros = (n) => Buffer.alloc(n, 0x20);
    const big = await F.zipWithEntries([...F.minimalXlsxEntries(), ['xl/big.xml', Buffer.concat([Buffer.from('<a>'), zeros(2 * MIB), Buffer.from('</a>')])]]);
    await assert.rejects(openPackage(big, { limits: { maxTotalBytes: MIB } }), { code: 'package_limits' });
    await assert.rejects(openPackage(big, { limits: { maxPartBytes: MIB } }), { code: 'package_limits' });
    await assert.rejects(openPackage(await minimal(), { limits: { maxEntries: 2 } }), { code: 'package_limits' });
    const ratio = await F.zipWithEntries([...F.minimalXlsxEntries(), ['xl/media/zero.bin', Buffer.alloc(12 * MIB)]]);
    await assert.rejects(openPackage(ratio), { code: 'package_limits' });
    assert.ok(await openPackage(big), 'within the default caps');
});

test('a part that unpacks to more than it declares is cut off: XML at open, binary when read', async () => {
    const zip = new JSZip();
    for (const [name, data] of F.minimalXlsxEntries()) zip.file(name, data, { createFolders: false, compression: 'DEFLATE' });
    zip.file('xl/media/pic.bin', Buffer.alloc(64 * 1024, 1), { createFolders: false, compression: 'DEFLATE' });
    const honest = await zip.generateAsync({ type: 'nodebuffer' });
    const lie = (buffer, name) => {
        const out = Buffer.from(buffer);
        for (let i = out.indexOf(name); i >= 0; i = out.indexOf(name, i + 1)) {
            if (out.readUInt32LE(i - 30) === 0x04034b50) out.writeUInt32LE(10, i - 30 + 22);
            if (out.readUInt32LE(i - 46) === 0x02014b50) out.writeUInt32LE(10, i - 46 + 24);
        }
        return out;
    };
    await assert.rejects(openPackage(lie(honest, 'xl/workbook.xml')), { code: 'package_limits' });
    const pkg = await openPackage(lie(honest, 'xl/media/pic.bin'));
    await assert.rejects(pkg.readBytes('xl/media/pic.bin'), { code: 'package_limits' });
});

test('an XML part that is not well-formed opens (it is passed through) but cannot be parsed', async () => {
    const pkg = await openPackage(await F.injectParts(await minimal(), { set: { 'customXml/item1.xml': '<a><b></a>' } }));
    assert.equal(pkg.readText('customXml/item1.xml'), '<a><b></a>');
    assert.throws(() => pkg.readXml('customXml/item1.xml'), { code: 'malformed_xml', detail: /customXml\/item1\.xml/ });
});
