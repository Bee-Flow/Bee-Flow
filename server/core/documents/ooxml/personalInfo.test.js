'use strict';
/**
 * core/documents/ooxml/personalInfo.mts and the 'meta.edit' worker job: set_properties and
 * remove_personal_info, with proof of what changed (declared parts only, everything outside the
 * spliced spans identical) and what was left.
 *
 * Run: cd server && node --test core/documents/ooxml/personalInfo.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const worker = require('./worker.mts');
const pool = require('../documentParsePool');
const { openPackage } = require('./package.mts');
const F = require('../../../testUtils/ooxmlFixtures');
const MF = require('../../../testUtils/ooxmlMetaFixtures');
const MEDIA = require('../../../testUtils/mediaFixtures');
const D = require('../../../testUtils/ooxmlPackageDiff');

test.after(() => pool.closeDocumentParsePool());

function edit(buffer, args) {
    return worker.runOoxmlJobInProcess({ handler: 'meta.edit', buffer, args });
}

async function inspect(buffer) {
    return (await worker.runOoxmlJobInProcess({ handler: 'meta.inspect', buffer, args: {} })).result;
}

/** Spans of every occurrence of `needle` in `text`. */
function occurrences(text, needle) {
    const out = [];
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) out.push({ start: at, end: at + needle.length });
    return out;
}

test('set_properties changes the named elements by splices and nothing else', async () => {
    const before = await F.exceljsXlsx();
    const out = await edit(before, { op: 'set_properties', title: 'Q3 & <plan>', creator: 'Ada Example' });
    assert.equal(out.result.op, 'set_properties');
    assert.deepEqual(out.result.changes, [
        { group: 'core', property: 'title', before: '', after: 'Q3 & <plan>', action: 'changed' },
        { group: 'core', property: 'creator', before: 'Unknown', after: 'Ada Example', action: 'changed' },
    ]);
    assert.deepEqual(out.result.summary, ['Changed title.', 'Changed creator.']);
    const text = D.partText(before, 'docProps/core.xml');
    const titleAt = text.indexOf('<dc:title>') + '<dc:title>'.length;
    const creatorAt = text.indexOf('<dc:creator>') + '<dc:creator>'.length;
    D.assertPackageDiff(before, out.output, {
        touched: ['docProps/core.xml'],
        spans: { 'docProps/core.xml': [{ start: titleAt, end: titleAt }, { start: creatorAt, end: creatorAt + 'Unknown'.length }] },
    });
    assert.equal(D.partText(out.output, 'docProps/core.xml'), text.replace('<dc:title></dc:title>', '<dc:title>Q3 &amp; &lt;plan&gt;</dc:title>').replace('Unknown</dc:creator>', 'Ada Example</dc:creator>'));
    const { metadata } = await inspect(out.output);
    assert.deepEqual([metadata.document.title, metadata.people.creator, metadata.people.lastModifiedBy], ['Q3 & <plan>', 'Ada Example', 'Unknown']);
});

test('set_properties adds a missing element, and fills a self-closing properties part', async () => {
    const before = await F.docxLibraryDocx();
    const out = await edit(before, { op: 'set_properties', title: 'Plan', company: 'Example Holdings', manager: 'Cy Tester' });
    assert.deepEqual(out.result.changes.map((c) => [c.property, c.action]), [['title', 'added'], ['company', 'added'], ['manager', 'added']]);
    assert.deepEqual(out.changes, { touched: ['docProps/core.xml', 'docProps/app.xml'], added: [], removed: [] });
    D.assertPackageDiff(before, out.output, { touched: ['docProps/core.xml', 'docProps/app.xml'] });
    const core = D.partText(before, 'docProps/core.xml');
    const end = core.indexOf('</cp:coreProperties>');
    assert.equal(D.partText(out.output, 'docProps/core.xml'), `${core.slice(0, end)}<dc:title>Plan</dc:title>${core.slice(end)}`);
    const app = D.partText(before, 'docProps/app.xml');
    assert.equal(app.endsWith('/>'), true);
    assert.equal(D.partText(out.output, 'docProps/app.xml'), `${app.slice(0, -2)}><Company>Example Holdings</Company><Manager>Cy Tester</Manager></Properties>`);
    const { metadata } = await inspect(out.output);
    assert.deepEqual([metadata.document.title, metadata.people.company, metadata.people.manager], ['Plan', 'Example Holdings', 'Cy Tester']);
});

test('set_properties creates the property parts a file lacks, with content type and relationship', async () => {
    const before = await F.zipWithEntries(F.minimalXlsxEntries());
    const out = await edit(before, { op: 'set_properties', title: 'Plan', company: 'Example Holdings', custom: { Project: 'Alpha' } });
    assert.deepEqual(out.changes, { touched: ['[Content_Types].xml', '_rels/.rels'], added: ['docProps/core.xml', 'docProps/app.xml', 'docProps/custom.xml'], removed: [] });
    D.assertPackageDiff(before, out.output, { touched: out.changes.touched, added: out.changes.added });
    D.assertPackageConsistent(out.output, before);
    const pkg = await openPackage(out.output);
    assert.deepEqual(['docProps/core.xml', 'docProps/app.xml', 'docProps/custom.xml'].map((p) => pkg.contentType(p)), [
        'application/vnd.openxmlformats-package.core-properties+xml',
        'application/vnd.openxmlformats-officedocument.extended-properties+xml',
        'application/vnd.openxmlformats-officedocument.custom-properties+xml',
    ]);
    const { metadata } = await inspect(out.output);
    assert.deepEqual([metadata.document.title, metadata.people.company, metadata.custom.properties], ['Plan', 'Example Holdings', [{ name: 'Project', type: 'lpwstr', value: 'Alpha' }]]);
});

test('set_properties on custom properties: add, change, remove, typed values, new ids after the highest', async () => {
    const before = await MF.withDocProps(await F.exceljsXlsx(), { custom: [{ name: 'Project', value: 'Alpha' }, { name: 'Cost centre', value: '4200', type: 'i4' }, { name: 'Keep', value: 'me' }] });
    const out = await edit(before, { op: 'set_properties', custom: { Project: 'Beta', 'Cost centre': null, Count: 12, Ratio: 0.5, Done: true, Missing: null } });
    assert.deepEqual(out.result.changes.map((c) => [c.property, c.action]), [['Project', 'changed'], ['Cost centre', 'removed'], ['Count', 'added'], ['Ratio', 'added'], ['Done', 'added']]);
    assert.deepEqual(out.result.unchanged, ['Missing']);
    const text = D.partText(out.output, 'docProps/custom.xml');
    assert.ok(text.includes('name="Count"><vt:i4>12</vt:i4>'));
    assert.ok(text.includes('name="Ratio"><vt:r8>0.5</vt:r8>'));
    assert.ok(text.includes('name="Done"><vt:bool>true</vt:bool>'));
    assert.ok(text.includes('pid="5" name="Count"') && text.includes('pid="6" name="Ratio"') && text.includes('pid="7" name="Done"'));
    const { metadata } = await inspect(out.output);
    assert.deepEqual(metadata.custom.properties.map((p) => [p.name, p.type, p.value]), [['Project', 'lpwstr', 'Beta'], ['Keep', 'lpwstr', 'me'], ['Count', 'i4', '12'], ['Ratio', 'r8', '0.5'], ['Done', 'bool', 'true']]);
});

test('a value with markup or control characters is written as text and reads back as text', async () => {
    const hostile = '</dc:title><x:evil xmlns:x="u"/> & ]]> \u0007\u0000';
    const out = await edit(await F.exceljsXlsx(), { op: 'set_properties', title: hostile, custom: { 'a"b\'<c>': hostile } });
    assert.ok(await openPackage(out.output), 'the result is a package whose parts parse');
    const { metadata } = await inspect(out.output);
    const expected = '</dc:title><x:evil xmlns:x="u"/> & ]]> ';
    assert.equal(metadata.document.title, expected);
    assert.deepEqual(metadata.custom.properties, [{ name: 'a"b\'<c>', type: 'lpwstr', value: expected }]);
    assert.equal(D.partText(out.output, 'docProps/core.xml').includes('<x:evil'), false);
});

test('set_properties refuses what it cannot carry out, with a plain sentence, before writing anything', async () => {
    const buffer = await F.exceljsXlsx();
    const refused = async (args, sentence) => {
        await assert.rejects(edit(buffer, { op: 'set_properties', ...args }), (err) => err.code === 'invalid_job' && err.message.includes(sentence), JSON.stringify(args));
    };
    await refused({ colour: 'red' }, 'The property "colour" cannot be set.');
    await refused({ title: 5 }, 'The title has to be text.');
    await refused({ title: 'For [person_1]' }, 'privacy placeholder');
    await refused({ custom: { 'MSIP_Label_11111111-2222-3333-4444-555555555555_Enabled': 'false' } }, 'Sensitivity labels');
    await refused({ custom: { Ok: 'fine', Bad: { nested: true } } }, 'has to be text, a number, true/false or null');
    await refused({ custom: { Bad: Number.NaN } }, 'not a usable number');
    await refused({ custom: { ['x'.repeat(256)]: 'v' } }, '1 to 255 characters');
    await refused({ custom: [] }, 'custom properties have to be');
});

test('a value that is already there is not rewritten, and the file is not written back', async () => {
    const out = await edit(await F.exceljsXlsx(), { op: 'set_properties', creator: 'Unknown', lastModifiedBy: 'Unknown' });
    assert.equal(out.output, null);
    assert.deepEqual([out.result.changes, out.result.unchanged, out.result.summary], [[], ['creator', 'lastModifiedBy'], ['Nothing needed changing.']]);
});

test('remove_personal_info on a Word file: names cleared or renamed everywhere, labels kept, the people part gone', async () => {
    const before = await MF.docxWithPeople();
    const out = await edit(before, { op: 'remove_personal_info' });
    assert.deepEqual(out.result.removed, [
        'Cleared the author name.', 'Cleared the name of the person who saved the file last.', 'Removed the date the file was last printed.', 'Reset the revision number to 1.',
        'Cleared the company name.', 'Cleared the manager name.', 'Cleared the template path.', 'Reset the total editing time to 0 minutes.',
        'Removed 2 custom properties.',
        'Renamed 2 comment authors to "Author" (and their initials to "A").', 'Renamed 2 authors of tracked changes to "Author".',
        'Removed the list of people that Word keeps for comments and changes (word/people.xml).',
    ]);
    assert.deepEqual(out.result.left, [
        'The text, tables and pictures of the file were not changed: a name written in the content stays.',
        'Sensitivity labels (1) were kept: removing a label can break the organisation\'s policy.',
        'The dates and times of comments and tracked changes were kept.',
        'The hyperlink base address was kept: it decides where relative links go.',
    ]);
    assert.deepEqual(out.result.counts, { commentAuthors: 2, trackedChangeAuthors: 2, namesRewritten: 7, customProperties: 2, peopleParts: 1 });
    assert.deepEqual(out.changes.removed, ['word/people.xml']);
    assert.deepEqual([...out.changes.touched].sort(), ['[Content_Types].xml', 'docProps/app.xml', 'docProps/core.xml', 'docProps/custom.xml', 'word/_rels/document.xml.rels', 'word/comments.xml', 'word/document.xml']);
    const spans = {};
    for (const part of ['word/document.xml', 'word/comments.xml']) {
        const text = D.partText(before, part);
        spans[part] = [...occurrences(text, 'Ada Example'), ...occurrences(text, 'Bob Sample'), ...occurrences(text, 'w:initials="AE"').map((s) => ({ start: s.start + 12, end: s.end - 1 })), ...occurrences(text, 'w:initials="BS"').map((s) => ({ start: s.start + 12, end: s.end - 1 }))];
    }
    D.assertPackageDiff(before, out.output, { touched: out.changes.touched, removed: ['word/people.xml'], spans: { 'word/document.xml': spans['word/document.xml'], 'word/comments.xml': spans['word/comments.xml'] } });
    D.assertPackageConsistent(out.output, before);
    const { metadata, flags } = await inspect(out.output);
    assert.deepEqual(metadata.people, { commentAuthors: [{ name: 'Author', count: 2 }], commentInitials: ['A'], trackedChangeAuthors: [{ name: 'Author', count: 3 }], otherNames: [], accounts: [] });
    assert.deepEqual([metadata.document.revision, metadata.document.totalTimeMinutes, metadata.document.lastPrinted, metadata.document.title], ['1', 0, undefined, 'Quarterly plan']);
    assert.deepEqual([metadata.custom.properties, metadata.labels.length, metadata.labels[0].name], [[], 1, 'Confidential']);
    assert.equal(flags.personalMetadata, true, 'the name "Author" is still a name in the file');
    const pkg = await openPackage(out.output);
    assert.equal(pkg.hasPart('word/people.xml'), false);
    assert.equal(pkg.relationships('word/document.xml').some((r) => r.type.endsWith('/people')), false);
});

test('remove_personal_info with keepCustom leaves custom.xml as it was', async () => {
    const before = await MF.docxWithPeople();
    const out = await edit(before, { op: 'remove_personal_info', keepCustom: true });
    assert.equal(out.changes.touched.includes('docProps/custom.xml'), false);
    assert.ok(out.result.left.includes('Custom properties were kept, as asked.'));
    assert.equal(out.result.counts.customProperties, 0);
    assert.equal((await inspect(out.output)).metadata.custom.properties.length, 2);
});

test('remove_personal_info on a workbook: comment authors, the persons list and the file-sharing user', async () => {
    const before = await MF.xlsxWithPeople();
    const out = await edit(before, { op: 'remove_personal_info' });
    assert.ok(out.result.removed.includes('Renamed 2 comment authors to "Author" (and their initials to "A").'));
    assert.ok(out.result.removed.includes('Made the list of people behind comments anonymous (names, initials and account ids).'));
    assert.ok(out.result.removed.includes('Renamed the user name in the workbook\'s file-sharing settings.'));
    assert.deepEqual(out.changes.removed, []);
    D.assertPackageDiff(before, out.output, { touched: out.changes.touched });
    const { metadata } = await inspect(out.output);
    assert.deepEqual(metadata.people.commentAuthors, [{ name: 'Author', count: 2 }]);
    assert.deepEqual(metadata.people.otherNames, [{ name: 'Author', count: 1, role: 'workbook_user' }]);
    assert.deepEqual(metadata.people.accounts, [{ name: 'Author', userId: 'Author', providerId: 'None' }]);
    assert.equal(D.partText(out.output, 'xl/workbook.xml'), D.partText(before, 'xl/workbook.xml').replace('Eli Sample', 'Author'));
});

test('remove_personal_info on a deck: both kinds of comment authors become anonymous', async () => {
    const before = await MF.pptxWithPeople();
    const out = await edit(before, { op: 'remove_personal_info' });
    D.assertPackageDiff(before, out.output, { touched: out.changes.touched });
    const { metadata } = await inspect(out.output);
    assert.deepEqual(metadata.people.commentAuthors, [{ name: 'Author', count: 1 }]);
    assert.deepEqual(metadata.people.accounts, [{ name: 'Author', initials: 'A' }, { name: 'Author', initials: 'A', userId: 'Author', providerId: 'None' }]);
    assert.deepEqual([metadata.people.creator, metadata.people.lastModifiedBy, metadata.people.company], [undefined, undefined, undefined]);
});

test('a second run finds nothing to do and writes nothing', async () => {
    const first = await edit(await MF.docxWithPeople(), { op: 'remove_personal_info' });
    const second = await edit(first.output, { op: 'remove_personal_info' });
    assert.deepEqual([second.output, second.result.nothingToRemove, second.result.removed], [null, true, []]);
});

test('remove_personal_info with images: pictures are cleaned with the same pixels; the others are left and named', async () => {
    const photo = await MEDIA.jpegWithExif();
    const png = await MEDIA.pngWithMetadata();
    const base = await MF.withMedia(await MF.withMedia(await MF.withMedia(await F.exceljsXlsx(), 'xl/media/photo.jpeg', photo, 'jpeg', 'image/jpeg'), 'xl/media/note.png', png, 'png', 'image/png'), 'xl/media/broken.tiff', Buffer.from('II*\0garbage'), 'tiff', 'image/tiff');
    const out = await edit(base, { op: 'remove_personal_info', images: true });
    assert.deepEqual(out.result.images.cleaned.map((c) => c.part), ['xl/media/photo.jpeg', 'xl/media/note.png']);
    assert.deepEqual(out.result.images.skipped, [{ part: 'xl/media/broken.tiff', reason: 'it could not be read safely' }]);
    assert.ok(out.result.removed.includes('Took the metadata (camera, date, position) out of 2 pictures.'));
    assert.ok(out.result.left.includes('The picture xl/media/broken.tiff was left as it is: it could not be read safely.'));
    D.assertPackageDiff(base, out.output, { touched: out.changes.touched });
    assert.ok(out.changes.touched.includes('xl/media/photo.jpeg') && !out.changes.touched.includes('xl/media/broken.tiff'));
    const zip = await require('jszip').loadAsync(out.output);
    for (const [part, original] of [['xl/media/photo.jpeg', photo], ['xl/media/note.png', png]]) {
        const cleaned = await zip.file(part).async('nodebuffer');
        const [a, b] = [await sharp(original).raw().toBuffer({ resolveWithObject: true }), await sharp(cleaned).raw().toBuffer({ resolveWithObject: true })];
        assert.deepEqual([b.info.width, b.info.height], [a.info.width, a.info.height]);
        assert.ok(a.data.equals(b.data), `${part}: same pixels`);
    }
    const { metadata } = await inspect(out.output);
    assert.deepEqual(metadata.images.withMetadata, []);
});

test('without the images option the pictures are not touched, and the result says so', async () => {
    const base = await MF.withMedia(await F.exceljsXlsx(), 'xl/media/photo.jpeg', await MEDIA.jpegWithExif(), 'jpeg', 'image/jpeg');
    const out = await edit(base, { op: 'remove_personal_info' });
    assert.equal(out.changes.touched.includes('xl/media/photo.jpeg'), false);
    assert.ok(out.result.left.includes('Pictures inside the file were not checked: ask for them to be cleaned to remove camera, date and position data.'));
    assert.equal(out.result.images, null);
});

test('what is left behind is said: preview picture, custom data parts, editing-session ids', async () => {
    let buffer = await F.docxLibraryDocx();
    buffer = await MF.changePart(buffer, 'word/settings.xml', (xml) => { const at = xml.indexOf('</w:settings>'); return `${xml.slice(0, at)}<w:rsids><w:rsidRoot w:val="00112233"/></w:rsids>${xml.slice(at)}`; });
    buffer = await F.injectParts(buffer, { set: { 'customXml/item1.xml': '<a/>', 'docProps/thumbnail.jpeg': await MEDIA.plainJpeg() }, defaults: { jpeg: 'image/jpeg' } });
    buffer = await F.addRelationshipXml(buffer, '_rels/.rels', '<Relationship Id="rIdThumb" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/>');
    const out = await edit(buffer, { op: 'remove_personal_info' });
    assert.ok(out.result.left.includes('Editing-session ids (rsid) were left: they hold no names, and removing them would rewrite most of the document.'));
    assert.ok(out.result.left.includes('The small preview picture of the first page was kept: it shows what the first page shows.'));
    assert.ok(out.result.left.includes('Custom data parts (customXml) were kept: they can hold names from a document management system.'));
});

test('options of the wrong kind and unknown operations are refused', async () => {
    const buffer = await F.exceljsXlsx();
    await assert.rejects(edit(buffer, { op: 'remove_personal_info', images: 'yes' }), { code: 'invalid_job', message: 'The option "images" has to be true or false.' });
    await assert.rejects(edit(buffer, { op: 'shred' }), { code: 'invalid_job' });
    await assert.rejects(edit(buffer, null), { code: 'invalid_job' });
});

test('a DOCTYPE in a property part reaches the edit as the typed error of the package engine', async () => {
    await assert.rejects(edit(await F.withDoctype(await F.exceljsXlsx(), 'docProps/core.xml'), { op: 'remove_personal_info' }), { code: 'xml_doctype' });
});

test('through the parse worker pool: the edited package comes back as bytes', async () => {
    const buffer = await MF.docxWithPeople();
    const viaPool = await worker.runOoxmlJob({ handler: 'meta.edit', buffer, args: { op: 'remove_personal_info' } });
    assert.ok(Buffer.isBuffer(viaPool.output));
    assert.deepEqual(viaPool.changes.removed, ['word/people.xml']);
    assert.equal((await inspect(viaPool.output)).metadata.people.commentAuthors[0].name, 'Author');
});
