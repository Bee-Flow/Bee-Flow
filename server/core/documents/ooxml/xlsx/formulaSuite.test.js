'use strict';
/**
 * Opt-in: the formula results an office edit stores (./cachedResults.mts) equal what a real
 * office suite computes. Each edited workbook goes through LibreOffice twice: once as it is,
 * and once with every stored formula result removed, which makes LibreOffice compute every
 * formula itself; each result the edit stored must equal LibreOffice's own. Checked on the
 * quarterly overview after the user-test edits, after editing an input cell of it, and on a
 * workbook with the functions the product computes.
 *
 * Run: cd server && OOXML_OFFICE_SUITE_TEST=1 OFFICE_TEST_SOFFICE=/path/to/soffice \
 *        node --test core/documents/ooxml/xlsx/formulaSuite.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ExcelJS = require('exceljs');
const { openPackage } = require('../package.mts');
const { applyXlsxEdits } = require('./edit.mts');
const { attributeValue, walkXml } = require('../xmlSpans.mts');
const { quarterXlsx } = require('../../../../testUtils/ooxmlXlsxQuarterFixture');

const SOFFICE = process.env.OFFICE_TEST_SOFFICE && fs.existsSync(process.env.OFFICE_TEST_SOFFICE) ? process.env.OFFICE_TEST_SOFFICE : null;
const skip = process.env.OOXML_OFFICE_SUITE_TEST === '1' && SOFFICE ? false : 'opt-in: set OOXML_OFFICE_SUITE_TEST=1 and OFFICE_TEST_SOFFICE';
const work = skip ? '' : fs.mkdtempSync(path.join(os.tmpdir(), 'xlsx-calc-'));
let runs = 0;

test.after(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true });
});

function throughLibreOffice(buffer) {
    runs += 1;
    const dir = path.join(work, `run${runs}`);
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    const input = path.join(dir, 'in.xlsx');
    fs.writeFileSync(input, buffer);
    execFileSync(SOFFICE, [`-env:UserInstallation=file://${path.join(work, 'profile')}`, '--headless', '--convert-to', 'xlsx', '--outdir', path.join(dir, 'out'), input], { timeout: 120_000, stdio: 'pipe' });
    return fs.readFileSync(path.join(dir, 'out', 'in.xlsx'));
}

/** The workbook with every stored formula result (and the type that described it) removed. */
async function withoutResults(buffer) {
    const pkg = await openPackage(buffer);
    for (const part of pkg.partNames().filter((p) => p.startsWith('xl/worksheets/') && p.endsWith('.xml'))) {
        const text = pkg.readText(part);
        const cuts = [];
        let cell = null;
        walkXml(text, {
            open: (el) => { if (el.depth === 3 && el.local === 'c') cell = { el, f: false, v: null }; },
            close: (el) => {
                if (!cell) return;
                if (el.depth === 4 && el.local === 'f') cell.f = true;
                if (el.depth === 4 && el.local === 'v') cell.v = el.span;
                if (el.depth !== 3) return;
                if (cell.f && cell.v) {
                    cuts.push(cell.v);
                    const t = cell.el.attributes.find((a) => a.name === 't');
                    if (t && ['str', 'b', 'e', 'n'].includes(attributeValue(cell.el, 't'))) cuts.push({ start: t.span.start - 1, end: t.span.end });
                }
                cell = null;
            },
        });
        let out = text;
        for (const cut of cuts.sort((a, b) => b.start - a.start)) out = out.slice(0, cut.start) + out.slice(cut.end);
        pkg.replaceText(part, out);
    }
    return pkg.toBuffer();
}

/** Every formula cell with a stored result: "Sheet!A1" -> value. */
function storedResults(buffer) {
    const XLSX = require('@e965/xlsx');
    const wb = XLSX.read(buffer, { type: 'buffer', cellFormula: true });
    const out = {};
    for (const name of wb.SheetNames) {
        for (const [address, cell] of Object.entries(wb.Sheets[name])) {
            if (!address.startsWith('!') && cell.f !== undefined && cell.v !== undefined) out[`${name}!${address}`] = cell.v;
        }
    }
    return out;
}

/** Each result the edit stored equals the one LibreOffice computes from the same workbook without stored results; the count compared. */
async function assertSuiteAgrees(edited) {
    const ours = storedResults(edited);
    const suite = storedResults(throughLibreOffice(await withoutResults(edited)));
    assert.ok(Object.keys(ours).length > 0, 'the edit stored results');
    for (const [key, value] of Object.entries(ours)) {
        assert.ok(key in suite, `${key}: LibreOffice has no result`);
        if (typeof value === 'number') assert.ok(Math.abs(value - suite[key]) <= 1e-9 * Math.max(1, Math.abs(value)), `${key}: ours ${value}, LibreOffice ${suite[key]}`);
        else assert.equal(value, suite[key], key);
    }
    return Object.keys(ours).length;
}

async function edit(buffer, operations) {
    const pkg = await openPackage(buffer);
    const out = applyXlsxEdits(pkg, { operations });
    assert.equal(out.result.ok, true, JSON.stringify(out.result));
    return pkg.toBuffer();
}

function userTestEdits() {
    const cells = {};
    for (let r = 2; r <= 41; r += 1) Object.assign(cells, { [`F${r}`]: { formula: `=E${r}*0.21` }, [`G${r}`]: { formula: `=E${r}+F${r}` } });
    for (const c of ['E', 'F', 'G']) cells[`${c}42`] = { formula: `=SUM(${c}2:${c}41)` };
    return [
        { op: 'format_range', sheet: 'Q3', range: 'E2:G42', numberFormat: '"€ "#,##0.00' },
        { op: 'freeze_panes', sheet: 'Q3', rows: 1 },
        { op: 'add_conditional_format', sheet: 'Q3', range: 'G2:G41', kind: 'cellIs', operator: 'greaterThan', value: 2000 },
        { op: 'set_cells', sheet: 'Q3', cells, replaceFormula: true },
    ];
}

test('the quarterly overview: every stored result equals LibreOffice\'s, also after an input cell changed', { skip }, async (t) => {
    const first = await edit(await quarterXlsx(), userTestEdits());
    t.diagnostic(`after the user-test edits: ${await assertSuiteAgrees(first)} results compared`);
    const second = await edit(first, [{ op: 'set_cells', sheet: 'Q3', cells: { E3: 1000, E7: 2500.5 } }]);
    assert.equal(storedResults(second)['Q3!G3'], 1210);
    t.diagnostic(`after editing two input cells: ${await assertSuiteAgrees(second)} results compared`);
});

async function functionsBook() {
    const wb = new ExcelJS.Workbook();
    const data = wb.addWorksheet('Data');
    [['Item', 'Region', 'Qty', 'Price'], ['Pens', 'North', 3, 1.5], ['Tape', 'South', 4, 2.25], ['Glue', 'North', 2, -3.456], ['Clips', 'East', 12, 0.5]]
        .forEach((r, i) => { data.getRow(i + 1).values = r; });
    wb.addWorksheet('Q1 data').getCell('A1').value = 21;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('the functions the product computes agree with LibreOffice', { skip }, async (t) => {
    const formulas = [
        'C2*D2+10%', 'SUM(C2:C5)', 'AVERAGE(D2:D5)', 'MIN(D2:D5)', 'MAX(D2:D5)', 'COUNT(C2:C5)', 'COUNTA(A2:A5)', 'ROUND(D4,2)', 'ROUNDUP(D4,1)',
        'ROUNDDOWN(D4,1)', 'ABS(D4)', 'IF(C2>2,"many","few")', 'AND(C2>1,C3>1)', 'OR(C2>5,C3>5)', 'SUMIF(B2:B5,"North",C2:C5)', 'COUNTIF(B2:B5,"North")',
        'VLOOKUP("Tape",A2:D5,4,FALSE)', 'A2&" x "&C2', '\'Q1 data\'!A1*2', 'SUM(C:C)', 'IFERROR(1/0,-1)', 'C3/C2',
    ];
    const cells = Object.fromEntries(formulas.map((f, i) => [`F${i + 1}`, { formula: `=${f}` }]));
    const edited = await edit(await functionsBook(), [{ op: 'set_cells', sheet: 'Data', cells }, { op: 'set_cells', sheet: 'Data', cells: { C3: 5 } }]);
    t.diagnostic(`${await assertSuiteAgrees(edited)} results compared`);
});
