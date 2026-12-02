'use strict';
/**
 * core/documents/ooxml/docx: pictures put into a Word document. "Put our logo in the header and
 * this picture under the second heading" stores one media part per distinct picture, links it from
 * the part that shows it (the header's own relationships for the header, the document's for the
 * body), adds the png content type once, and leaves everything else as it was. replace_picture
 * keeps the frame and crops the new picture to fill it.
 *
 * Run: cd server && node --test core/documents/ooxml/docx/pictureEdit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { applyDocxEdit, editDocx } = require('./edit.mts');
const { inspectDocx } = require('./inspect.mts');
const D = require('../../../../testUtils/ooxmlDocxFixtures');
const F = require('../../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent, partText } = require('../../../../testUtils/ooxmlPackageDiff');

const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';

async function edit(buffer, operations, run = applyDocxEdit) {
    const pkg = await openPackage(buffer);
    const outcome = await run(pkg, { operations });
    return { ...outcome, out: outcome.changed ? await pkg.toBuffer() : null, changes: pkg.changes() };
}

const count = (text, needle) => text.split(needle).length - 1;
const headingId = async (buffer, n) => inspectDocx(await openPackage(buffer), { view: 'overview' }).headings[n - 1].id;

test('logo in the header and the same picture under the second heading: one media part, a relationship from each part, the png type once', async () => {
    const messy = await D.messyDocx();
    const logo = await D.pngOf(300, 100, 'logo.png');
    const second = await headingId(messy, 2);
    const r = await edit(messy, [
        { op: 'insert_picture', header: true, image: logo, width: 4, align: 'right' },
        { op: 'insert_picture', after: `p:${second}`, image: logo },
    ]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.deepEqual(r.changes.added.filter((p) => p.startsWith('word/media/')), ['word/media/image1.png']);
    assertPackageDiff(messy, r.out, { touched: r.changes.touched, added: r.changes.added, spans: r.spans });
    await assertPackageConsistent(r.out, messy);
    const headerRels = await partText(r.out, 'word/_rels/header1.xml.rels');
    const docRels = await partText(r.out, 'word/_rels/document.xml.rels');
    assert.equal(count(headerRels, IMAGE_REL), 1);
    assert.equal(count(docRels, `Type="${IMAGE_REL}" Target="media/image1.png"`), 1);
    const types = await partText(r.out, '[Content_Types].xml');
    assert.equal(count(types, 'Extension="png"'), 1);
    const header = await partText(r.out, 'word/header1.xml');
    assert.ok(header.includes('<w:jc w:val="right"/>') && header.includes('cx="1440000" cy="480000"'), header);
    const doc = await partText(r.out, 'word/document.xml');
    assert.ok(doc.indexOf('wp:docPr id=') > doc.indexOf(`w14:paraId="${second}"`), 'the picture follows the second heading');
    assert.match(r.result.applied[1].summary, /^Put logo\.png \(300×100\) after p:/);
    const view = inspectDocx(await openPackage(r.out), { view: 'styles' }).text;
    assert.match(view, /picture 2 "Bee Flow: picture 2" inline 7\.9×2\.6 in p:p7@/);
    assert.match(view, /picture 1 "Bee Flow: picture 1" inline 4×1\.3 in p:header1:p1@/);
});

test('a document without a header gets one: a header part, its relationship and the section\'s header reference', async () => {
    const plain = await D.noHeaderDocx();
    const r = await edit(plain, [{ op: 'insert_picture', header: true, image: await D.pngOf(200, 200, 'logo.png') }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.ok(r.changes.added.includes('word/header1.xml'), r.changes.added.join());
    assertPackageDiff(plain, r.out, { touched: r.changes.touched, added: r.changes.added, spans: r.spans });
    await assertPackageConsistent(r.out, plain);
    const doc = await partText(r.out, 'word/document.xml');
    const sect = doc.slice(doc.lastIndexOf('<w:sectPr'));
    assert.match(sect, /^<w:sectPr><w:headerReference xmlns:r="[^"]+" w:type="default" r:id="rId\d+"\/><w:pgSz/);
    const types = await partText(r.out, '[Content_Types].xml');
    assert.ok(types.includes('PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"'));
    const overview = inspectDocx(await openPackage(r.out), { view: 'overview' });
    assert.equal(overview.sections[0].headers[0].story, 'header1');
});

test('replace_picture keeps the frame and crops the new picture to fill it; a picture already in the file is not stored twice', async () => {
    const rich = await F.richDocx();
    const wide = await D.pngOf(400, 200, 'wide.png');
    const r = await edit(rich, [{ op: 'replace_picture', picture: '1', image: wide }], editDocx);
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assertPackageDiff(rich, r.out, { touched: r.changes.touched, added: r.changes.added, spans: r.spans });
    const doc = await partText(r.out, 'word/document.xml');
    assert.ok(doc.includes('<wp:extent cx="95250" cy="95250"/>'), 'the frame stays');
    assert.ok(doc.includes('<a:srcRect l="25000" r="25000"/>'), doc.slice(doc.indexOf('<pic:blipFill'), doc.indexOf('</pic:blipFill>')));
    const again = await edit(r.out, [{ op: 'insert_picture', after: `p:${await headingId(r.out, 1)}`, image: wide }], editDocx);
    assert.equal(again.result.ok, true);
    assert.deepEqual(again.changes.added, [], 'the same picture reuses its media part and relationship');
});

test('refusals: no image, an unknown picture, a place that is not a paragraph', async () => {
    const messy = await D.messyDocx();
    const none = await edit(messy, [{ op: 'insert_picture', header: true, image: 'asset:img_x' }]);
    assert.match(none.result.errors[0].message, /^Operation 1 \(insert_picture\): the image "asset:img_x" was not resolved/);
    const unknown = await edit(messy, [{ op: 'replace_picture', picture: '9', image: await D.pngOf(10, 10) }]);
    assert.match(unknown.result.errors[0].message, /there is no picture "9"\. Pictures: none\./);
    const where = await edit(messy, [{ op: 'insert_picture', image: await D.pngOf(10, 10) }]);
    assert.match(where.result.errors[0].message, /say where: "after":"p:<id>"/);
});
