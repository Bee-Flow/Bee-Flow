/**
 * undo_file_change on a Documents file (./undoFileChangeTool.mts): the chat goes back to the version before only when
 * the library took this turn's version out too; otherwise the turn keeps its version and the model reads why.
 *
 * Run: cd server && node --test integrations/undoFileChangeTool.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { executeUndoFileChangeAsync } = require('./undoFileChangeTool.mts');
const { keepTurnVersion, turnVersionOf } = require('./officeTurnVersion.mts');
const { createOfficeTurnFiles, versionCard } = require('../core/documents/officeFileVersions.mts');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');
const { librarySeams } = require('../core/documents/libraryFileSource.mts');
const { libraryFileKey, libraryFileUrl } = require('../stores/document/libraryFileKeys.mts');

const NAME = 'Report.docx';
const storage = { buildProxyUrl: (/** @type {string} */ k) => `/api/storage/file/${k}` };

/** A turn that wrote version 4 of a library file whose version 3 the chat already had. */
function turnWithLibraryVersion() {
    const keyOf = (/** @type {number} */ v) => libraryFileKey('owner1', 'doc-1', v, 'docx');
    const cardOf = (/** @type {number} */ v) => versionCard({
        name: NAME, version: v, derivedFrom: { name: NAME, version: v - 1 }, key: keyOf(v), url: libraryFileUrl('doc-1', v),
        format: 'docx', bytes: Buffer.from(`v${v}`), library: { documentId: 'doc-1' },
    });
    const turn = createOfficeTurnFiles();
    const chatFiles = collectChatFiles([{ files: [cardOf(3)] }], 'owner1', { trusted: true });
    turn.versions.push(...collectChatFiles([{ files: [cardOf(4)] }], 'owner1', { trusted: true }));
    keepTurnVersion(turn, {
        line: NAME, name: NAME, version: 4, derivedFrom: { name: NAME, version: 3 }, changed: [], summary: '',
        url: libraryFileUrl('doc-1', 4), library: { documentId: 'doc-1', version: 4 },
    });
    return { turn, ctx: { userId: 'owner1', chatFiles, officeFiles: turn, conversationId: 'c1' } };
}

/** @param {() => Promise<number | null>} dropVersion @param {() => Promise<void>} run */
async function withLibrary(dropVersion, run) {
    const real = librarySeams.files;
    librarySeams.files = () => /** @type {any} */ ({ dropVersion });
    try {
        await run();
    } finally {
        librarySeams.files = real;
    }
}

test('a library version that stays in Documents is not taken back in the chat either', async () => {
    const { turn, ctx } = turnWithLibraryVersion();
    await withLibrary(async () => null, async () => {
        const out = /** @type {Record<string, any>} */ (await executeUndoFileChangeAsync({ file: { name: NAME } }, ctx, storage));
        assert.strictEqual(out.file, undefined, 'no card of the version before: the chat keeps showing version 4');
        assert.strictEqual(out.undone, undefined);
        assert.match(String(out.note), /^Version 4 stays/);
        assert.ok(turnVersionOf(turn, NAME), 'the turn still knows its version');
        assert.deepStrictEqual(turn.versions.map((v) => v.version), [4]);
    });
});

test('a library version that failed to go out with an error is treated the same', async () => {
    const { turn, ctx } = turnWithLibraryVersion();
    await withLibrary(async () => { throw new Error('db down'); }, async () => {
        const out = /** @type {Record<string, any>} */ (await executeUndoFileChangeAsync({ file: { name: NAME } }, ctx, storage));
        assert.strictEqual(out.file, undefined);
        assert.match(String(out.note), /^Version 4 stays/);
        assert.ok(turnVersionOf(turn, NAME));
    });
});

test('a library version taken out of Documents is taken back in the chat: the card of the version before drops it', async () => {
    const { turn, ctx } = turnWithLibraryVersion();
    /** @type {unknown[]} */
    const asked = [];
    await withLibrary(async (...args) => { asked.push(args); return 3; }, async () => {
        const out = /** @type {Record<string, any>} */ (await executeUndoFileChangeAsync({ file: { name: NAME } }, ctx, storage));
        assert.deepStrictEqual(asked, [['doc-1', 'owner1', { version: 4, conversationId: 'c1' }]]);
        assert.strictEqual(out.version, 3);
        assert.strictEqual(out.note, undefined);
        assert.strictEqual(out.file.drops, libraryFileUrl('doc-1', 4));
        assert.strictEqual(turnVersionOf(turn, NAME), null);
        assert.deepStrictEqual(turn.versions, []);
    });
});
