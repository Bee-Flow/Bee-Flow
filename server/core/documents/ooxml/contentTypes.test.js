'use strict';
/**
 * core/documents/ooxml/contentTypes.mts withDefault, and addPart of package.mts using it for media:
 * the Default for an extension is added once, next to the other Defaults, and a part whose type an
 * existing Default does not give gets an Override.
 *
 * Run: cd server && node --test core/documents/ooxml/contentTypes.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { withDefault, parseContentTypes } = require('./contentTypes.mts');
const { openPackage } = require('./package.mts');
const { pptxgenjsPptx, editPart } = require('../../../testUtils/ooxmlFixtures');
const { assertPackageDiff, assertPackageConsistent, partText } = require('../../../testUtils/ooxmlPackageDiff');

const TYPES = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/a.xml" ContentType="application/x"/></Types>';

test('withDefault adds a Default after the last one, once, matching the extension without case', () => {
    const once = withDefault(TYPES, 'PNG', 'image/png');
    assert.equal(once, TYPES.replace('<Override', '<Default Extension="png" ContentType="image/png"/><Override'));
    assert.equal(withDefault(once, 'png', 'image/png'), once);
    assert.equal(withDefault(once, 'Png', 'image/x-other'), once, 'an existing Default is never changed');
    assert.equal(parseContentTypes(once).defaults.get('png'), 'image/png');
});

test('withDefault on content types without a Default puts it first', () => {
    const bare = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/a.xml" ContentType="application/x"/></Types>';
    assert.equal(withDefault(bare, 'jpeg', 'image/jpeg'), bare.replace('<Override', '<Default Extension="jpeg" ContentType="image/jpeg"/><Override'));
});

test('addPart: a media extension without a Default gets one, added once; a clashing Default means an Override', async () => {
    const original = await pptxgenjsPptx();
    const before = await editPart(original, '[Content_Types].xml', (t) => t.replace('<Default Extension="png" ContentType="image/png"/>', ''));
    const pkg = await openPackage(before);
    pkg.addPart('ppt/media/new1.png', Buffer.from('89504e470d0a1a0a', 'hex'), { contentType: 'image/png' });
    pkg.addPart('ppt/media/new2.png', Buffer.from('89504e470d0a1a0a', 'hex'), { contentType: 'image/png' });
    pkg.addPart('ppt/media/new3.jpg', Buffer.from('ffd8ffe0', 'hex'), { contentType: 'image/jpeg' });
    const after = await pkg.toBuffer();
    assertPackageDiff(before, after, { touched: ['[Content_Types].xml'], added: ['ppt/media/new1.png', 'ppt/media/new2.png', 'ppt/media/new3.jpg'] });
    await assertPackageConsistent(after, before);
    const types = partText(after, '[Content_Types].xml');
    assert.equal(types.split('Extension="png"').length - 1, 1, 'one Default for png');
    const reopened = await openPackage(after);
    assert.equal(reopened.contentType('ppt/media/new2.png'), 'image/png');
    assert.equal(reopened.contentType('ppt/media/new3.jpg'), 'image/jpeg', 'the jpg Default says image/jpg, so the part gets an Override');
    assert.ok(reopened.contentTypes().overrides.has('ppt/media/new3.jpg'));
    assert.equal(reopened.contentTypes().overrides.has('ppt/media/new1.png'), false, 'the Default gives the png parts their type');
});
