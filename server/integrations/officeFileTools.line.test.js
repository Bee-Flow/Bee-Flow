// @typecheck
/**
 * A copy saved under another name (office_edit saveAs) continues the line of the file it was made
 * from: the person's upload stays version 1, the numbers go on, and the new name reaches the upload
 * as its version 1. In the same turn (where only the newest card of a name is kept) and in the next.
 *
 * Run: cd server && node --test integrations/officeFileTools.line.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../testUtils/ooxmlFixtures');
const { officeKit } = require('../testUtils/officeToolKit');

const EDIT = [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }];

async function chat() {
    const kit = officeKit();
    const original = await F.richDocx();
    const upload = kit.upload('Letter.docx', original);
    return { kit, upload, original, turn: kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]) };
}

test('saveAs makes version 2 of the upload\'s line; the next edit in the same turn stays version 2', async () => {
    const { kit, turn } = await chat();
    const copy = /** @type {any} */ (await kit.edit(turn, { file: { name: 'Letter.docx' }, saveAs: 'Letter-neat', operations: EDIT }));
    assert.equal(copy.error, undefined, copy.error);
    assert.equal(copy.file.name, 'Letter-neat.docx');
    assert.equal(copy.version, 2);
    assert.equal(copy.file.officeOf.line, 'Letter.docx');
    assert.deepEqual(copy.file.officeOf.derivedFrom, { name: 'Letter.docx', version: 1 });

    const again = /** @type {any} */ (await kit.edit(turn, { file: { name: 'Letter-neat.docx' }, operations: [{ op: 'replace_text', find: 'Start', replace: 'Opening' }] }));
    assert.equal(again.version, 2, 'one request, one version');
    assert.equal(again.file.name, 'Letter-neat.docx');
    assert.equal(again.file.officeOf.line, 'Letter.docx');
});

test('in the next turn, with only the newest card stored, version 1 of the new name is the upload', async () => {
    const { kit, upload, original, turn } = await chat();
    await kit.edit(turn, { file: { name: 'Letter.docx' }, saveAs: 'Letter-neat.docx', operations: EDIT });
    await kit.edit(turn, { file: { name: 'Letter-neat.docx' }, operations: [{ op: 'replace_text', find: 'Start', replace: 'Opening' }] });
    assert.equal(turn.cards.length, 1, 'one card per name in a turn');
    const next = kit.nextTurn(turn);

    const first = /** @type {any} */ (await kit.inspect(next, { file: { name: 'Letter-neat.docx', version: 1 }, view: 'overview' }));
    assert.equal(first.error, undefined, first.error);
    assert.equal(first.file.name, 'Letter.docx');
    assert.equal(first.file.version, 1);

    const v3 = /** @type {any} */ (await kit.edit(next, { file: { name: 'Letter-neat.docx' }, operations: [{ op: 'replace_text', find: 'Opening', replace: 'Hello' }] }));
    assert.equal(v3.version, 3);
    assert.deepEqual(kit.files.get(upload.storageKey), original, 'the upload is never changed');
});

test('a version the line does not have names the versions it does have', async () => {
    const { kit, turn } = await chat();
    await kit.edit(turn, { file: { name: 'Letter.docx' }, saveAs: 'Letter-neat.docx', operations: EDIT });
    const out = /** @type {any} */ (await kit.inspect(turn, { file: { name: 'Letter-neat.docx', version: 7 }, view: 'overview' }));
    assert.match(out.error, /has no version 7\. Its versions are: 1, 2\./);
});

test('a file edited under its own name keeps no line on its card', async () => {
    const { kit, turn } = await chat();
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name: 'Letter.docx' }, operations: EDIT }));
    assert.equal(out.version, 2);
    assert.equal(out.file.officeOf.line, undefined);
});
