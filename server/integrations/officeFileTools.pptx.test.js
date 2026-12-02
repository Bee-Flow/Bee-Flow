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
    assert.deepEqual(Object.keys(out), ['file', 'version', 'madeFrom', 'applied', 'after', 'warnings', 'notChanged']);
    assert.equal(out.madeFrom, 'Historie.pptx v1');
    assert.ok(out.applied[0].summary.startsWith('Set the picture night.jpeg as the background of s1-s3'), out.applied[0].summary);
    assert.ok(out.warnings.some((w) => w.kind === 'contrast' && w.ref === 's1/2'), JSON.stringify(out.warnings));
    assert.deepEqual(out.file.officeOf.changed, ['s4/2', 's1/bg', 's2/bg', 's3/bg', 's4/bg']);
    assert.equal(out.file.officeOf.lastChange, 'set_background s1/bg…s4/2 (4)');
    const v2 = kit.bytesOf(out.file);
    assert.ok(partText(v2, '[Content_Types].xml').includes('<Default Extension="jpeg" ContentType="image/jpeg"/>'));

    const next = kit.nextTurn(turn);
    const manifest = filesManifest(next.chatFiles, { images: [{ ref: 'asset:img_night01', name: 'night.webp' }] });
    assert.ok(manifest.includes('Latest version: 2, changed in this chat') && manifest.includes('Last change (v2): set_background s1/bg…s4/2 (4).'), manifest);
    assert.ok(manifest.includes('Images made in this conversation (newest last; pass the ref as "image" to office_edit, or to crop_image): asset:img_night01 (night.webp).'), manifest);
});

test('an image that cannot be resolved, or too many pictures, is refused before anything is stored', async () => {
    const { kit, turn } = await kitWithImages();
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

test('pictures are re-encoded: JPEG q82 without alpha, PNG with it, never WebP, the long edge capped, metadata gone', async () => {
    const caps = { ...officeFormatLimits(), imageMaxLongEdge: 200 };
    const webp = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#808080' } }).withMetadata({ exif: { IFD0: { Artist: 'Someone' } } }).webp().toBuffer();
    const flat = await prepareOfficeImage({ bytes: webp, filename: 'photo.webp', mimeType: 'image/webp' }, caps);
    assert.deepEqual([flat.contentType, flat.widthPx, flat.heightPx, flat.name], ['image/jpeg', 200, 100, 'photo.jpeg']);
    assert.equal((await sharp(Buffer.from(flat.bytes)).metadata()).exif, undefined);
    assert.ok(flat.sample.width <= 48 && flat.sample.rgba.length === flat.sample.width * flat.sample.height * 4);
    const clear = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    assert.equal((await prepareOfficeImage({ bytes: clear, filename: 'logo.png', mimeType: 'image/png' }, caps)).contentType, 'image/png');
});

test('the tool descriptions follow the formats present, in a fixed order', () => {
    const deckOnly = JSON.stringify(officeToolDefinitions(['pptx']));
    assert.ok(deckOnly.includes('format_text {refs|slides+match') && deckOnly.includes('generate_image, then office_edit with its ref in the SAME turn'));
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
