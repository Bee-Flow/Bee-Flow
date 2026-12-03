// @typecheck
/**
 * office_inspect view "compare" (./officeCompareView.mts, ../core/documents/ooxml/xlsx/compareValues.mts): "are the
 * totals still the same as before you started?" is answered against version 1, the person's original, not against the
 * version before; a workbook whose formulas all kept their results says so in one line.
 *
 * Run: cd server && node --test integrations/officeCompareView.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { officeKit } = require('../testUtils/officeToolKit');

/** Three amounts with VAT and a total, the stored results exact. */
async function amounts() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow(['Item', 'Amount', 'VAT', 'Total']);
    [100, 200, 300].forEach((n, i) => {
        const r = i + 2;
        ws.getRow(r).values = [`Item ${r - 1}`, n, { formula: `B${r}*0.21`, result: n * 0.21 }, { formula: `B${r}+C${r}`, result: n * 1.21 }];
    });
    ws.getRow(5).values = ['Total', { formula: 'SUM(B2:B4)', result: 600 }, { formula: 'SUM(C2:C4)', result: 126 }, { formula: 'SUM(D2:D4)', result: 726 }];
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('replay: after two changes, "are the totals the same as before you started" is compared with the original', async () => {
    const kit = officeKit();
    const upload = kit.upload('Kwartaal.xlsx', await amounts());
    const first = kit.turn([{ role: 'user', attachments: [upload] }]);
    const styled = /** @type {any} */ (await kit.edit(first, { operations: [{ op: 'format_range', sheet: 'Data', range: 'A1:D1', bold: true }] }));
    assert.equal(styled.error, undefined, styled.error);
    const second = kit.nextTurn(first);
    const sameTotals = /** @type {any} */ (await kit.inspect(second, { view: 'compare', against: 'original' }));
    assert.equal(sameTotals.text, 'compare Kwartaal.xlsx v2 with v1 (the person\'s original)\nvalues: none changed\nformula results: 9 the same, none changed');

    const changed = /** @type {any} */ (await kit.edit(second, { operations: [{ op: 'set_cells', sheet: 'Data', cells: { B3: 250 } }] }));
    assert.equal(changed.version, 3);
    const third = kit.nextTurn(second);
    const out = /** @type {any} */ (await kit.inspect(third, { view: 'compare' }));
    assert.equal(out.text, [
        'compare Kwartaal.xlsx v3 with v1 (the person\'s original)',
        'values: 1 cell changed: Data!B3 200 → 250',
        'formula results: 4 the same, 5 changed: Data!C3 42 → 52.5; Data!D3 242 → 302.5; Data!B5 600 → 650; Data!C5 126 → 136.5; Data!D5 726 → 786.5',
    ].join('\n'));
    const before = /** @type {any} */ (await kit.inspect(third, { view: 'compare', against: 2 }));
    assert.ok(before.text.startsWith('compare Kwartaal.xlsx v3 with v2\n'), before.text);
    assert.match(String((/** @type {any} */ (await kit.inspect(third, { view: 'compare', against: 7 }))).error), /has no version 7/);
});

test('compare is for workbooks', async () => {
    const kit = officeKit();
    const F = require('../testUtils/ooxmlFixtures');
    const turn = kit.turn([{ role: 'user', attachments: [kit.upload('Brief.docx', await F.richDocx())] }]);
    assert.match(String((/** @type {any} */ (await kit.inspect(turn, { view: 'compare' }))).error), /^The compare view is for Excel workbooks/);
});
