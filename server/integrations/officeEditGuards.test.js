// @typecheck
/**
 * What office_edit checks around the engine (integrations/officeEditGuards.mts, officeEditAnswer.mts,
 * showFileTool.mts), through the tool with the real engine:
 *   - a turn with a selection: an edit that reaches outside it is refused before anything is stored;
 *     with outsideSelection, when the person's message asks for more, the change is made and the answer's first
 *     field says it was outside; a message that names nothing outside the selection keeps the refusal;
 *   - an Excel operation without a sheet takes the selected sheet;
 *   - after a visual change: look once when page pictures are offered, else report without checking;
 *   - a Word edit hands back the new version's paragraph ids, or none when paragraphs moved;
 *   - show_file opens a file with its card, which the next turn does not count as a new version.
 *
 * Run: cd server && node --test integrations/officeEditGuards.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { officeKit } = require('../testUtils/officeToolKit');
const { layoutDeck } = require('../testUtils/ooxmlPptxFixtures');
const F = require('../testUtils/ooxmlFixtures');
const { executeShowFile } = require('./showFileTool.mts');
const { overlaps } = require('./officeEditGuards.mts');

const DECK = { name: 'Historie.pptx' };

/** A deck in the chat with the person's selection on it (page pictures offered or not, the person's message). @param {{ items?: string[], pages?: boolean, message?: string }} [o] */
async function deckTurn(o = {}) {
    const kit = officeKit();
    const upload = kit.upload('Historie.pptx', await layoutDeck());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    if (o.items) turn.officeFiles.selection = () => ({ name: 'Historie.pptx', version: 1, items: /** @type {string[]} */ (o.items), roles: {} });
    if (o.pages !== undefined) turn.officeFiles.pagesViewable = () => /** @type {boolean} */ (o.pages);
    if (o.message !== undefined) turn.officeFiles.message = () => /** @type {string} */ (o.message);
    return { kit, turn };
}

test('a selection is binding: an edit of another slide is refused and nothing is stored', async () => {
    const { kit, turn } = await deckTurn({ items: ['s2/2'] });
    const stored = kit.files.size;
    const out = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s3/2'], bold: true }] }));
    assert.deepEqual(out, { error: 'The person selected s2/2 in Historie.pptx. Outside it: #1 format_text s3/2. The person\'s message names nothing outside it: change only the selection.', stored: false, steer: 'selection' });
    assert.equal(kit.files.size, stored, 'no version stored');
    const own = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2'], italic: true }] }));
    assert.equal(own.error, undefined, own.error);
    assert.equal(own.note, undefined);
});

test('outsideSelection with a message that asks for more: the change is made and the answer starts by saying it was outside the selection', async () => {
    const { kit, turn } = await deckTurn({ items: ['s2/2', 's2/3'], message: 'en maak de titel op dia 3 ook vet' });
    const out = /** @type {any} */ (await kit.edit(turn, { file: DECK, outsideSelection: true, operations: [{ op: 'format_text', refs: ['s3/2'], bold: true }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(Object.keys(out)[0], 'note');
    assert.equal(out.note, 'Changed outside the person\'s selection (s2/2, s2/3 in Historie.pptx: #1 format_text s3/2): say so first in your answer.');
    assert.equal(out.version, 2);
});

test('a selection left from before and "maak het mooier": outsideSelection is not enough, the edit is refused', async () => {
    const { kit, turn } = await deckTurn({ items: ['s2/2'], message: 'maak het mooier' });
    const stored = kit.files.size;
    const out = /** @type {any} */ (await kit.edit(turn, { file: DECK, outsideSelection: true, operations: [{ op: 'format_text', refs: ['s3/2'], bold: true }] }));
    assert.equal(out.stored, false);
    assert.match(out.error, /^The person selected s2\/2 in Historie\.pptx\. Outside it: #1 format_text s3\/2\. The person's message names nothing outside it: change only the selection\.$/);
    assert.equal(kit.files.size, stored);
    const whole = await deckTurn({ items: ['s2/2'], message: 'maak de hele presentatie mooier' });
    const asked = /** @type {any} */ (await whole.kit.edit(whole.turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s3/2'], bold: true }] }));
    assert.match(asked.error, /as the message asks for more, repeat with outsideSelection:true\.$/);
});

test('a whole selected slide covers its shapes; a metadata-only edit with a selection is refused', async () => {
    const { kit, turn } = await deckTurn({ items: ['s3/bg'] });
    const shape = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', slides: '3', match: { role: 'title' }, italic: true }] }));
    assert.equal(shape.error, undefined, shape.error);
    const meta = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'set_properties', title: 'Historie' }] }));
    assert.ok(meta.error?.startsWith('The person selected s3/bg'), meta.error);
});

test('after a visual change: look at the changed slides when pictures are offered; otherwise no talk of checking', async () => {
    const offered = await deckTurn({ pages: true });
    const look = /** @type {any} */ (await offered.kit.edit(offered.turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2', 's3/2'], color: '#C00000' }] }));
    assert.equal(look.look, 'Look once with view_file_pages pages:"2-3", then say in a line what you saw; if it came out worse, take it back with undo_file_change.');
    const none = await deckTurn({ pages: false });
    const plain = /** @type {any} */ (await none.kit.edit(none.turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2'], color: '#C00000' }] }));
    assert.ok(plain.look.includes('say nothing about checking it, and never ask the person to check'), plain.look);
    const text = /** @type {any} */ (await none.kit.edit(none.turn, { file: DECK, operations: [{ op: 'set_notes', slide: 2, text: 'Say hello' }] }));
    assert.equal(text.look, undefined, 'a text-only change needs no look');
});

test('Excel: an operation without a sheet takes the selected sheet', async () => {
    const wb = new ExcelJS.Workbook();
    for (const name of ['Q1', 'Q2']) wb.addWorksheet(name).addRows([['Item', 'Amount'], ['Pens', 3], ['Ink', 12]]);
    const kit = officeKit();
    const upload = kit.upload('Budget.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    turn.officeFiles.selection = () => ({ name: 'Budget.xlsx', version: 1, items: ['Q2!B2:B3'], roles: { 'Q2!B2:B3': 'range' } });
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'add_conditional_format', range: 'B2:B3', kind: 'cellIs', operator: 'greaterThan', value: 5, fill: '#FFC7CE' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.ok(JSON.stringify(out.applied).includes('Q2'), JSON.stringify(out.applied));
});

test('Excel: a chart of the selected cells stays inside the selection and takes its sheet; a chart of other cells does not', async () => {
    const wb = new ExcelJS.Workbook();
    for (const name of ['Q1', 'Q2']) wb.addWorksheet(name).addRows([['Item', 'Amount'], ['Pens', 3], ['Ink', 12], ['Tape', 5]]);
    const kit = officeKit();
    const upload = kit.upload('Budget.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    turn.officeFiles.selection = () => ({ name: 'Budget.xlsx', version: 1, items: ['Q2!A1:B3'], roles: { 'Q2!A1:B3': 'range' } });
    const outside = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'add_chart', type: 'column', dataRange: 'A1:B4' }] }));
    assert.match(outside.error, /The person selected Q2!A1:B3 in Budget\.xlsx\. Outside it: #1 add_chart 'Q2'!A1:B4/);
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'add_chart', type: 'column', dataRange: 'A1:B3' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.applied.map((/** @type {any} */ a) => a.refs), [["'Q2'!D1"]], 'two columns right of the data, on the selected sheet');
});

test('Word: the answer names paragraphs by the new version\'s ids; after an insert, the old ids are left out', async () => {
    const kit = officeKit();
    const upload = kit.upload('report.docx', await F.richDocx());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    const outline = /** @type {any} */ (await kit.inspect(turn, { view: 'outline' }));
    const id = outline.blocks.find((/** @type {any} */ b) => b.type === 'paragraph' && b.text === 'Closing paragraph').id;
    assert.ok(id.includes('@'), `an id by place: ${id}`);
    const [, oldHash] = id.split('@');
    const first = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'set_paragraph_text', paragraphId: id, text: 'Closing words' }] }));
    const said = JSON.stringify(first);
    assert.ok(!JSON.stringify({ ...first, file: null }).includes(oldHash), said);
    const fresh = /** @type {any} */ (await kit.inspect(turn, { view: 'outline' }));
    const newId = fresh.blocks.find((/** @type {any} */ b) => b.type === 'paragraph' && b.text === 'Closing words').id;
    assert.ok(first.applied[0].summary.includes(newId), `${first.applied[0].summary} names ${newId}`);
    const second = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'insert_paragraph_after', paragraphId: newId, text: 'P.S.' }] }));
    const [, v2Hash] = newId.split('@');
    assert.ok(!JSON.stringify({ ...second, file: null }).includes(v2Hash), JSON.stringify(second));
});

test('show_file: the file\'s card opens it beside the chat; the next turn does not take it for a new version', async () => {
    const { kit, turn } = await deckTurn();
    const out = /** @type {any} */ (executeShowFile({}, turn, kit.storage));
    assert.equal(out.shown, 'Historie.pptx (version 1) is shown beside the chat. Say so in one line; give no summary unless asked.');
    assert.equal(out.file.source, 'show_file');
    assert.deepEqual(out.file.officeOf.version, 1);
    const edited = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2'], italic: true }] }));
    turn.cards.push(out.file);
    const next = kit.nextTurn(turn);
    assert.deepEqual(next.chatFiles.filter((f) => f.name === 'Historie.pptx').map((f) => f.version ?? 1), [1, 2]);
    const again = /** @type {any} */ (executeShowFile({ file: DECK }, turn, kit.storage));
    assert.equal(again.file, undefined, 'this turn\'s new version already has its card, which opens the panel');
    assert.equal(edited.version, 2);
});

test('overlap rules: a whole slide covers its shapes, a table its cells, ranges intersect on the same sheet', () => {
    assert.equal(overlaps('s4/bg', 's4/7', 'pptx'), true);
    assert.equal(overlaps('s4/7', 's5/7', 'pptx'), false);
    assert.equal(overlaps('t2!B3', 't2', 'docx'), true);
    assert.equal(overlaps('p:1A2B', '1A2B', 'docx'), true);
    assert.equal(overlaps("'My Sheet'!B2:D9", "'my sheet'!C5", 'xlsx'), true);
    assert.equal(overlaps('Data!B:B', 'Data!C2', 'xlsx'), false);
    assert.equal(overlaps('Data', 'Data!Z99', 'xlsx'), true);
});
