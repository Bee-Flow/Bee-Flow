'use strict';
/**
 * core/documents/ooxml/metadata.mts and the 'meta.inspect' worker job: the document properties,
 * the people named in the content, custom properties and labels, the metadata of embedded pictures,
 * read from packages built in the test with known values.
 *
 * Run: cd server && node --test core/documents/ooxml/metadata.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const worker = require('./worker.mts');
const pool = require('../documentParsePool');
const F = require('../../../testUtils/ooxmlFixtures');
const MF = require('../../../testUtils/ooxmlMetaFixtures');
const MEDIA = require('../../../testUtils/mediaFixtures');

test.after(() => pool.closeDocumentParsePool());

async function inspect(buffer, args = {}) {
    const out = await worker.runOoxmlJobInProcess({ handler: 'meta.inspect', buffer, args });
    assert.equal(out.output, null, 'reading never writes');
    return out.result;
}

test('docx: core, app and custom properties, comment and tracked-change authors, the people part, the label', async () => {
    const { metadata, sourceHash } = await inspect(await MF.docxWithPeople());
    assert.equal(typeof sourceHash, 'string');
    assert.equal(metadata.format, 'docx');
    assert.deepEqual(metadata.document, {
        title: 'Quarterly plan', subject: 'Planning', description: 'A <draft> & more', language: 'en-GB', keywords: 'plan, budget', revision: '7',
        lastPrinted: '2026-01-10T10:00:00Z', category: 'Finance', contentStatus: 'Draft', created: '2026-01-02T03:04:05Z', modified: '2026-02-03T04:05:06Z',
        application: 'Example Office', appVersion: '16.0300', hyperlinkBase: 'https://intranet.example.invalid/', totalTimeMinutes: 42,
        pages: 3, words: 120, characters: 700, paragraphs: 9, lines: 20,
    });
    assert.deepEqual(metadata.people, {
        creator: 'Ada Example', lastModifiedBy: 'Bob Sample', company: 'Example Holdings', manager: 'Cy Tester', template: 'C:\\Users\\ada\\Templates\\plan.dotx',
        commentAuthors: [{ name: 'Ada Example', count: 1 }, { name: 'Bob Sample', count: 1 }],
        commentInitials: ['AE', 'BS'],
        trackedChangeAuthors: [{ name: 'Bob Sample', count: 2 }, { name: 'Ada Example', count: 1 }],
        otherNames: [],
        accounts: [
            { name: 'Ada Example', userId: 'S::ada@example.invalid::00000000-0000-0000-0000-000000000001', providerId: 'AD' },
            { name: 'Bob Sample', userId: 'Bob Sample', providerId: 'None' },
        ],
    });
    assert.deepEqual(metadata.custom, { properties: [{ name: 'Project', type: 'lpwstr', value: 'Alpha' }, { name: 'Cost centre', type: 'i4', value: '4200' }], total: 7 });
    assert.deepEqual(metadata.labels, [{
        id: '11111111-2222-3333-4444-555555555555', source: 'custom', properties: 5, enabled: 'true', name: 'Confidential',
        setDate: '2026-01-02T03:04:05Z', method: 'Privileged', siteId: '99999999-8888-7777-6666-555555555555',
    }]);
    assert.equal(metadata.truncated, false);
});

test('xlsx: comment authors, the persons part and the user of the workbook file sharing', async () => {
    const { metadata } = await inspect(await MF.xlsxWithPeople());
    assert.equal(metadata.format, 'xlsx');
    assert.deepEqual(metadata.people.commentAuthors, [{ name: 'Cy Tester', count: 1 }, { name: 'Di Sample', count: 1 }]);
    assert.deepEqual(metadata.people.otherNames, [{ name: 'Eli Sample', count: 1, role: 'workbook_user' }]);
    assert.deepEqual(metadata.people.accounts, [{ name: 'Cy Tester', userId: 'S::cy@example.invalid::00000000-0000-0000-0000-000000000011', providerId: 'AD' }]);
});

test('pptx: comment authors of both kinds', async () => {
    const { metadata } = await inspect(await MF.pptxWithPeople());
    assert.equal(metadata.format, 'pptx');
    assert.deepEqual(metadata.people.commentAuthors, [{ name: 'Fay Example', count: 1 }]);
    assert.deepEqual(metadata.people.commentInitials, ['FE']);
    assert.deepEqual(metadata.people.accounts, [
        { name: 'Fay Example', initials: 'FE' },
        { name: 'Gus Sample', initials: 'GS', userId: 'S::gus@example.invalid::00000000-0000-0000-0000-000000000021', providerId: 'AD' },
    ]);
});

test('a package with no property parts gives empty facts, not an error', async () => {
    const { metadata, flags } = await inspect(await F.zipWithEntries(F.minimalXlsxEntries()));
    assert.deepEqual(metadata.document, {});
    assert.deepEqual([metadata.people.commentAuthors, metadata.people.accounts, metadata.custom.total, metadata.labels], [[], [], 0, []]);
    assert.equal(flags.personalMetadata, false);
});

test('the property parts are found through the package relationships, not by name', async () => {
    const buffer = await MF.docxWithPeople();
    const zip = await require('jszip').loadAsync(buffer);
    const core = await zip.file('docProps/core.xml').async('string');
    const renamed = await F.injectParts(buffer, { remove: ['docProps/core.xml'], set: { 'meta/props-a.xml': core }, overrides: { 'meta/props-a.xml': 'application/vnd.openxmlformats-package.core-properties+xml' } });
    const rels = (await (await require('jszip').loadAsync(renamed)).file('_rels/.rels').async('string')).split('docProps/core.xml').join('meta/props-a.xml');
    const out = await F.injectParts(renamed, { set: { '_rels/.rels': rels } });
    const { metadata } = await inspect(out);
    assert.equal(metadata.people.creator, 'Ada Example');
    assert.equal(metadata.document.title, 'Quarterly plan');
});

test('markup, entities and control characters in a value come back as plain text', async () => {
    const core = await MF.withDocProps(await F.exceljsXlsx(), { core: { title: '</dc:title><x:evil xmlns:x="u"/> &amp; <![CDATA[<b>]]>', creator: 'Ada\u0085 Example' } });
    const { metadata } = await inspect(core);
    assert.equal(metadata.document.title, '</dc:title><x:evil xmlns:x="u"/> &amp; <![CDATA[<b>]]>');
    assert.equal(metadata.people.creator, 'Ada Example', 'control characters are dropped');
    const entity = await F.injectParts(await F.exceljsXlsx(), { set: { 'docProps/core.xml': '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>&lt;script&gt;alert(1)&lt;/script&gt;&#x9;tab</dc:title></cp:coreProperties>' } });
    assert.equal((await inspect(entity)).metadata.document.title, '<script>alert(1)</script>\ttab');
    const raw = await F.injectParts(await F.exceljsXlsx(), { set: { 'docProps/core.xml': '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>a\u0007b</dc:title></cp:coreProperties>' } });
    await assert.rejects(inspect(raw), { code: 'malformed_xml' });
});

test('names in comments are decoded text too', async () => {
    const buffer = await MF.changePart(await MF.xlsxWithPeople(), 'xl/comments1.xml', (xml) => xml.split('Cy Tester').join('O&apos;Brien &amp; &lt;Co&gt;'));
    const { metadata } = await inspect(buffer);
    assert.equal(metadata.people.commentAuthors[0].name, "O'Brien & <Co>");
});

test('a DOCTYPE in a property part is refused as the typed error of the package engine', async () => {
    await assert.rejects(inspect(await F.withDoctype(await F.exceljsXlsx(), 'docProps/core.xml')), { code: 'xml_doctype', detail: 'docProps/core.xml' });
    await assert.rejects(inspect(await F.withDoctype(await MF.docxWithPeople(), 'docProps/custom.xml')), { code: 'xml_doctype' });
});

test('an oversized custom.xml is capped by the inspect limits, and by the package limits', async () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ name: `Prop${i}`, value: 'v'.repeat(40) }));
    const buffer = await MF.withDocProps(await F.exceljsXlsx(), { custom: many });
    const saved = { rows: process.env.OFFICE_INSPECT_MAX_ROWS, chars: process.env.OFFICE_INSPECT_MAX_CHARS, part: process.env.OFFICE_PACKAGE_MAX_PART_BYTES };
    try {
        process.env.OFFICE_INSPECT_MAX_ROWS = '3';
        const capped = (await inspect(buffer)).metadata;
        assert.deepEqual([capped.custom.properties.length, capped.custom.total, capped.truncated], [3, 50, true]);
        delete process.env.OFFICE_INSPECT_MAX_ROWS;
        process.env.OFFICE_INSPECT_MAX_CHARS = '60';
        const short = (await inspect(buffer)).metadata;
        assert.equal(short.truncated, true);
        assert.ok(short.custom.properties.every((p) => p.value.length <= 60));
        process.env.OFFICE_PACKAGE_MAX_PART_BYTES = '1000';
        await assert.rejects(inspect(buffer), { code: 'package_limits' });
    } finally {
        for (const [key, value] of [['OFFICE_INSPECT_MAX_ROWS', saved.rows], ['OFFICE_INSPECT_MAX_CHARS', saved.chars], ['OFFICE_PACKAGE_MAX_PART_BYTES', saved.part]]) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
    }
});

test('pictures inside the file: camera, date and whether a position is recorded; coordinates only when asked', async () => {
    const jpeg = await MEDIA.jpegWithExif();
    const buffer = await MF.withMedia(await MF.withMedia(await F.exceljsXlsx(), 'xl/media/photo.jpeg', jpeg, 'jpeg', 'image/jpeg'), 'xl/media/plain.png', await MEDIA.plainPng(), 'png', 'image/png');
    const { metadata } = await inspect(buffer);
    assert.equal(metadata.images.total, 2);
    assert.equal(metadata.images.withMetadata.length, 1, 'a picture with nothing in it is not listed');
    const [photo] = metadata.images.withMetadata;
    assert.deepEqual(
        { part: photo.part, make: photo.make, model: photo.model, artist: photo.artist, capturedAt: photo.capturedAt, gpsPresent: photo.gpsPresent, latitude: photo.latitude },
        { part: 'xl/media/photo.jpeg', make: 'ExampleCam', model: 'EX-1', artist: 'Ada Example', capturedAt: '2026-01-05T10:20:30', gpsPresent: true, latitude: undefined },
    );
    const withCoordinates = (await inspect(buffer, { coordinates: true })).metadata.images.withMetadata[0];
    assert.ok(Math.abs(withCoordinates.latitude - 52.375) < 1e-9);
    assert.equal((await inspect(buffer, { images: false })).metadata.images.total, 0);
});

test('the job refuses options of the wrong kind with a plain sentence', async () => {
    await assert.rejects(inspect(await F.exceljsXlsx(), { images: 'yes' }), (err) => err.code === 'invalid_job' && err.message === 'The option "images" has to be true or false.');
    await assert.rejects(inspect(await F.exceljsXlsx(), 'x'), { code: 'invalid_job' });
});

test('through the parse worker pool: the same result on a worker thread', async () => {
    const buffer = await MF.docxWithPeople();
    const viaPool = await worker.runOoxmlJob({ handler: 'meta.inspect', buffer });
    assert.deepEqual(viaPool.result, await inspect(buffer));
});
