/**
 * create_document's basedOn (integrations/documentBasedOn.mts): a file of the chat, resolved like an office file
 * reference, kept in the new document's settings with its storage key and hash; the house style is off unless asked.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveBasedOn, newDocumentSettings } = require('./documentBasedOn.mts');

const FILES = [
    { name: 'Offerte.pdf', kind: 'pdf', state: 'readable', storageKey: 'users/alice/uploads/1_Offerte.pdf', packageHash: 'h1' },
    { name: 'Logo.png', kind: 'image', state: 'readable', storageKey: 'users/alice/images/logo.png' },
    { name: 'Theirs.pdf', kind: 'pdf', state: 'readable', storageKey: 'users/bob/uploads/Theirs.pdf' },
    { name: 'Plan.docx', kind: 'document', state: 'readable', storageKey: 'users/alice/uploads/Plan.docx', format: 'docx' },
];
const ctx = { chatFiles: FILES, officeFiles: null };
const deps = { hashOf: async (file) => `hashed:${file.name}` };

test('a file of the chat by name: its key, version and hash', async () => {
    assert.deepStrictEqual(await resolveBasedOn({ name: 'offerte.pdf' }, ctx, 'alice', deps), {
        basedOn: { name: 'Offerte.pdf', version: 1, storageKey: 'users/alice/uploads/1_Offerte.pdf', sha256: 'h1' },
    });
    assert.deepStrictEqual((await resolveBasedOn('Plan.docx', ctx, 'alice', deps)).basedOn.sha256, 'hashed:Plan.docx', 'hashed when the upload kept none');
    assert.strictEqual(await resolveBasedOn(undefined, ctx, 'alice', deps), null);
});

test('no such file, a picture, or somebody else\'s file is refused with a sentence', async () => {
    assert.match((await resolveBasedOn({ name: 'Nope.pdf' }, ctx, 'alice', deps)).error, /^basedOn: There is no file called "Nope.pdf"/);
    assert.match((await resolveBasedOn({ name: 'Logo.png' }, ctx, 'alice', deps)).error, /is a picture/);
    assert.match((await resolveBasedOn({ name: 'Theirs.pdf' }, ctx, 'alice', deps)).error, /no file called/);
});

test('the settings: basedOn kept, the house style off unless asked for; without basedOn as before', async () => {
    const made = await newDocumentSettings({ basedOn: { name: 'Offerte.pdf' } }, ctx, 'alice', deps);
    assert.deepStrictEqual(made.settings, { houseStyle: false, basedOn: { name: 'Offerte.pdf', version: 1, storageKey: 'users/alice/uploads/1_Offerte.pdf', sha256: 'h1' } });
    assert.strictEqual(made.houseStyle, false);
    assert.match(made.lines[0], /keep its own branding.*document_download/);
    const asked = await newDocumentSettings({ basedOn: { name: 'Offerte.pdf' }, useHouseStyle: true }, ctx, 'alice', deps);
    assert.deepStrictEqual([asked.houseStyle, 'houseStyle' in asked.settings], [true, false]);
    assert.deepStrictEqual(await newDocumentSettings({}, ctx, 'alice', deps), { settings: {}, houseStyle: true, lines: [] });
    assert.deepStrictEqual((await newDocumentSettings({ useHouseStyle: false }, ctx, 'alice', deps)).settings, { houseStyle: false });
});
