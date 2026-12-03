'use strict';
/**
 * core/documents/ooxml/xmlOrder.mts: the schema-order tables, inserting a child at its place,
 * and finding children out of order.
 *
 * Run: cd server && node --test core/documents/ooxml/xmlOrder.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const order = require('./xmlOrder.mts');
const xlsxOrder = require('./xlsx/xmlOrder.mts');
const { applySplices, parseXml } = require('./xmlSpans.mts');

const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

test('every table names its parents and children by known namespaces, with a table per parent', () => {
    const seen = new Set();
    for (const table of order.SCHEMA_ORDERS) {
        for (const parent of table.parents) {
            assert.ok(!seen.has(parent), `${parent} has two tables`);
            seen.add(parent);
            const q = order.splitName(parent);
            assert.equal(order.orderFor(q), table);
        }
        assert.ok(table.ranks.size > 0);
    }
    for (const name of ['p:spPr', 'a:rPr', 'a:pPr', 'a:bodyPr', 'p:cSld', 'p:bgPr', 'a:ln', 'p:pic', 'p:sp', 'a:blipFill', 'w:rPr', 'w:pPr', 'w:sectPr', 'w:tblPr']) {
        assert.ok(seen.has(name), `no table for ${name}`);
    }
});

test('ranks and choices: the fill members share a rank and are one exclusive choice', () => {
    const spPr = order.orderFor(order.splitName('p:spPr'));
    const rank = (name) => order.rankOf(spPr, order.splitName(name).uri, order.splitName(name).local);
    assert.ok(rank('a:xfrm') < rank('a:prstGeom'));
    assert.equal(rank('a:prstGeom'), rank('a:custGeom'));
    assert.ok(rank('a:prstGeom') < rank('a:solidFill'));
    assert.equal(rank('a:noFill'), rank('a:blipFill'));
    assert.ok(rank('a:solidFill') < rank('a:ln') && rank('a:ln') < rank('a:effectLst') && rank('a:effectLst') < rank('a:extLst'));
    assert.equal(rank('p:txBody'), -1);
    const q = order.splitName('a:solidFill');
    assert.deepEqual(order.choiceOf(spPr, q.uri, q.local), ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill']);
    const sectPr = order.orderFor(order.splitName('w:sectPr'));
    const header = order.splitName('w:headerReference');
    assert.equal(order.choiceOf(sectPr, header.uri, header.local), undefined, 'header and footer references repeat, they are no choice');
});

test('insertInSchemaOrder puts a child before the first sibling that must follow it, whatever the prefix', () => {
    const source = `<d:spPr xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/main"><d:prstGeom prst="rect"/><d:ln/></d:spPr>`;
    const root = parseXml(source).root;
    const uri = 'http://schemas.openxmlformats.org/drawingml/2006/main';
    assert.equal(applySplices(source, [order.insertInSchemaOrder(source, root, { uri, local: 'xfrm' }, '<d:xfrm/>')]),
        source.replace('<d:prstGeom', '<d:xfrm/><d:prstGeom'));
    assert.equal(applySplices(source, [order.insertInSchemaOrder(source, root, { uri, local: 'solidFill' }, '<d:solidFill/>')]),
        source.replace('<d:ln/>', '<d:solidFill/><d:ln/>'));
    assert.equal(applySplices(source, [order.insertInSchemaOrder(source, root, { uri, local: 'extLst' }, '<d:extLst/>')]),
        source.replace('</d:spPr>', '<d:extLst/></d:spPr>'));
    assert.throws(() => order.insertInSchemaOrder(source, root, { uri, local: 'bodyPr' }, '<d:bodyPr/>'), /not a child/);
});

test('orderIssues names each child that follows a sibling the schema puts after it, with the path to it', () => {
    const good = `<p:sld ${P} ${A}><p:cSld><p:spTree><p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></a:xfrm><a:noFill/><a:ln/></p:spPr></p:sp></p:spTree></p:cSld></p:sld>`;
    assert.deepEqual(order.orderIssues(parseXml(good).root), []);
    const swapped = good.replace('<a:noFill/><a:ln/>', '<a:ln/><a:noFill/>').replace('<a:off x="0" y="0"/><a:ext cx="1" cy="1"/>', '<a:ext cx="1" cy="1"/><a:off x="0" y="0"/>');
    assert.deepEqual(order.orderIssues(parseXml(swapped).root), [
        { path: 'p:sld/p:cSld/p:spTree/p:sp/p:spPr', early: 'a:noFill', late: 'a:ln' },
        { path: 'p:sld/p:cSld/p:spTree/p:sp/p:spPr/a:xfrm', early: 'a:off', late: 'a:ext' },
    ]);
});

test('Word tables: run and paragraph properties, sections with mixed header and footer references', () => {
    const ok = `<w:p ${W}><w:pPr><w:pStyle w:val="Title"/><w:spacing w:after="0"/><w:jc w:val="center"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:pPr></w:p>`;
    assert.deepEqual(order.orderIssues(parseXml(ok).root), []);
    const bad = `<w:r ${W}><w:rPr><w:sz w:val="28"/><w:b/><w:color w:val="FF0000"/></w:rPr></w:r>`;
    assert.deepEqual(order.orderIssues(parseXml(bad).root).map((x) => `${x.early}<${x.late}`), ['w:b<w:sz', 'w:color<w:sz']);
    const section = `<w:sectPr ${W}><w:footerReference w:type="default"/><w:headerReference w:type="first"/><w:pgSz w:w="1"/><w:pgMar w:top="1"/><w:titlePg/></w:sectPr>`;
    assert.deepEqual(order.orderIssues(parseXml(section).root), []);
});

test('the SpreadsheetML file keeps its lists and its insertInOrder', () => {
    assert.equal(xlsxOrder.insertInOrder, order.insertInOrder);
    assert.ok(xlsxOrder.WORKSHEET_ORDER.indexOf('cols') < xlsxOrder.WORKSHEET_ORDER.indexOf('sheetData'));
    const tables = order.tablesByParent(xlsxOrder.XLSX_ORDERS);
    const ws = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/><cols/></worksheet>';
    assert.deepEqual(order.orderIssues(parseXml(ws).root, tables), [{ path: 'worksheet', early: 'cols', late: 'sheetData' }]);
});
