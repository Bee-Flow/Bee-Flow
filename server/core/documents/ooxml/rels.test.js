'use strict';
/**
 * core/documents/ooxml/rels.mts: relationship parts, target resolution (a target never
 * leaves the package; an external one is reported, never resolved), and adding and
 * removing relationships on a real package.
 *
 * Run: cd server && node --test core/documents/ooxml/rels.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const rels = require('./rels.mts');
const { openPackage } = require('./package.mts');
const { exceljsXlsx, docxLibraryDocx, withExternalRelationship } = require('../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent } = require('../../../testUtils/ooxmlPackageDiff');

test('the rels part of a part, and back', () => {
    assert.equal(rels.relsPartFor(''), '_rels/.rels');
    assert.equal(rels.relsPartFor('xl/workbook.xml'), 'xl/_rels/workbook.xml.rels');
    assert.equal(rels.relsPartFor('top.xml'), '_rels/top.xml.rels');
    assert.equal(rels.sourcePartOf('_rels/.rels'), '');
    assert.equal(rels.sourcePartOf('xl/_rels/workbook.xml.rels'), 'xl/workbook.xml');
    assert.equal(rels.sourcePartOf('_rels/top.xml.rels'), 'top.xml');
    assert.equal(rels.sourcePartOf('xl/workbook.xml'), null);
    assert.equal(rels.sourcePartOf('xl/other/workbook.xml.rels'), null);
});

test('targets resolve relative to the source part, absolute from the package root, with dot segments', () => {
    assert.equal(rels.resolveTarget('xl/workbook.xml', 'worksheets/sheet1.xml'), 'xl/worksheets/sheet1.xml');
    assert.equal(rels.resolveTarget('xl/worksheets/sheet1.xml', '../drawings/./drawing1.xml'), 'xl/drawings/drawing1.xml');
    assert.equal(rels.resolveTarget('xl/workbook.xml', '/docProps/core.xml'), 'docProps/core.xml');
    assert.equal(rels.resolveTarget('', 'word/document.xml'), 'word/document.xml');
    assert.equal(rels.resolveTarget('word/document.xml', 'media/image%201.png'), 'word/media/image%201.png');
});

test('a target that leaves the package or is no plain part name is refused', () => {
    for (const [source, target] of [
        ['xl/workbook.xml', '../../outside.xml'],
        ['', '../x.xml'],
        ['xl/workbook.xml', 'C:/Windows/win.ini'],
        ['xl/workbook.xml', 'file:///etc/passwd'],
        ['xl/workbook.xml', '//server/share/x.xml'],
        ['xl/workbook.xml', '..\\..\\x.xml'],
        ['xl/workbook.xml', 'sheet.xml#frag'],
        ['xl/workbook.xml', 'sheet.xml?q=1'],
        ['xl/workbook.xml', ''],
        ['xl/workbook.xml', 'a//b.xml'],
    ]) {
        assert.throws(() => rels.resolveTarget(source, target), { code: 'unsafe_relationship' }, `${source} -> ${target}`);
    }
});

test('the relative target written for a new link', () => {
    assert.equal(rels.relativeTarget('xl/workbook.xml', 'xl/worksheets/sheet2.xml'), 'worksheets/sheet2.xml');
    assert.equal(rels.relativeTarget('xl/worksheets/sheet1.xml', 'xl/drawings/drawing1.xml'), '../drawings/drawing1.xml');
    assert.equal(rels.relativeTarget('', 'customXml/item1.xml'), 'customXml/item1.xml');
    assert.equal(rels.relativeTarget('word/document.xml', 'docProps/custom.xml'), '../docProps/custom.xml');
    for (const [s, p] of [['xl/workbook.xml', 'xl/worksheets/sheet2.xml'], ['ppt/slides/slide1.xml', 'ppt/media/a.png'], ['a/b/c.xml', 'd.xml']]) {
        assert.equal(rels.resolveTarget(s, rels.relativeTarget(s, p)), p);
    }
});

test('a fresh id is one above the highest rIdN and never taken', () => {
    assert.equal(rels.freshRelationshipId(['rId1', 'rId3', 'rIdVba1', 'custom']), 'rId4');
    assert.equal(rels.freshRelationshipId([]), 'rId1');
});

test('an external relationship is reported with its target and never resolved to a part', async () => {
    const buffer = await withExternalRelationship(await docxLibraryDocx(), 'word/_rels/document.xml.rels', 'file://///intranet/share/evil.docx');
    const pkg = await openPackage(buffer);
    const external = pkg.relationships('word/document.xml').find((r) => r.external);
    assert.ok(external);
    assert.deepEqual([external.id, external.target, external.partName], ['rIdExt1', 'file://///intranet/share/evil.docx', null]);
    assert.throws(() => rels.targetPartOf(external), { code: 'unsafe_relationship' });
    const internal = pkg.relationships('word/document.xml').find((r) => !r.external);
    assert.ok(pkg.hasPart(rels.targetPartOf(internal)));
});

test('an internal relationship that climbs out of the package refuses its rels part', async () => {
    const pkg = await openPackage(await exceljsXlsx());
    const text = pkg.readText('xl/_rels/workbook.xml.rels');
    pkg.replaceText('xl/_rels/workbook.xml.rels', text.replace('</Relationships>', '<Relationship Id="rIdX" Type="t" Target="../../../etc/passwd"/></Relationships>'));
    assert.throws(() => pkg.relationships('xl/workbook.xml'), { code: 'unsafe_relationship' });
});

test('addRelationship splices a new element into the rels part and nothing else changes', async () => {
    const before = await exceljsXlsx();
    const pkg = await openPackage(before);
    const original = pkg.readText('xl/_rels/workbook.xml.rels');
    const id = pkg.addRelationship('xl/workbook.xml', { type: 'urn:test', target: 'xl/extra/thing.xml' });
    assert.equal(id, 'rId' + (Math.max(...pkg.relationships('xl/workbook.xml').filter((r) => r.id !== id).map((r) => Number(r.id.slice(3)))) + 1));
    const added = pkg.relationships('xl/workbook.xml').find((r) => r.id === id);
    assert.deepEqual([added.target, added.partName, added.external], ['extra/thing.xml', 'xl/extra/thing.xml', false]);
    const at = original.lastIndexOf('</Relationships>');
    assertPackageDiff(before, await pkg.toBuffer(), { touched: ['xl/_rels/workbook.xml.rels'], spans: { 'xl/_rels/workbook.xml.rels': [{ start: at, end: at }] } });
    assert.throws(() => pkg.addRelationship('xl/workbook.xml', { type: 't', target: 'x.xml', id }), { code: 'part_exists' });
});

test('an external relationship is written as given; a missing rels part is created with its content type', async () => {
    const before = await exceljsXlsx();
    const pkg = await openPackage(before);
    const id = pkg.addRelationship('xl/worksheets/sheet2.xml', { type: rels.REL_TYPES.hyperlink, target: 'https://example.org/a?b=1&c=2', targetMode: 'External' });
    assert.equal(id, 'rId1');
    const [rel] = pkg.relationships('xl/worksheets/sheet2.xml');
    assert.deepEqual([rel.target, rel.external, rel.partName], ['https://example.org/a?b=1&c=2', true, null]);
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { added: ['xl/worksheets/_rels/sheet2.xml.rels'] });
    await assertPackageConsistent(after);
});

test('removeRelationship removes exactly one element', async () => {
    const before = await exceljsXlsx();
    const pkg = await openPackage(before);
    const ids = pkg.relationships('').map((r) => r.id);
    const victim = pkg.relationships('').find((r) => r.type === rels.REL_TYPES.extendedProperties);
    assert.equal(pkg.removeRelationship('', victim.id), true);
    assert.equal(pkg.removeRelationship('', victim.id), false);
    assert.equal(pkg.removeRelationship('xl/none.xml', 'rId1'), false);
    assert.deepEqual(pkg.relationships('').map((r) => r.id), ids.filter((i) => i !== victim.id));
    assertPackageDiff(before, await pkg.toBuffer(), { touched: ['_rels/.rels'], spans: { '_rels/.rels': [victim.element.span] } });
});
