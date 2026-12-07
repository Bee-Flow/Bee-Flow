// @typecheck
/**
 * A selection binds (integrations/officeEditGuards.mts): in a turn with a selection every operation stays inside it.
 * Replays of persona turns that went wrong, with the calls the model made fed back through the real tool and engine:
 *   - two slide titles selected, "make this catchier": the model changed the titles of every slide → refused, naming
 *     the titles outside; the same change on the two selected titles goes through;
 *   - column D selected, "make this look nicer": the model restyled the whole sheet → refused;
 *   - the header cell "VAT" (F1) selected, "this column": the selection block says F1 is the header of column F and an
 *     edit of F2:F41 goes through (it was refused as "outside your selection (F1)");
 *   - a logo attached with "put it as the background": the model replaced the deck's own pictures → refused, with
 *     set_background named; set_background goes through;
 *   - one request, one version, and undo_file_change takes this turn's version back.
 *
 * Run: cd server && node --test integrations/officeSelectionScope.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { officeKit } = require('../testUtils/officeToolKit');
const { layoutDeck } = require('../testUtils/ooxmlPptxFixtures');
const { runOoxmlJobInProcess } = require('../core/documents/ooxml/worker.mts');
const { executeUndoFileChange } = require('./undoFileChangeTool.mts');
const { addGeneratedFile } = require('../core/agentRuntime/generatedFiles.mts');

const DECK = { name: 'Geschiedenis-van-AI.pptx' };

async function deck(/** @type {string[] | null} */ items, message = '') {
    const kit = officeKit();
    const upload = kit.upload(DECK.name, await layoutDeck());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    if (items) turn.officeFiles.selection = () => ({ name: DECK.name, version: 1, items, roles: {} });
    turn.officeFiles.message = () => message;
    return { kit, turn };
}

test('replay: two titles selected, "dit moet pakkender" → the edit of every title is refused, naming what is outside', async () => {
    const { kit, turn } = await deck(['s1/2', 's2/2'], 'dit moet pakkender');
    const all = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', slides: '1-4', match: { role: 'title' }, bold: true }] }));
    assert.equal(all.stored, false);
    assert.match(all.error, /^The person selected s1\/2, s2\/2 in Geschiedenis-van-AI\.pptx\. Outside it: #1 format_text s3\/2, s4\/3\./);
    const own = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s1/2', 's2/2'], bold: true }] }));
    assert.equal(own.error, undefined, own.error);
});

test('a selected slide holds its shapes; another slide\'s shape is outside', async () => {
    const { kit, turn } = await deck(['s2/bg']);
    const inside = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/6'], italic: true }] }));
    assert.equal(inside.error, undefined, inside.error);
    const outside = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/6', 's1/3'], italic: true }] }));
    assert.match(outside.error, /Outside it: #1 format_text s1\/3\./);
});

/** A quarter's bookings: header row 1, 40 rows, column F "Btw". */
async function bookings() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Q3');
    ws.addRow(['Datum', 'Omschrijving', 'Klant', 'Bedrag', 'Tarief', 'Btw', 'Totaal']);
    for (let i = 1; i <= 40; i += 1) ws.addRow([`2026-07-${String((i % 28) + 1).padStart(2, '0')}`, `Post ${i}`, 'Klant', 100 + i, 0.21, (100 + i) * 0.21, (100 + i) * 1.21]);
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('replay: the header cell F1 selected, "deze kolom" → the block says it is the header of column F, and F2:F41 is inside', async () => {
    const bytes = await bookings();
    const { result } = /** @type {any} */ (await runOoxmlJobInProcess({ handler: 'xlsx.selection', buffer: bytes, args: { refs: ['Q3!F1'], file: 'Kwartaaloverzicht.xlsx v1' } }));
    assert.ok(result.text.includes("'Q3'!F1 is the header of column F (F2:F41)."), result.text);
    assert.deepEqual(result.columns, { 'Q3!F1': "'Q3'!F1:F41" });

    const kit = officeKit();
    const upload = kit.upload('Kwartaaloverzicht.xlsx', bytes);
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    turn.officeFiles.selection = () => ({ name: 'Kwartaaloverzicht.xlsx', version: 1, items: ['Q3!F1'], roles: { 'Q3!F1': 'cell' }, columns: result.columns });
    const column = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'format_range', range: 'F2:F41', numberFormat: '€ #,##0.00' }] }));
    assert.equal(column.error, undefined, column.error);
    const next = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'format_range', range: 'G2:G41', bold: true }] }));
    assert.match(next.error, /Outside it: #1 format_range 'Q3'!G2:G41\./);
});

test('replay: column D selected, "dit moet er mooier uitzien" → a restyle of the whole sheet is refused, outsideSelection too; "het hele blad" lets it through and says so first', async () => {
    const kit = officeKit();
    const upload = kit.upload('Kwartaaloverzicht.xlsx', await bookings());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    turn.officeFiles.selection = () => ({ name: 'Kwartaaloverzicht.xlsx', version: 1, items: ['Q3!D:D'], roles: { 'Q3!D:D': 'columns' } });
    const ops = [{ op: 'format_range', range: 'A1:G1', bold: true, fill: '#1F3864', color: '#FFFFFF' }, { op: 'format_range', range: 'D2:D41', numberFormat: '€ #,##0.00' }];
    const whole = /** @type {any} */ (await kit.edit(turn, { operations: ops }));
    assert.match(whole.error, /Outside it: #1 format_range 'Q3'!A1:G1\./);
    turn.officeFiles.message = () => 'dit moet er mooier uitzien';
    const stale = /** @type {any} */ (await kit.edit(turn, { operations: ops, outsideSelection: true }));
    assert.match(stale.error, /The person's message names nothing outside it: change only the selection\.$/);
    turn.officeFiles.message = () => 'maak het hele blad mooier';
    const asked = /** @type {any} */ (await kit.edit(turn, { operations: ops, outsideSelection: true }));
    assert.equal(Object.keys(asked)[0], 'note');
    assert.match(asked.note, /^Changed outside the person's selection \(Q3!D:D in Kwartaaloverzicht\.xlsx: #1 format_range 'Q3'!A1:G1\): say so first/);
});

test('replay: a logo with "zet het als achtergrond" → replace_picture on the deck\'s picture is refused, set_background is named', async () => {
    const { kit, turn } = await deck(null, 'ok dan gebruik ik dit logo. zet het als achtergrond op alle slides, mooi groot en niet te druk');
    const replaced = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'replace_picture', refs: ['s2/7'], image: 'logo.png' }] }));
    assert.equal(replaced.stored, false);
    assert.match(replaced.error, /For a background use set_background \{slides, image\}/);
    const asked = await deck(null, 'vervang de foto op dia 2 door het logo');
    const refusedOnlyForImage = /** @type {any} */ (await asked.kit.edit(asked.turn, { file: DECK, operations: [{ op: 'replace_picture', refs: ['s2/7'], image: 'logo.png' }] }));
    assert.doesNotMatch(refusedOnlyForImage.error ?? '', /set_background/, 'asked for: only the missing picture stops it');
    const selected = await deck(['s2/7'], 'deze');
    const viaSelection = /** @type {any} */ (await selected.kit.edit(selected.turn, { file: DECK, operations: [{ op: 'replace_picture', refs: ['s2/7'], image: 'logo.png' }] }));
    assert.doesNotMatch(viaSelection.error ?? '', /set_background/);
});

test('undo_file_change takes back this turn\'s version: its card is replaced by the version before, nothing older is touched', async () => {
    const { kit, turn } = await deck(null);
    const v2 = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s1/2'], color: '#C00000' }] }));
    const again = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2'], color: '#C00000' }] }));
    assert.deepEqual([v2.version, again.version], [2, 2]);
    /** @type {any[]} */
    const cards = [];
    addGeneratedFile(cards, again.file);
    const out = /** @type {any} */ (executeUndoFileChange({ file: DECK }, turn, kit.storage));
    assert.equal(out.undone, 'Version 2 of "Geschiedenis-van-AI.pptx" is taken back; the person sees version 1 of "Geschiedenis-van-AI.pptx" again. Say so in one line.');
    assert.equal(out.file.officeOf.version, 1);
    assert.equal(out.file.drops, again.file.url);
    const replaced = addGeneratedFile(cards, out.file);
    assert.equal(replaced, again.file, 'the stored answer keeps the version before');
    assert.deepEqual(cards, [out.file]);
    const inspect = /** @type {any} */ (await kit.inspect(turn, { file: DECK, view: 'overview' }));
    assert.equal(inspect.file.version, 1);
    const nothing = /** @type {any} */ (executeUndoFileChange({ file: DECK }, turn, kit.storage));
    assert.match(nothing.error, /This turn made no new version/);
    const later = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s1/2'], color: '#00C000' }] }));
    assert.equal(later.version, 2, 'the next edit takes the dropped number again');
});

test('replay: after an undo and a picture on every slide (v3), the selected title with "maak dit korter" is inspected and changed without naming the file', async () => {
    const kit = officeKit();
    const upload = kit.upload(DECK.name, await layoutDeck());
    const logo = kit.upload('logo.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), { type: 'image/png' });
    const first = kit.turn([{ role: 'user', attachments: [upload] }]);
    const v2 = /** @type {any} */ (await kit.edit(first, { file: DECK, operations: [{ op: 'format_text', slides: 'all', match: { role: 'title' }, color: '#1F3864' }] }));
    const second = kit.turn([{ role: 'user', attachments: [upload] }, { role: 'assistant', content: 'done', files: [v2.file] }, { role: 'user', attachments: [logo] }]);
    await kit.edit(second, { file: DECK, operations: [{ op: 'add_shape', slides: 'all', kind: 'rect', box: { x: 0, y: 0, w: 100, h: 100 }, fill: '#FFFFFF' }] });
    const undone = /** @type {any} */ (executeUndoFileChange({ file: DECK }, second, kit.storage));
    assert.equal(undone.version, 2);
    const v3 = /** @type {any} */ (await kit.edit(second, { file: DECK, operations: [{ op: 'add_shape', slides: 'all', kind: 'rect', box: { x: 80, y: 3, w: 17, h: 10 }, fill: '#FFFFFF', name: 'Logo' }] }));
    assert.equal(v3.version, 3);
    const third = kit.turn([...second.history, { role: 'assistant', content: 'done', files: [v3.file] }]);
    third.officeFiles.selection = () => ({ name: DECK.name, version: 3, items: ['s1/2'], roles: { 's1/2': 'title' } });
    third.officeFiles.message = () => 'maak dit korter';
    const look = /** @type {any} */ (await kit.inspect(third, { view: 'layout', slides: '1-2' }));
    assert.equal(look.error, undefined, 'the file is the one the person selected, not "Say which file" because of the logo beside it');
    assert.equal(look.file.version, 3);
    const shorter = /** @type {any} */ (await kit.edit(third, { operations: [{ op: 'set_shape_text', shape: 's1/2', paragraphs: ['AI-geschiedenis'] }] }));
    assert.equal(shorter.error, undefined, shorter.error);
    assert.equal(shorter.version, 4);
    assert.deepEqual(shorter.file.officeOf.changed, ['s1/2'], 'the same shape in the newest version');
    const now = /** @type {any} */ (await kit.inspect(third, { view: 'layout', refs: ['s1/2'], fields: ['text'] }));
    assert.ok(now.text.includes('"AI-geschiedenis"'), now.text);
});

test('replay: a text box selected, "kan je hiernaast een plaatje zetten" → a new picture on that slide goes through; on another slide, or a change of another shape there, stays refused', async () => {
    const sharp = require('sharp');
    const { prepareOfficeImage } = require('./officeFileImages.mts');
    const { officeFormatLimits } = require('../core/documents/ooxml/limits.mts');
    const jpeg = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#0B1220' } }).jpeg().toBuffer();
    const { kit, turn } = await deck(['s2/2'], 'Kan je hiernaast een plaatje zetten');
    kit.deps.images = { resolve: async () => ({ bytes: jpeg, filename: 'idee.webp', mimeType: 'image/jpeg' }), prepare: prepareOfficeImage, limits: officeFormatLimits };
    const beside = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'add_picture', slides: '2', image: 'asset:img_idee01', box: { x: 80, y: 30, w: 15, h: 15 } }] }));
    assert.equal(beside.error, undefined, beside.error);
    const elsewhere = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'add_picture', slides: '3', image: 'asset:img_idee01', box: { x: 80, y: 30, w: 15, h: 15 } }] }));
    assert.match(elsewhere.error, /^The person selected s2\/2 in Geschiedenis-van-AI\.pptx\. Outside it: #1 add_picture s3\//);
    const neighbour = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/6'], italic: true }] }));
    assert.match(neighbour.error, /Outside it: #1 format_text s2\/6\./);
});

test('replay: the body text box selected, "maak de titel van deze dia ook korter" → the title of that slide is in reach; another slide\'s title is not', async () => {
    const { kit, turn } = await deck(['s2/6'], 'Maak de titel van deze dia ook korter');
    const title = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2'], bold: true }] }));
    assert.equal(title.error, undefined, title.error);
    const other = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s3/2'], bold: true }] }));
    assert.match(other.error, /Outside it: #1 format_text s3\/2\./);
    const plain = await deck(['s2/6'], 'Maak de titel ook korter');
    const refused = /** @type {any} */ (await plain.kit.edit(plain.turn, { file: DECK, operations: [{ op: 'format_text', refs: ['s2/2'], bold: true }] }));
    assert.match(refused.error, /Outside it: #1 format_text s2\/2\./, 'without "this slide" the selected box stays the scope');
});

/** The bookings workbook in a chat, with one selected item and the person's message. @param {string} item @param {string} role @param {string} message */
async function bookingsTurn(item, role, message) {
    const kit = officeKit();
    const upload = kit.upload('Kwartaaloverzicht.xlsx', await bookings());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    turn.officeFiles.selection = () => ({ name: 'Kwartaaloverzicht.xlsx', version: 1, items: [item], roles: { [item]: role } });
    turn.officeFiles.message = () => message;
    return { kit, turn };
}

const rowEdit = async (/** @type {string} */ item, /** @type {string} */ role, /** @type {string} */ message, /** @type {Record<string, unknown>} */ op, outsideSelection = false) => {
    const { kit, turn } = await bookingsTurn(item, role, message);
    return /** @type {any} */ (await kit.edit(turn, { operations: [op], outsideSelection }));
};

test('replay: a row selected, "voeg hierboven een lege rij toe" / "verwijder deze rij" → a row next to it, or that row deleted, goes through; a row elsewhere stays refused', async () => {
    assert.equal((await rowEdit('Q3!A5:G5', 'range', 'voeg hierboven een lege rij toe', { op: 'insert_rows', before: 5 })).error, undefined);
    assert.equal((await rowEdit('Q3!A5:G5', 'range', 'voeg hieronder een rij toe', { op: 'insert_rows', after: 5 })).error, undefined);
    assert.equal((await rowEdit('Q3!B5', 'cell', 'insert a row above this one', { op: 'insert_rows', before: 5 })).error, undefined);
    assert.equal((await rowEdit('Q3!A5:G5', 'range', 'verwijder deze rij', { op: 'delete_rows', from: 5 })).error, undefined);
    assert.equal((await rowEdit('Q3!5:5', 'rows', 'verwijder deze rij', { op: 'delete_rows', from: 5 })).error, undefined);
    assert.equal((await rowEdit('Q3!A5:G6', 'range', 'verwijder deze rijen', { op: 'delete_rows', from: 5, count: 2 })).error, undefined);
    const far = await rowEdit('Q3!A5:G5', 'range', 'voeg hierboven een lege rij toe', { op: 'insert_rows', before: 9 }, true);
    assert.match(far.error, /^The person selected Q3!A5:G5 in Kwartaaloverzicht\.xlsx\. Outside it: #1 insert_rows /);
    assert.match((await rowEdit('Q3!A5:G5', 'range', 'verwijder deze rij', { op: 'delete_rows', from: 9 }, true)).error, /Outside it: #1 delete_rows /);
    assert.match((await rowEdit('Q3!A5:G5', 'range', 'verwijder deze rij', { op: 'delete_rows', from: 5, count: 2 }, true)).error, /Outside it: #1 delete_rows /, 'row 6 is not selected');
    assert.match((await rowEdit('Q3!D:D', 'columns', 'verwijder rij 9', { op: 'delete_rows', from: 9 })).error, /Outside it: #1 delete_rows /, 'a selected column holds no rows to delete');
});

test('replay: a slide selected, "voeg na deze dia een nieuwe dia toe" / "dupliceer deze dia" → a copy of it next to it goes through; elsewhere, or of another slide, stays refused', async () => {
    const add = { op: 'add_slide', after: 2, slide: 2, title: 'Nadelen' };
    for (const items of [['s2/bg'], ['s2/2']]) {
        const { kit, turn } = await deck(items, 'voeg na deze dia een nieuwe dia toe met de nadelen');
        const out = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [add] }));
        assert.equal(out.error, undefined, `${items[0]}: ${out.error}`);
    }
    const copies = [{ op: 'duplicate_slide', slide: 2, after: 2 }, { op: 'duplicate_slide', slide: 2 }, { op: 'duplicate_slide', slide: 2, after: 1 }];
    for (const op of copies) {
        const { kit, turn } = await deck(['s2/bg'], 'dupliceer deze dia');
        const out = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [op] }));
        assert.equal(out.error, undefined, `${JSON.stringify(op)}: ${out.error}`);
    }
    const refused = [
        [{ ...add, after: 3 }, 'add_slide a copy of slide 2 after slide 3'],
        [{ op: 'duplicate_slide', slide: 2, after: 4 }, 'duplicate_slide a copy of slide 2 after slide 4'],
        [{ op: 'duplicate_slide', slide: 3, after: 2 }, 'duplicate_slide a copy of slide 3 after slide 2'],
    ];
    for (const [op, named] of refused) {
        const { kit, turn } = await deck(['s2/bg'], 'voeg na deze dia een nieuwe dia toe');
        const out = /** @type {any} */ (await kit.edit(turn, { file: DECK, operations: [op], outsideSelection: true }));
        assert.equal(out.error, `The person selected s2/bg in Geschiedenis-van-AI.pptx. Outside it: #1 ${named}. The person's message names nothing outside it: change only the selection.`);
    }
});
