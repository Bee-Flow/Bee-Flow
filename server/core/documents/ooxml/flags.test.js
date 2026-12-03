'use strict';
/**
 * core/documents/ooxml/flags.mts: the facts line of an Office file (macros, signatures, protection,
 * track revisions, comments, hidden content, external links, embedded objects) from the package parts.
 *
 * Run: cd server && node --test core/documents/ooxml/flags.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const worker = require('./worker.mts');
const F = require('../../../testUtils/ooxmlFixtures');
const MF = require('../../../testUtils/ooxmlMetaFixtures');

async function flagsOf(buffer) {
    const out = await worker.runOoxmlJobInProcess({ handler: 'meta.inspect', buffer, args: { images: false } });
    assert.equal(out.output, null);
    return out.result.flags;
}

test('a plain workbook, document and deck: format and no special facts', async () => {
    for (const [name, make, format, family] of [['xlsx', F.exceljsXlsx, 'xlsx', 'spreadsheet'], ['docx', F.docxLibraryDocx, 'docx', 'document'], ['pptx', F.pptxgenjsPptx, 'pptx', 'presentation']]) {
        const flags = await flagsOf(await make());
        assert.deepEqual([flags.format, flags.family, flags.template], [format, family, false], name);
        assert.deepEqual([flags.macros.present, flags.signed, flags.trackRevisionsOn, flags.protection.documentRestriction, flags.external.total], [false, false, false, null, 0], name);
    }
});

test('macros: the project part is found in all three formats and reported as kept, never read', async () => {
    for (const [format, make] of [['xlsx', F.exceljsXlsx], ['docx', F.docxLibraryDocx], ['pptx', F.pptxgenjsPptx]]) {
        const flags = await flagsOf(await F.withMacros(await make(), format));
        assert.equal(flags.macros.present, true, format);
        assert.deepEqual(flags.macros.parts, [`${{ xlsx: 'xl', docx: 'word', pptx: 'ppt' }[format]}/vbaProject.bin`]);
        assert.deepEqual([flags.macros.formatAllowsMacros, flags.macros.signed, flags.format], [true, false, `${format.slice(0, -1)}m`]);
    }
});

test('a signed VBA project and a package signature are told apart', async () => {
    const vba = await flagsOf(await MF.withVbaSignature(await F.withMacros(await F.exceljsXlsx(), 'xlsx'), 'xlsx'));
    assert.deepEqual([vba.macros.present, vba.macros.signed, vba.signed], [true, true, false]);
    const signed = await flagsOf(await F.withSignature(await F.exceljsXlsx()));
    assert.deepEqual([signed.signed, signed.signatureParts, signed.macros.present], [true, ['_xmlsignatures/origin.sigs', '_xmlsignatures/sig1.xml'], false]);
});

test('protection: locked structure, a protected sheet, hidden sheets, very hidden sheets, hidden rows and columns', async () => {
    const flags = await flagsOf(await MF.xlsxWithFlags());
    assert.equal(flags.protection.workbookStructureLocked, true);
    assert.deepEqual(flags.protection.protectedSheets, ['Locked']);
    assert.deepEqual(flags.hidden.sheets, [{ name: 'Deep', state: 'veryHidden' }]);
    assert.deepEqual([flags.hidden.sheetsWithHiddenRows, flags.hidden.sheetsWithHiddenColumns], [['Locked'], ['Locked']]);
    const plain = await flagsOf(await F.exceljsXlsx());
    assert.deepEqual(plain.hidden.sheets, [{ name: 'Hidden', state: 'hidden' }]);
    assert.deepEqual([plain.protection.workbookStructureLocked, plain.protection.protectedSheets, plain.hidden.sheetsWithHiddenRows], [false, [], []]);
});

test('word: track revisions on, comments and tracked changes counted, an enforced editing restriction', async () => {
    const flags = await flagsOf(await MF.docxWithPeople());
    assert.equal(flags.trackRevisionsOn, true);
    assert.deepEqual([flags.comments, flags.trackedChanges], [{ present: true, count: 2 }, { present: true, count: 3 }]);
    const off = await flagsOf(await F.docxLibraryDocx());
    assert.equal(off.trackRevisionsOn, false);
    const restricted = await MF.changePart(await F.docxLibraryDocx(), 'word/settings.xml', (xml) => {
        const at = xml.indexOf('</w:settings>');
        return xml.slice(0, at) + '<w:documentProtection w:edit="forms" w:enforcement="1"/>' + xml.slice(at);
    });
    assert.equal((await flagsOf(restricted)).protection.documentRestriction, 'forms');
    const notEnforced = await MF.changePart(await F.docxLibraryDocx(), 'word/settings.xml', (xml) => {
        const at = xml.indexOf('</w:settings>');
        return xml.slice(0, at) + '<w:documentProtection w:edit="forms" w:enforcement="0"/>' + xml.slice(at);
    });
    assert.equal((await flagsOf(notEnforced)).protection.documentRestriction, null);
});

test('comments in a workbook and a deck without comments', async () => {
    assert.deepEqual((await flagsOf(await MF.xlsxWithPeople())).comments, { present: true, count: 2 });
    assert.deepEqual((await flagsOf(await F.pptxgenjsPptx())).comments, { present: false, count: 0 });
});

test('hidden slides are numbered in presentation order', async () => {
    assert.deepEqual((await flagsOf(await MF.pptxWithPeople())).hidden.slides, [2]);
    assert.deepEqual((await flagsOf(await F.pptxgenjsPptx())).hidden.slides, []);
});

test('external targets are listed as written and never followed; linked workbooks are counted', async () => {
    const withLink = await F.withExternalRelationship(await F.exceljsXlsx(), 'xl/worksheets/_rels/sheet1.xml.rels', 'https://tracker.example.invalid/pixel?id=1&x=2');
    const flags = await flagsOf(await MF.withExternalWorkbookLink(withLink));
    assert.equal(flags.external.total, 2);
    assert.deepEqual(flags.external.targets.map((t) => [t.source, t.kind, t.target]).sort(), [
        ['xl/externalLinks/externalLink1.xml', 'externalLinkPath', 'file:///\\\\fileserver.example.invalid\\share\\budget.xlsx'],
        ['xl/worksheets/sheet1.xml', 'hyperlink', 'https://tracker.example.invalid/pixel?id=1&x=2'],
    ]);
    assert.equal(flags.external.linkedWorkbooks, 1);
});

test('embedded objects: OLE, embedded files and their size', async () => {
    const buffer = await MF.withEmbedded(await MF.withEmbedded(await F.exceljsXlsx(), 'xl/embeddings/oleObject1.bin', Buffer.alloc(300, 1)), 'xl/embeddings/Workbook1.xlsx', Buffer.alloc(40, 2));
    const flags = await flagsOf(buffer);
    assert.deepEqual(flags.embedded, [{ part: 'xl/embeddings/oleObject1.bin', kind: 'ole', size: 300 }, { part: 'xl/embeddings/Workbook1.xlsx', kind: 'package', size: 40 }]);
});

test('the sensitivity label and whether the file names people at all', async () => {
    const labelled = await flagsOf(await MF.docxWithPeople());
    assert.deepEqual([labelled.sensitivityLabels, labelled.personalMetadata], [['Confidential'], true]);
    const empty = await MF.withDocProps(await F.zipWithEntries(F.minimalXlsxEntries()), { core: { title: 'Only a title' } });
    assert.deepEqual([(await flagsOf(empty)).personalMetadata, (await flagsOf(empty)).sensitivityLabels], [false, []]);
});

test('an encrypted file is refused before any of this', async () => {
    await assert.rejects(worker.runOoxmlJobInProcess({ handler: 'meta.inspect', buffer: F.cfbContainer({ encrypted: true }) }), { code: 'encrypted' });
});
