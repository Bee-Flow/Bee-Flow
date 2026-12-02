'use strict';
/**
 * core/documents/ooxml/xlsx insert_picture: a oneCellAnchor picture in the sheet's drawing (a
 * new drawing part with its relationship and <drawing r:id> when the sheet has none), the
 * picture stored once per workbook, the rest of the package byte-identical; read back by
 * exceljs.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/picture.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { openPackage } = require('../package.mts');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { applyXlsxEdits } = require('./edit.mts');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');

/** A small PNG as the tool layer hands it to the engine. */
async function picture(color = '#0F766E', name = 'logo.png') {
    const bytes = await sharp({ create: { width: 40, height: 20, channels: 3, background: color } }).png().toBuffer();
    return { bytes: new Uint8Array(bytes), contentType: 'image/png', widthPx: 40, heightPx: 20, sha256: createHash('sha256').update(bytes).digest('hex'), name };
}

test('a sheet without a drawing gets one: drawing part, relationships, <drawing> in schema order, the picture once', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const image = await picture();
    const ops = [
        { op: 'insert_picture', sheet: 'Hours', anchor: 'F2', image, width: 120 },
        { op: 'insert_picture', anchor: 'Hours!F8', image },
    ];
    const { after, result } = await editAndCheck(before, ops, {
        expect: {
            touched: ['xl/worksheets/sheet1.xml', '[Content_Types].xml'],
            added: ['xl/drawings/drawing2.xml', 'xl/drawings/_rels/drawing2.xml.rels', 'xl/media/image1.png', 'xl/worksheets/_rels/sheet1.xml.rels'],
        },
    });
    const sheet = partText(after, 'xl/worksheets/sheet1.xml');
    assert.ok(sheet.includes('<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></worksheet>'), sheet.slice(-300));
    const drawing = partText(after, 'xl/drawings/drawing2.xml');
    assert.equal(drawing.split('<xdr:oneCellAnchor').length, 3, 'two pictures');
    assert.ok(drawing.includes('<xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="1143000" cy="571500"/>'), '120 × 60 px from the proportions');
    assert.ok(drawing.includes('<xdr:cNvPr id="3" name="Picture 3" descr="logo.png"/>'), 'ids differ');
    assert.equal(partText(after, 'xl/drawings/_rels/drawing2.xml.rels').split('<Relationship ').length, 2, 'one relationship to the one picture');
    assert.ok(partText(after, '[Content_Types].xml').includes('<Default Extension="png" ContentType="image/png"/>'));
    assert.deepEqual(result.changed, ['Hours!F2', 'Hours!F8']);
    assert.deepEqual(result.after, ['Hours!F2 picture logo.png 120×60 px', 'Hours!F8 picture logo.png 40×20 px']);
    const ws = (await reopen(after)).exceljs.getWorksheet('Hours');
    const images = ws.getImages();
    assert.equal(images.length, 2);
    assert.equal(images[0].range.tl.nativeCol, 5);
    assert.equal(images[0].range.tl.nativeRow, 1);
});

test('a sheet with a drawing (a chart) gets the picture in the same drawing; the chart stays', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'insert_picture', sheet: 'Chart', anchor: 'A20', image: await picture() }], {
        expect: { touched: ['xl/drawings/drawing1.xml', 'xl/drawings/_rels/drawing1.xml.rels', '[Content_Types].xml'], added: ['xl/media/image1.png'] },
    });
    const drawing = partText(after, 'xl/drawings/drawing1.xml');
    assert.ok(drawing.includes('chart'), 'the chart is still in the drawing');
    assert.ok(drawing.includes('<xdr:oneCellAnchor'));
    assert.equal(partText(after, 'xl/worksheets/sheet2.xml'), partText(before, 'xl/worksheets/sheet2.xml'));
});

test('a picture the workbook already holds is not stored again; a second drawing links to it', async () => {
    const image = await picture();
    const first = await editAndCheck(await fx.spreadsheetToolXlsx(), [{ op: 'insert_picture', sheet: 'Hours', anchor: 'F2', image }]);
    const pkg = await openPackage(first.after);
    const out = applyXlsxEdits(pkg, { operations: [{ op: 'insert_picture', sheet: 'Chart', anchor: 'B2', image }] }, { media: new Map([[image.sha256, 'xl/media/image1.png']]) });
    assert.equal(out.result.ok, true, JSON.stringify(out.result));
    const changes = pkg.changes();
    assert.deepEqual(changes.added, []);
    assert.ok(partText(await pkg.toBuffer(), 'xl/drawings/_rels/drawing1.xml.rels').includes('Target="../media/image1.png"'));
});

test('insert_picture refusals name the field and carry the signature', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const image = await picture();
    for (const [op, words] of [
        [{ op: 'insert_picture', sheet: 'Hours', image }, 'needs "anchor"'],
        [{ op: 'insert_picture', sheet: 'Hours', anchor: 'B2', image: 'asset:img_x' }, 'was not resolved to a picture'],
        [{ op: 'insert_picture', sheet: 'Hours', anchor: 'B2', image, width: -3 }, '"width" must be'],
    ]) {
        const refused = await editRefused(before, [op]);
        assert.ok(refused.message.includes(words) && refused.message.includes('Signature: insert_picture'), refused.message);
    }
});
