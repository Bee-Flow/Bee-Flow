'use strict';

/**
 * The pictures in a document's text: data: pictures and asset references are found wherever they stand, the printed
 * width an <img> asks for is read from its style or width attribute, and replacing spans leaves the rest as written.
 * The limits come from the environment, with 0 meaning unlimited.
 *
 * Run: cd server && node --test core/documents/pictures/pictureTokens.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { findDataImages, findAssetRefs, refsIn, replaceSpans, placedWidthMm, lengthMm } = require('./pictureTokens.mts');
const { documentPictureLimits, pixelsFor, sizeText } = require('./limits.mts');

test('data: pictures are found in src, srcset and CSS url(), with their type', () => {
    const html = '<img src="data:image/png;base64,iVBOR="> <img srcset="data:image/JPEG;base64,/9j/ 2x"><div style="background:url(data:image/webp;base64,UklG)"></div>';
    const found = findDataImages(html);
    assert.deepEqual(found.map((f) => [f.mime, f.base64]), [['image/png', 'iVBOR='], ['image/jpeg', '/9j/'], ['image/webp', 'UklG']]);
    assert.equal(html.slice(found[0].start, found[0].end), 'data:image/png;base64,iVBOR=');
});

test('a data: picture of another type, or without base64, is not a picture to take out', () => {
    assert.deepEqual(findDataImages('<img src="data:image/bmp;base64,Qk0="><img src="data:image/svg+xml;utf8,<svg/>">'), []);
    assert.equal(findDataImages('url(data:image/svg+xml;base64,PHN2Zy8+)')[0].mime, 'image/svg+xml');
});

test('asset references are found by id; a longer word or a too short id is no reference', () => {
    const text = 'src="asset:img_0123456789abcdef01234567" url(asset:img_abcdef12) asset:img_12 asset:img_abcdef12xyz';
    assert.deepEqual(findAssetRefs(text).map((r) => r.id), ['img_0123456789abcdef01234567', 'img_abcdef12']);
    assert.deepEqual(refsIn('asset:img_abcdef12 and asset:img_abcdef12'), ['img_abcdef12']);
});

test('replacing spans keeps every other character as written', () => {
    const text = '<p>a</p><img src="X">';
    const at = text.indexOf('X');
    assert.equal(replaceSpans(text, [{ start: at, end: at + 1, value: 'asset:img_abcdef12' }]), '<p>a</p><img src="asset:img_abcdef12">');
});

test('the printed width comes from the style width, capped by max-width, else the width attribute', () => {
    const at = (html) => placedWidthMm(html, html.indexOf('data:'));
    assert.equal(at('<figure><img alt="x" src="data:image/png;base64,AA" style="display:block;width:58mm;height:auto"></figure>'), 58);
    assert.equal(at('<img src="data:image/png;base64,AA" style="width: 10cm; max-width: 80mm">'), 80);
    assert.equal(at('<img width="384" src="data:image/png;base64,AA">'), 101.6);
    assert.equal(Math.round(at('<img src="data:image/png;base64,AA" style="width:50%">')), 89);
    assert.equal(at('<img src="data:image/png;base64,AA" class="photo">'), null, 'the stylesheet may size it');
    assert.equal(at('<div style="width:20mm;background:url(data:image/png;base64,AA)"></div>'), null, 'not an <img>');
    assert.equal(lengthMm('auto'), null);
});

test('the limits come from the environment; 0 is unlimited and a bad value keeps the default', (t) => {
    const keys = ['DOCUMENT_MAX_BODY_KB', 'DOCUMENT_MAX_PICTURES', 'DOCUMENT_PICTURE_MAX_KB', 'DOCUMENT_PICTURE_DPI'];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    t.after(() => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
    for (const k of keys) delete process.env[k];
    assert.deepEqual(documentPictureLimits(), { bodyBytes: 512 * 1024, pictures: 40, pictureBytes: 4096 * 1024, dpi: 300 });
    Object.assign(process.env, { DOCUMENT_MAX_BODY_KB: '0', DOCUMENT_MAX_PICTURES: '3', DOCUMENT_PICTURE_MAX_KB: '0', DOCUMENT_PICTURE_DPI: '20' });
    assert.deepEqual(documentPictureLimits(), { bodyBytes: Infinity, pictures: 3, pictureBytes: Infinity, dpi: 300 });
    assert.equal(pixelsFor(58, 300), 685);
    assert.equal(sizeText(600 * 1024), '600 KB');
    assert.equal(sizeText(3.25 * 1024 * 1024), '3.3 MB');
});
