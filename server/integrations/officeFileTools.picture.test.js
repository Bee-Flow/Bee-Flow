// @typecheck
/**
 * office_edit on a picture (integrations/officeFileTools.mts with core/media/imageEdit.mts): a picture of the
 * chat changes as its next version in its own format, and a picture opened from Documents becomes the next
 * version of that Documents file (same name, same format), never a separate new file.
 *
 * Run: cd server && node --test integrations/officeFileTools.picture.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { officeKit } = require('../testUtils/officeToolKit');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');
const { createOfficeTurnFiles } = require('../core/documents/officeFileVersions.mts');
const { librarySeams } = require('../core/documents/libraryFileSource.mts');
const { libraryFileKey, libraryFileUrl } = require('../stores/document/libraryFileKeys.mts');
const { rasterFormat } = require('../utils/rasterFormat.mts');

const logo = () => sharp({ create: { width: 64, height: 32, channels: 4, background: '#ffcc00' } }).png().toBuffer();

test('a picture of the chat: grayscale is its version 2, still a PNG, and the upload stays as it was', async () => {
    const original = await logo();
    const kit = officeKit();
    const upload = kit.upload('logo.png', original, { type: 'image/png' });
    const turn = kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]);
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'grayscale' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.version, 2);
    assert.equal(out.file.name, 'logo.png');
    assert.equal(out.file.officeOf.format, 'png');
    assert.equal(out.file.mimeType, 'image/png');
    const bytes = kit.bytesOf(out.file);
    assert.equal(rasterFormat(bytes), 'png');
    const [r, g, b] = await sharp(bytes).raw().toBuffer();
    assert.ok(r === g && g === b);
    assert.deepEqual(kit.files.get(upload.storageKey), original);
});

test('a picture opened from Documents: the crop is the next version of that file, in its own format', async () => {
    const original = await logo();
    const v1 = libraryFileKey('u1', 'doc-1', 1, 'png');
    /** @type {any[]} */
    const written = [];
    const real = librarySeams.files;
    librarySeams.files = () => /** @type {any} */ ({
        readByKey: async (/** @type {string} */ key) => (key === v1 ? { bytes: original, format: 'png', contentType: 'image/png', version: 1, title: 'Logo', documentId: 'doc-1' } : null),
        addVersion: async (/** @type {string} */ documentId, /** @type {string} */ actor, /** @type {any} */ input) => {
            written.push({ documentId, actor, input });
            return { status: 'written', documentId, version: 2, storageKey: libraryFileKey('u1', 'doc-1', 2, input.format), url: libraryFileUrl('doc-1', 2), format: input.format, name: 'Logo.png' };
        },
    });
    try {
        const kit = officeKit();
        const card = {
            kind: 'image', name: 'Logo.png', url: libraryFileUrl('doc-1', 1), mimeType: 'image/png', source: 'library_file', documentId: 'doc-1',
            officeOf: { name: 'Logo.png', version: 1, storageKey: v1, format: 'png', library: { documentId: 'doc-1' } },
        };
        const chatFiles = collectChatFiles([{ role: 'assistant', files: [card] }], 'u1', { trusted: true });
        const turn = { userId: 'u1', chatFiles, officeFiles: createOfficeTurnFiles(), conversationId: 'c1', history: [], cards: [] };
        const out = /** @type {any} */ (await kit.edit(/** @type {any} */ (turn), { operations: [{ op: 'crop', region: { left: 0, top: 0, width: 50, height: 100 } }] }));
        assert.equal(out.error, undefined, out.error);
        assert.equal(written.length, 1, 'one new version of the Documents file');
        assert.equal(written[0].documentId, 'doc-1');
        assert.equal(written[0].input.format, 'png');
        assert.equal(rasterFormat(written[0].input.bytes), 'png');
        const meta = await sharp(written[0].input.bytes).metadata();
        assert.deepEqual([meta.width, meta.height], [32, 32], 'exactly the left half, not scaled');
        assert.equal(out.file.officeOf.version, 2);
        assert.equal(out.file.documentId, 'doc-1');
        assert.equal(out.file.name, 'Logo.png');
    } finally {
        librarySeams.files = real;
    }
});

test('a creative change is refused in one sentence that names what can be done', async () => {
    const kit = officeKit();
    const upload = kit.upload('logo.png', await logo(), { type: 'image/png' });
    const turn = kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]);
    const out = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'remove_text' }] }));
    assert.match(out.error, /crop, grayscale, black_and_white, rotate, flip, resize, adjust, replace_color/);
    assert.equal(out.stored, false);
});
