// @typecheck
/**
 * office_inspect and office_edit on a Word file, end to end at the tool level: a kept upload is
 * looked into and changed, and the person gets THEIR file back with only the asked change.
 *
 *   - the stored version differs from the original only in the declared parts; the original
 *     stays as it was; the card carries the version and what it was made from
 *   - a second edit in the same turn stays in version 2 (one request, one version); the next turn's makes version 3
 *   - a refusal stores nothing; another person's key is never read; an incognito chat stores nothing
 *   - names from the metadata appear only in the metadata view
 *   - a signed file needs the acknowledgement, and the signature goes once
 *   - an unresolved privacy placeholder is refused; the version and operation caps hold
 *
 * Run: cd server && node --test integrations/officeFileTools.word.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../testUtils/ooxmlFixtures');
const M = require('../testUtils/ooxmlMetaFixtures');
const { assertPackageDiff, partText } = require('../testUtils/ooxmlPackageDiff');
const { officeKit } = require('../testUtils/officeToolKit');

const FILE = { name: 'report.docx' };

/** A kit with one kept Word upload, and the first turn after it. @param {Buffer} bytes @param {Parameters<typeof officeKit>[0]} [opts] */
function chatWith(bytes, opts) {
    const kit = officeKit(opts);
    const upload = kit.upload('report.docx', bytes);
    return { kit, upload, turn: kit.turn([{ role: 'user', content: 'here', attachments: [upload] }]) };
}

/** The id of the first outline paragraph whose text is `text`. @param {any} outline @param {string} text */
const paragraphId = (outline, text) => outline.blocks.find((/** @type {any} */ b) => b.type === 'paragraph' && b.text === text)?.id;

test('inspect, then edit: version 2 changes only the paragraph, the original stays, the card says what it is', async () => {
    const original = await F.richDocx();
    const { kit, upload, turn } = chatWith(original);
    const outline = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'outline' }));
    assert.equal(outline.file.version, 1);
    const id = paragraphId(outline, 'Closing paragraph');
    assert.ok(id, 'the outline gives the paragraph an id');

    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'set_paragraph_text', paragraphId: id, text: 'Closing words' }] }));
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.version, 2);
    assert.equal(out.madeFrom, 'report.docx v1');
    assert.deepEqual(out.file.officeOf.derivedFrom, { name: 'report.docx', version: 1 });
    assert.equal(out.file.officeOf.version, 2);
    assert.equal(out.file.name, 'report.docx');
    assert.equal(out.file.kind, 'word');
    assert.ok(out.file.officeOf.storageKey.startsWith('users/u1/documents/'), 'stored under the person\'s own prefix');
    assert.ok(out.file.url.startsWith('/api/storage/file/'), 'downloaded through the storage proxy');

    const v2 = kit.bytesOf(out.file);
    assertPackageDiff(original, v2, { touched: ['word/document.xml'] });
    assert.ok(partText(v2, 'word/document.xml').includes('Closing words'));
    assert.deepEqual(kit.files.get(upload.storageKey), original, 'the original is untouched');
});

test('a second edit in the same turn stays version 2 (made from version 1); the next turn makes version 3', async () => {
    const original = await F.richDocx();
    const { kit, upload, turn } = chatWith(original);
    const first = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Closing paragraph', replace: 'Closing text' }] }));
    const second = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Closing text', replace: 'Final text' }] }));
    assert.equal(second.file.officeOf.version, 2);
    assert.deepEqual(second.file.officeOf.derivedFrom, { name: 'report.docx', version: 1 });
    assert.equal(second.madeFrom, 'report.docx v1');
    assert.equal(second.sameVersion, 'Version 2 holds all 2 edits of this turn: describe them together, once.');
    assert.ok(second.file.officeOf.lastChange.includes(';'), 'the files list keeps both edits');
    assertPackageDiff(kit.bytesOf(first.file), kit.bytesOf(second.file), { touched: ['word/document.xml'] });
    assert.equal(turn.cards.length, 1, 'within one turn the newest version takes the earlier card\'s place');
    assert.deepEqual(kit.files.get(upload.storageKey), original, 'the upload is untouched');

    const next = kit.nextTurn(turn);
    const look = /** @type {any} */ (await kit.inspect(next, { file: FILE, view: 'outline' }));
    assert.equal(look.file.version, 2, 'a name finds its latest version');
    assert.ok(paragraphId(look, 'Final text'));
    const third = /** @type {any} */ (await kit.edit(next, { file: FILE, operations: [{ op: 'replace_text', find: 'Final text', replace: 'Last text' }] }));
    assert.equal(third.file.officeOf.version, 3);
    const v1 = /** @type {any} */ (await kit.inspect(next, { file: { name: 'report.docx', version: 1 }, view: 'outline' }));
    assert.ok(paragraphId(v1, 'Closing paragraph'), 'version 1 is still the upload');
});

test('a same-turn edit naming the original version cannot replace the first edit', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const first = await kit.edit(turn, { operations: [{ op: 'replace_text', find: 'Closing paragraph', replace: 'New ending' }] });
    const stale = await kit.edit(turn, { file: { ...FILE, version: 1 }, operations: [{ op: 'replace_text', find: 'Closing paragraph', replace: 'Old branch' }] });
    assert.match(String(stale.error), /newer version/);
    assert.deepEqual(turn.cards, [first.file]);
    assert.match(partText(kit.bytesOf(first.file), 'word/document.xml'), /New ending/);
});

test('replace text and bold the exact replacement in one version', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const out = await kit.edit(turn, { operations: [
        { op: 'replace_text', find: 'Closing paragraph', replace: 'New ending' },
        { op: 'format_runs', find: 'New ending', bold: true },
    ] });
    assert.equal(out.version, 2);
    assert.deepEqual(out.notChanged, []);
    assert.match(partText(kit.bytesOf(out.file), 'word/document.xml'), /<w:b\b[^>]*\/>[^]*?<w:t[^>]*>New ending<\/w:t>/);
});

test('a saved batch with a missing formatting target is marked incomplete', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const result = await kit.edit(turn, { operations: [
        { op: 'replace_text', find: 'Closing paragraph', replace: 'New ending' },
        { op: 'format_runs', find: 'Missing sentence', bold: true },
    ] });
    assert.equal(result.version, 2);
    assert.equal(result.editIncomplete, true);
    assert.equal(require('../core/tools/toolOutcome.mts').storedOutcome(result).failed, true);
});

test('two edits at the same time on one file run one after the other', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const [a, b] = /** @type {any[]} */ (await Promise.all([
        kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Closing paragraph', replace: 'One' }] }),
        kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Opening' }] }),
    ]));
    assert.equal(a.file.officeOf.version, 2);
    assert.equal(b.file.officeOf.version, 2, 'one turn, one version');
    const text = partText(kit.bytesOf(b.file), 'word/document.xml');
    assert.ok(text.includes('>One<') && text.includes('Opening'), 'the second edit was made on the first one\'s version');
});

test('a refusal stores nothing and says why', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const before = kit.files.size;
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }, { op: 'delete_paragraph', paragraphId: 'p999@00000000' }] }));
    assert.equal(typeof out.error, 'string');
    assert.equal(out.stored, false);
    assert.equal(kit.files.size, before, 'nothing was stored');
    assert.equal(turn.cards.length, 0);
});

test('another person\'s key is never read, even when a sidecar names it', async () => {
    const kit = officeKit();
    const foreign = kit.upload('report.docx', await F.richDocx(), { owner: 'u2' });
    const turn = kit.turn([{ role: 'user', attachments: [foreign] }], { uploads: [foreign] });
    const look = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'overview' }));
    assert.match(look.error, /nothing to open|no file/i);
    const change = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'a', replace: 'b' }] }));
    assert.equal(typeof change.error, 'string');
});

test('an incognito chat stores nothing; looking into a file is still allowed', async () => {
    const kit = officeKit();
    const upload = kit.upload('report.docx', await F.richDocx());
    const turn = kit.turn([{ role: 'user', attachments: [upload] }], { incognito: true });
    const before = kit.files.size;
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }] }));
    assert.match(out.error, /incognito chat keeps nothing/);
    assert.equal(kit.files.size, before);
    const look = /** @type {any} */ (await kit.inspect(turn, { file: FILE, view: 'overview' }));
    assert.equal(look.error, undefined);
});

test('people\'s names from the metadata appear only in the metadata view', async () => {
    const { kit, turn } = chatWith(await M.docxWithPeople());
    const overview = JSON.stringify(await kit.inspect(turn, { file: FILE, view: 'overview' }));
    const metadata = JSON.stringify(await kit.inspect(turn, { file: FILE, view: 'metadata' }));
    for (const name of ['Ada Example', 'Bob Sample']) {
        assert.ok(!overview.includes(name), `${name} is not in the overview`);
        assert.ok(metadata.includes(name), `${name} is in the metadata view`);
    }
    assert.match(overview, /"comments":2/);
});

test('a signed file needs the acknowledgement; then the signature goes, once, and the result says so', async () => {
    const original = await F.withSignature(await F.richDocx());
    const { kit, turn } = chatWith(original);
    const ops = [{ op: 'replace_text', find: 'Closing paragraph', replace: 'Closing text' }];
    const refused = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: ops }));
    assert.match(refused.error, /digitally signed/);
    assert.equal(turn.cards.length, 0);

    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: ops, acknowledge: ['signature_removed'] }));
    assert.equal(out.error, undefined, out.error);
    const removed = ['_xmlsignatures/origin.sigs', '_xmlsignatures/sig1.xml', '_xmlsignatures/_rels/origin.sigs.rels'];
    assertPackageDiff(original, kit.bytesOf(out.file), { touched: ['word/document.xml', '_rels/.rels', '[Content_Types].xml'], removed });
    assert.equal(out.warnings.filter((/** @type {any} */ w) => w.detail.includes('signature')).length, 1, 'said once');
});

test('a value that still holds a privacy placeholder is not written', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Acme review', replace: 'Reviewed by [person_3]' }] }));
    assert.match(out.error, /Operation 1 still holds the privacy placeholder \[person_3\]/);
    assert.equal(turn.cards.length, 0);
});

test('the version cap and the operation cap hold', async () => {
    const { kit, turn } = chatWith(await F.richDocx(), { limits: { maxVersions: 1, maxOps: 2 } });
    const tooMany = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [1, 2, 3].map((n) => ({ op: 'replace_text', find: `x${n}`, replace: 'y' })) }));
    assert.match(tooMany.error, /at most 2 operations/);
    const first = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }] }));
    assert.equal(first.file.officeOf.version, 2);
    const sameTurn = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Start', replace: 'Begin' }] }));
    assert.equal(sameTurn.version, 2, 'a later edit in the same turn makes no new version, so the cap does not stop it');
    const next = kit.nextTurn(turn);
    const second = /** @type {any} */ (await kit.edit(next, { file: FILE, operations: [{ op: 'replace_text', find: 'Begin', replace: 'Go' }] }));
    assert.match(second.error, /already has 1 changed versions/);
});

test('a Word edit and a property change in one call make ONE version', async () => {
    const original = await F.richDocx();
    const { kit, turn } = chatWith(original);
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [
        { op: 'replace_text', find: 'Closing paragraph', replace: 'Closing words' },
        { op: 'set_properties', title: 'Annual report' },
    ] }));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.applied.map((/** @type {any} */ a) => a.i), [1, 2]);
    const v2 = kit.bytesOf(out.file);
    assert.ok(partText(v2, 'docProps/core.xml').includes('Annual report'));
    assert.equal(turn.cards.length, 1);
});

test('a file that fails the malware check is not changed', async () => {
    const { kit, turn } = chatWith(await F.richDocx(), { clean: false });
    const out = /** @type {any} */ (await kit.edit(turn, { file: FILE, operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }] }));
    assert.match(out.error, /malware check/);
    assert.equal(kit.scanned.length, 1);
});

test('saveAs keeps the format\'s extension and refuses a name the chat already has', async () => {
    const { kit, turn } = chatWith(await F.richDocx());
    const copy = /** @type {any} */ (await kit.edit(turn, { file: FILE, saveAs: 'report final', operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Start' }] }));
    assert.equal(copy.file.name, 'report final.docx');
    assert.deepEqual(copy.file.officeOf.derivedFrom, { name: 'report.docx', version: 1 });
    const occupied = kit.upload('Occupied.docx', await F.richDocx());
    turn.officeFiles.uploads = () => [occupied];
    const clash = /** @type {any} */ (await kit.edit(turn, { file: FILE, saveAs: 'Occupied.docx', operations: [{ op: 'replace_text', find: 'Closing paragraph', replace: 'Start' }] }));
    assert.match(clash.error, /already has a file called/);
});

test('both tools classify as internal, so their results pass the tool-result privacy step as other content does', () => {
    const { classifyToolClass } = require('../core/privacy/orgShield');
    assert.equal(classifyToolClass('office_inspect', {}), 'internal');
    assert.equal(classifyToolClass('office_edit', {}), 'internal');
});
