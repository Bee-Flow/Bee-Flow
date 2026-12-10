'use strict';
/**
 * office_inspect / office_edit formatting a Word file (integrations/officeFileTools.mts): the styles
 * view through the tool, "tidy up" as one edit with the compact answer the model reads and the
 * changed refs on the version card, a chat picture put into the page header, and the Word part of
 * the tool descriptions.
 *
 * Run: cd server && node --test integrations/officeFileTools.wordFormat.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { officeKit } = require('../testUtils/officeToolKit');
const { messyDocx } = require('../testUtils/ooxmlDocxFixtures');
const { partText } = require('../testUtils/ooxmlPackageDiff');
const { prepareOfficeImage } = require('./officeFileImages.mts');
const { officeToolDefinitions } = require('./officeFileToolDefs.mts');
const { officeFormatLimits } = require('../core/documents/ooxml/limits.mts');

const FILE = { name: 'Report.docx' };

async function chat() {
    const kit = officeKit();
    const png = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 20, g: 60, b: 120, alpha: 1 } } }).png().toBuffer();
    kit.deps.images = {
        resolve: async (ref) => {
            if (ref !== 'logo.png') throw new (require('../core/media/imageCrop.mts').ImageCropError)('This image is unavailable.');
            return { bytes: png, filename: 'logo.png', mimeType: 'image/png' };
        },
        prepare: prepareOfficeImage,
        limits: officeFormatLimits,
    };
    const upload = kit.upload('Report.docx', await messyDocx());
    return { kit, turn: { ...kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-1' } };
}

test('the styles view through office_inspect: a text summary, no package hash', async () => {
    const { kit, turn } = await chat();
    const out = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'styles' }));
    assert.equal(out.packageHash, undefined);
    assert.ok(out.text.startsWith('word 17 body paragraphs, 1 tables'), out.text);
    const scoped = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'styles', refs: ['p:1A2B0002'] }));
    assert.ok(scoped.text.startsWith('p:1A2B0002 Normal'), scoped.text);
});

test('tidy up through office_edit: a compact answer, the changed refs on the card, a last-change line; a picture goes into the header', async () => {
    const { kit, turn } = await chat();
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [
        { op: 'set_style', style: 'Normal', font: 'Calibri', size: 11, spaceAfter: 8 },
        { op: 'clear_direct_formatting' },
        { op: 'set_table_style', tables: 'all', style: 'Table Grid' },
        { op: 'insert_picture', header: true, image: 'logo.png', width: 3, align: 'right' },
    ] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.version, 2);
    assert.deepEqual(out.applied.map((a) => a.op), ['set_style', 'clear_direct_formatting', 'set_table_style', 'insert_picture']);
    assert.ok(out.after.some((l) => l.startsWith('style Normal: Calibri 11')), out.after.join('\n'));
    assert.ok(out.after.some((l) => l.startsWith('direct formatting now: 0%')), out.after.join('\n'));
    assert.match(out.seen, /read the file for this change/, 'the answer can come from what the edit read: no looking again, no account of the steps');
    assert.match(out.seen, /quoting dates and amounts as the file writes them/, 'a summary said "vóór 1 maart" where the file says "uiterlijk 1 maart"');
    assert.ok(out.file.officeOf.changed.includes('t1') && out.file.officeOf.changed.includes('p:1A2B0002'), JSON.stringify(out.file.officeOf.changed));
    assert.match(out.file.officeOf.lastChange, /^set_style; clear_direct_formatting p:1A2B\w+…p:1A2B\w+ \(\d+\); set_table_style t1; insert_picture$/);
    const v2 = kit.bytesOf(out.file);
    assert.ok(partText(v2, 'word/header1.xml').includes('<w:jc w:val="right"/>'));
    assert.ok(partText(v2, 'word/_rels/header1.xml.rels').includes('Target="media/image1.png"'));
});

test('the Word part of the tool descriptions: signatures of the common operations, the recipe, the styles view; no duplicate view names', () => {
    const [inspect, edit] = officeToolDefinitions(['docx']);
    const text = edit.function.description;
    for (const sig of ['set_style {style, font?', 'clear_direct_formatting {refs|match?', 'set_table_style {refs:["t2"]|tables:"all"', 'set_page_setup {size?', 'insert_picture {after:"p:<id>" | header:true']) assert.ok(text.includes(sig), sig);
    assert.ok(text.includes('Also format_table, set_theme, replace_picture.'));
    assert.ok(text.includes('Change styles rather than every paragraph'));
    assert.ok(!text.includes('format_text {refs|slides+match'), 'no PowerPoint operations');
    assert.deepEqual(inspect.function.parameters.properties.view.enum, ['overview', 'outline', 'styles', 'metadata']);
    assert.deepEqual(officeToolDefinitions(['docx', 'xlsx'])[0].function.parameters.properties.view.enum, ['overview', 'outline', 'styles', 'cells', 'totals', 'compare', 'metadata']);
    assert.match(inspect.function.parameters.properties.refs.description, /^Word styles view: paragraphs "p:<id>"/);
});

test('a changed Word document comes back with its page facts, read from the stored version', async () => {
    const { kit, turn } = await chat();
    const asked = [];
    kit.deps.pageFacts = async (input) => { asked.push([input.format, input.userId, input.bytes.length > 0]); return 'The document is 2 pages now. Page 2 holds only: "Met vriendelijke groet".'; };
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'set_style', style: 'Normal', size: 12 }] }));
    assert.equal(out.error, undefined, out.error);
    assert.match(out.pages, /Page 2 holds only/);
    assert.deepEqual(asked, [['docx', 'u1', true]]);
    kit.deps.pageFacts = async () => { throw new Error('converter gone'); };
    const quiet = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'set_style', style: 'Normal', size: 13 }] }));
    assert.equal(quiet.error, undefined, 'no page facts never fails the edit');
    assert.equal(quiet.pages, undefined);
});
