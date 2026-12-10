'use strict';
/**
 * office_inspect / office_edit on a PowerPoint file (integrations/officeFileTools.mts): the layout
 * view through the tool, an image named in an operation resolved with the caller's own access and
 * re-encoded before the engine sees it, the compact answer the model reads (no card, no package
 * hash), the changed refs on the version card and the "last change" line of the next turn's
 * files list; the per-format tool descriptions; earlier inspect results collapsed after an edit.
 *
 * Run: cd server && node --test integrations/officeFileTools.pptx.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { officeKit } = require('../testUtils/officeToolKit');
const { layoutDeck } = require('../testUtils/ooxmlPptxFixtures');
const { partText } = require('../testUtils/ooxmlPackageDiff');
const { prepareOfficeImage } = require('./officeFileImages.mts');
const { officeToolDefinitions, orderedFormats } = require('./officeFileToolDefs.mts');
const { filesManifest, collapseEarlierOfficeReads } = require('../core/documents/chatFilesPrompt.mts');
const { officeFormatLimits } = require('../core/documents/ooxml/limits.mts');

const FILE = { name: 'Historie.pptx' };

async function kitWithImages() {
    const kit = officeKit();
    const jpeg = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#0B1220' } }).jpeg().toBuffer();
    const asked = [];
    kit.deps.images = {
        resolve: async (ref, caller) => {
            asked.push({ ref, userId: caller.userId, conversationId: caller.conversationId });
            if (ref !== 'asset:img_night01') throw Object.assign(new (require('../core/media/imageCrop.mts').ImageCropError)('This image is unavailable.'));
            return { bytes: jpeg, filename: 'night.webp', mimeType: 'image/jpeg' };
        },
        prepare: prepareOfficeImage,
        limits: officeFormatLimits,
    };
    const upload = kit.upload('Historie.pptx', await layoutDeck());
    const turn = { ...kit.turn([{ role: 'user', attachments: [upload] }]), conversationId: 'conv-1' };
    return { kit, turn, asked };
}

test('the layout view through office_inspect: scoped lines, no package hash', async () => {
    const { kit, turn } = await kitWithImages();
    const summary = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'layout' }));
    assert.ok(summary.text.startsWith('deck 4 slides (1 hidden)'), summary.text);
    const scoped = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'layout', refs: ['s2/2'], fields: ['text', 'box'] }));
    assert.ok(scoped.text.includes('s2/2 title "1971: De microprocessor" box 3.8,6.7,75,13.3'), scoped.text);
    const overview = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'overview' }));
    assert.equal(overview.packageHash, undefined);
});

test('AT-3 through the tool: the generated image ref becomes the background of every slide; the model reads a compact answer', async () => {
    const { kit, turn, asked } = await kitWithImages();
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'set_background', image: 'asset:img_night01' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(asked, [{ ref: 'asset:img_night01', userId: 'u1', conversationId: 'conv-1' }], 'resolved once, with the caller\'s own id');
    assert.deepEqual(Object.keys(out), ['file', 'sourceName', 'version', 'madeFrom', 'applied', 'after', 'warnings', 'notChanged', 'seen', 'problems'], 'black titles on a dark picture: a version to fix or take back');
    assert.equal(out.madeFrom, 'Historie.pptx v1');
    assert.ok(out.applied[0].summary.startsWith('Set the picture night.png as the background of s1-s3'), out.applied[0].summary);
    assert.ok(out.warnings.some((w) => w.kind === 'contrast' && w.ref === 's1/2'), JSON.stringify(out.warnings));
    assert.deepEqual(out.file.officeOf.changed, ['s4/2', 's1/bg', 's2/bg', 's3/bg', 's4/bg']);
    assert.equal(out.file.officeOf.lastChange, 'set_background s1/bg…s4/2 (4)');
    const v2 = kit.bytesOf(out.file);
    assert.ok(partText(v2, '[Content_Types].xml').includes('<Default Extension="png" ContentType="image/png"/>'));

    const next = kit.nextTurn(turn);
    const manifest = filesManifest(next.chatFiles, { images: [{ ref: 'asset:img_night01', name: 'night.webp' }] });
    assert.ok(manifest.includes('Latest version: 2, changed in this chat') && manifest.includes('Last change (v2): set_background s1/bg…s4/2 (4).'), manifest);
    assert.ok(manifest.includes('Images made in this conversation (newest last; pass the ref as "image" to office_edit, or to crop_image; in a designed document write <img src="the ref">): asset:img_night01 (night.webp).'), manifest);
});

test('a stored version starts its preview at once, for its owner, without waiting for it', async () => {
    const { kit, turn } = await kitWithImages();
    const warmed = [];
    kit.deps.warmPreview = (input) => { warmed.push(input); };
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'format_text', refs: ['s2/2'], bold: false }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(warmed.length, 1);
    assert.deepEqual([warmed[0].format, warmed[0].ownerPrefix], ['pptx', 'users/u1/']);
    assert.ok(warmed[0].bytes.equals(kit.bytesOf(out.file)), 'the bytes of the stored version');
    const { warmPreview } = require('../core/documents/preview/previewSource.mts');
    const errors = [];
    let asked = 0;
    warmPreview({ bytes: Buffer.from('x'), format: 'pptx', ownerPrefix: 'users/u1/' }, { renderOfficeToPdf: async () => { asked += 1; throw new Error('converter down'); } }, (e) => errors.push(e.message));
    warmPreview({ bytes: Buffer.from('x'), format: 'pdf', ownerPrefix: 'users/u1/' }, { renderOfficeToPdf: async () => { asked += 1; return { status: 'unavailable' }; } });
    assert.equal(asked, 0, 'nothing runs before the caller has moved on');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([asked, errors], [1, ['converter down']], 'a PDF is not sent; a failure only reaches the error callback');
});

test('an image that cannot be resolved, or too many pictures, is refused before anything is stored', async () => {
    const { kit, turn } = await kitWithImages();
    turn.officeFiles.message = () => 'Replace the picture on slide 2';
    const missing = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_picture', refs: ['s2/7'], image: 'asset:img_other01' }] }));
    assert.deepEqual(missing, { error: 'Operation 1: This image is unavailable.', stored: false });
    process.env.OFFICE_EDIT_MAX_IMAGES = '1';
    try {
        const many = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'set_background', image: 'a' }, { op: 'add_picture', slides: '1', image: 'b', box: { x: 1, y: 1, w: 5, h: 5 } }] }));
        assert.equal(many.error, 'One edit can put at most 1 pictures into a file; this one has 2. Split it into smaller edits.');
    } finally {
        delete process.env.OFFICE_EDIT_MAX_IMAGES;
    }
    assert.equal(turn.cards.length, 0);
});

test('the tool descriptions follow the formats present, in a fixed order', () => {
    const deckOnly = JSON.stringify(officeToolDefinitions(['pptx']));
    assert.ok(deckOnly.includes('format_text {refs|slides+match') && deckOnly.includes('Place a generated picture using its ref in this turn'));
    assert.ok(!deckOnly.includes('set_cells') && !deckOnly.includes('set_paragraph_text') && !deckOnly.includes('untracked_edit'));
    assert.equal(JSON.stringify(officeToolDefinitions(['Deck.PPTX', 'notes.docx'])), JSON.stringify(officeToolDefinitions(['docx', 'pptx'])));
    assert.deepEqual(orderedFormats(['pdf', 'a.pptm', 'b.xlsx', 'c.dotx']), ['docx', 'xlsx', 'pptx', 'pdf']);
    const views = officeToolDefinitions(['pptx'])[0].function.parameters.properties.view.enum;
    assert.deepEqual(views, ['overview', 'slides', 'layout', 'metadata']);
});

test('after an edit, the earlier inspect results of that file in the turn become one line', () => {
    const messages = [
        { role: 'user', content: 'make it nicer' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'a', function: { name: 'office_inspect', arguments: '{"file":{"name":"Historie.pptx"},"view":"layout"}' } }, { id: 'b', function: { name: 'office_inspect', arguments: '{"file":{"name":"Other.docx"},"view":"outline"}' } }] },
        { role: 'tool', tool_call_id: 'a', content: '{"text":"deck 4 slides …"}' },
        { role: 'tool', tool_call_id: 'b', content: '{"blocks":[]}' },
    ];
    assert.equal(collapseEarlierOfficeReads(messages, 'Historie.pptx'), 1);
    assert.equal(messages[2].content, '[Earlier: looked into Historie.pptx (view layout). The file has changed since; call office_inspect again if you need it.]');
    assert.equal(messages[3].content, '{"blocks":[]}');
});

test('a picture laid over the text: the result names the covered text and makes the broken version the model\'s to fix or take back (K4)', async () => {
    const { kit, turn } = await kitWithImages();
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'add_picture', slides: '1', image: 'asset:img_night01', box: { x: 0, y: 0, w: 100, h: 100 } }] }));
    assert.equal(out.error, undefined, out.error);
    assert.ok(out.warnings.some((/** @type {any} */ w) => w.kind === 'overlap' && w.ref === 's1/2' && w.detail.includes('lies over 100% of the text of s1/2 (title)')), JSON.stringify(out.warnings));
    assert.match(out.problems, /^Version 2 has \d+ layout problems \(s1\/2, s1\/3[^)]*\), see warnings\. Fix them in this turn, or call undo_file_change to put the previous version back; start your answer with what you fixed or that the previous version is back\.$/);
    const plain = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'set_notes', slide: 2, text: 'Hello' }] }));
    assert.equal(plain.problems, undefined, 'an edit without layout problems says nothing of them');
});
