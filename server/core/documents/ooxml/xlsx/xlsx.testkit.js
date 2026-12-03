'use strict';
/**
 * Test set-up shared by the tests of core/documents/ooxml/xlsx/.
 *
 *   workbookIssues(buffer)        what would make Excel offer to repair the workbook, as
 *                                 sentences: rows or cells out of order, a cell in the wrong
 *                                 row, a style index or a font/fill/border/number format that
 *                                 does not exist, shared-string counts that do not add up or
 *                                 an index past the end, a table header that differs from its
 *                                 cell, a calcChain entry for a cell without a formula, plus the
 *                                 package checks of testUtils/ooxmlPackageDiff (relationships,
 *                                 content types)
 *   editAndCheck(before, operations, options)
 *                                 applies the operations, then asserts: the edit succeeded, only
 *                                 the parts the package reports changed differ (byte-identical
 *                                 otherwise), touched parts differ only inside the spans the edit
 *                                 spliced, `expect` (touched / added / removed) when given, and
 *                                 no workbook issue the original did not have
 *   editRefused(before, operations)   the first refusal ({ i?, message }), after asserting nothing changed
 *   reopen(buffer)                { exceljs, sheetjs } workbooks read back by both libraries
 *   fixtures                      the builders of testUtils/ooxmlFixtures.js and ooxmlXlsxFixtures.js
 */
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { applyXlsxEdits } = require('./edit.mts');
const { XlsxDraft } = require('./draft.mts');
const { readWorkbook } = require('./workbook.mts');
const { readSharedStrings } = require('./sharedStrings.mts');
const { StylesBook } = require('./styles.mts');
const { sheetTables } = require('./tables.mts');
const { scanSheet } = require('./sheetScan.mts');
const { cellText } = require('./cellRead.mts');
const { parseCell } = require('./cellRef.mts');
const { BUILTIN_NUMBER_FORMATS } = require('./numFmt.mts');
const { attributeValue, childElements, firstChild, walkXml } = require('../xmlSpans.mts');
const { assertPackageDiff, packageIssues } = require('../../../../testUtils/ooxmlPackageDiff');

function orderIssues(source, sheet, ctx) {
    const issues = [];
    let lastRow = 0;
    let lastCol = 0;
    let row = 0;
    walkXml(source, {
        open: (el) => {
            if (el.local === 'row' && el.depth === 2) {
                row = Number(attributeValue(el, 'r') ?? lastRow + 1);
                if (row <= lastRow) issues.push(`${sheet}: row ${row} comes after row ${lastRow}`);
                lastRow = row;
                lastCol = 0;
            }
            if (el.local !== 'c' || el.depth !== 3) return;
            const ref = parseCell(attributeValue(el, 'r') ?? '');
            const col = ref ? ref.col : lastCol + 1;
            if (ref && ref.row !== row) issues.push(`${sheet}: cell ${attributeValue(el, 'r')} sits in row ${row}`);
            if (col <= lastCol) issues.push(`${sheet}: cell ${attributeValue(el, 'r')} is out of column order`);
            lastCol = col;
            const s = Number(attributeValue(el, 's') ?? 0);
            if (s >= ctx.xfCount) issues.push(`${sheet}: cell ${attributeValue(el, 'r')} names style ${s} of ${ctx.xfCount}`);
            if (attributeValue(el, 't') === 's') ctx.sharedRefs.push(`${sheet}!${attributeValue(el, 'r')}`);
            if (ref) ctx.cells.set(`${ctx.index}!${attributeValue(el, 'r')}`, el);
        },
        node: (n) => {
            if (n.kind === 'text' && n.parent?.local === 'v' && n.parent.parent && attributeValue(n.parent.parent, 't') === 's') ctx.sharedIndexes.push(Number(n.text));
        },
        close: (el) => {
            if (el.local === 'f' && el.parent?.local === 'c') ctx.formulaCells.add(`${ctx.index}!${attributeValue(el.parent, 'r')}`);
        },
    });
    return issues;
}

function styleIssues(book) {
    if (!book) return [];
    const issues = [];
    const counts = { fontId: book.count('font'), fillId: book.count('fill'), borderId: book.count('border') };
    const numFmts = firstChild(book.root, 'numFmts');
    const declared = new Set((numFmts ? childElements(numFmts, 'numFmt') : []).map((el) => Number(attributeValue(el, 'numFmtId'))));
    book.entries('xf').forEach((xf, i) => {
        for (const [attr, count] of Object.entries(counts)) {
            if (Number(attributeValue(xf, attr) ?? 0) >= count) issues.push(`cell format ${i}: ${attr} past the end`);
        }
        const id = Number(attributeValue(xf, 'numFmtId') ?? 0);
        if (id >= 164 && !declared.has(id)) issues.push(`cell format ${i}: number format ${id} is not declared`);
        if (id < 164 && !(id in BUILTIN_NUMBER_FORMATS) && !declared.has(id) && id > 49) issues.push(`cell format ${i}: number format ${id} unknown`);
    });
    for (const container of ['numFmts', 'fonts', 'fills', 'borders', 'cellXfs']) {
        const el = firstChild(book.root, container);
        const count = el ? attributeValue(el, 'count') : undefined;
        if (el && count !== undefined && Number(count) !== childElements(el).length) issues.push(`${container} count ${count} but ${childElements(el).length} entries`);
    }
    return issues;
}

function sharedStringIssues(draft, wb, ctx) {
    if (!wb.sharedStringsPart || !draft.hasPart(wb.sharedStringsPart)) return ctx.sharedRefs.length ? ['shared string cells without a shared strings part'] : [];
    const text = draft.text(wb.sharedStringsPart);
    const { items } = readSharedStrings(text);
    const root = draft.xml(wb.sharedStringsPart).root;
    const issues = [];
    const unique = attributeValue(root, 'uniqueCount');
    const count = attributeValue(root, 'count');
    if (unique !== undefined && Number(unique) !== items.length) issues.push(`sst uniqueCount ${unique} but ${items.length} entries`);
    if (count !== undefined && Number(count) !== ctx.sharedRefs.length) issues.push(`sst count ${count} but ${ctx.sharedRefs.length} cells use it`);
    for (const i of ctx.sharedIndexes) if (i >= items.length) issues.push(`a cell names shared string ${i} of ${items.length}`);
    return { issues, items };
}

function tableIssues(draft, wb, items) {
    const issues = [];
    for (const s of wb.sheets) {
        if (!s.part || !draft.hasPart(s.part)) continue;
        for (const t of sheetTables(draft, s.part)) {
            if (t.columns.length !== t.ref.right - t.ref.left + 1) issues.push(`table ${t.name}: ${t.columns.length} columns for a range ${t.ref.right - t.ref.left + 1} wide`);
            if (t.headerRows === 0) continue;
            const scan = scanSheet(draft.text(s.part), { wantRow: (r) => r === t.ref.top });
            const env = { stringAt: (i) => items[i], styles: null, date1904: false, shared: scan.shared };
            t.columns.forEach((c, k) => {
                const cell = scan.rows.get(t.ref.top)?.cells.find((x) => x.col === t.ref.left + k);
                if (cellText(cell, env) !== c.name) issues.push(`table ${t.name}: header "${cellText(cell, env)}" but column "${c.name}"`);
            });
        }
    }
    return issues;
}

function calcChainIssues(draft, wb, ctx) {
    if (!wb.calcChainPart || !draft.hasPart(wb.calcChainPart)) return [];
    const issues = [];
    let sheet = 1;
    for (const el of childElements(draft.xml(wb.calcChainPart).root, 'c')) {
        sheet = Number(attributeValue(el, 'i') ?? sheet);
        const key = `${sheet - 1}!${attributeValue(el, 'r')}`;
        if (!ctx.formulaCells.has(key)) issues.push(`calcChain lists ${key} which has no formula`);
    }
    return issues;
}

async function workbookIssues(buffer) {
    const pkg = await openPackage(buffer);
    const draft = new XlsxDraft(pkg);
    const wb = readWorkbook(draft);
    const book = wb.stylesPart && draft.hasPart(wb.stylesPart) ? new StylesBook(draft, wb.stylesPart) : null;
    const ctx = { xfCount: book ? book.count('xf') : 1, sharedRefs: [], sharedIndexes: [], formulaCells: new Set(), cells: new Map(), index: 0 };
    const issues = [...styleIssues(book)];
    for (const s of wb.sheets) {
        if (s.kind !== 'worksheet' || !s.part || !draft.hasPart(s.part)) continue;
        ctx.index = s.index;
        issues.push(...orderIssues(draft.text(s.part), s.name, ctx));
    }
    const strings = sharedStringIssues(draft, wb, ctx);
    const items = Array.isArray(strings) ? [] : strings.items;
    issues.push(...(Array.isArray(strings) ? strings : strings.issues), ...tableIssues(draft, wb, items), ...calcChainIssues(draft, wb, ctx));
    return [...issues, ...await packageIssues(buffer)];
}

async function assertNoNewIssues(after, before) {
    const known = new Set(await workbookIssues(before));
    assert.deepEqual((await workbookIssues(after)).filter((i) => !known.has(i)), []);
}

/**
 * @param {Buffer} before
 * @param {unknown[]} operations
 * @param {{ expect?: { touched?: string[], added?: string[], removed?: string[] }, acknowledge?: string[] }} [options]
 */
async function editAndCheck(before, operations, options = {}) {
    const pkg = await openPackage(before);
    const out = applyXlsxEdits(pkg, { operations, acknowledge: options.acknowledge });
    assert.equal(out.result.ok, true, JSON.stringify(out.result));
    const after = await pkg.toBuffer();
    const changes = pkg.changes();
    if (options.expect) {
        for (const key of ['touched', 'added', 'removed']) assert.deepEqual([...changes[key]].sort(), [...(options.expect[key] ?? [])].sort(), key);
    }
    const spans = Object.fromEntries(Object.entries(out.spans).filter(([part]) => changes.touched.includes(part)));
    assertPackageDiff(before, after, { ...changes, spans });
    await assertNoNewIssues(after, before);
    return { after, result: out.result, changes };
}

async function editRefused(before, operations, options = {}) {
    const pkg = await openPackage(before);
    const out = applyXlsxEdits(pkg, { operations, acknowledge: options.acknowledge });
    assert.equal(out.result.ok, false, 'the edit was expected to be refused');
    assert.equal(out.changed, false);
    assert.deepEqual(pkg.changes(), { touched: [], added: [], removed: [] });
    return out.result.errors[0];
}

/** Both libraries read the workbook back; exceljs is skipped (null) with `sheetjsOnly` (it cannot read prefixed sheets). */
async function reopen(buffer, { sheetjsOnly = false } = {}) {
    const XLSX = require('@e965/xlsx');
    const sheetjs = XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellNF: true, cellStyles: true });
    if (sheetjsOnly) return { exceljs: null, sheetjs };
    const ExcelJS = require('exceljs');
    const exceljs = new ExcelJS.Workbook();
    await exceljs.xlsx.load(buffer);
    return { exceljs, sheetjs };
}

const fixtures = { ...require('../../../../testUtils/ooxmlFixtures'), ...require('../../../../testUtils/ooxmlXlsxFixtures') };

module.exports = { workbookIssues, editAndCheck, editRefused, reopen, fixtures };
