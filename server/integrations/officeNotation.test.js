// @typecheck
/**
 * Numbers the model quotes after an Excel edit are in the person's notation (integrations/officeNotation.mts), so it
 * does not put "43359.1" next to the panel's "43.359,10" (G11).
 *
 * Run: cd server && node --test integrations/officeNotation.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { localCellLines, personLanguage } = require('./officeNotation.mts');
const { officeKit } = require('../testUtils/officeToolKit');

test('plain numbers and formula results in the language\'s separators; refs, formulas and quoted text as they are', () => {
    assert.deepEqual(localCellLines(["'Q3'!B2 | 43359.1", 'A2:D2 | "x1" | 43359.10 | =B2*0.21 → 9105.411 | "12.5"'], 'nl'),
        ["'Q3'!B2 | 43.359,1", 'A2:D2 | "x1" | 43.359,10 | =B2*0.21 → 9.105,411 | "12.5"']);
    assert.deepEqual(localCellLines(['B2 | 43359.1'], 'en'), ['B2 | 43,359.1']);
});

test('the person\'s language: the account\'s, else the request\'s first', async () => {
    assert.equal(await personLanguage({ userId: 'u1' }, async () => ({ preferredLocale: 'nl-NL' })), 'nl');
    assert.equal(await personLanguage({ userId: 'u1', req: { acceptsLanguages: () => ['de-DE', 'en'] } }, async () => null), 'de');
});

test('office_edit on a workbook: the after lines carry the person\'s notation', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Q3').addRows([['Omschrijving', 'Bedrag'], ['Kast', 640]]);
    const kit = officeKit();
    kit.deps.language = async () => 'nl';
    const upload = kit.upload('Kwartaal.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'set_cells', sheet: 'Q3', cells: { B2: 43359.1 } }] }));
    assert.deepEqual(out.after, ["'Q3'!B2 | 43.359,1"]);
});
