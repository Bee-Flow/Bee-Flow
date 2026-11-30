'use strict';

/**
 * The `image` field type of a document template: its value is an embedded
 * picture (a data: URL, made from an image reference by the tools or the form),
 * and the filled document shows it as a picture, never as text.
 *
 * Run: cd server && node --test core/documents/documentContract.image.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeContract, prepareDocument, typeValid } = require('./documentContract');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const doc = (bodyHtml, parameters, docType = 'quote') => ({ id: 'd1', versionId: 'v1', name: 'Quote', docType, bodyHtml, settings: { contract: { parameters } } });

test('image is a field type a template can declare', () => {
    const c = normalizeContract({ parameters: [{ key: 'photo', type: 'image', label: 'Product photo' }] });
    assert.equal(c.parameters[0].type, 'image');
});

test('an image value is an embedded picture of a known type, nothing else', () => {
    const p = { key: 'photo', type: 'image' };
    assert.equal(typeValid(p, PNG), true);
    assert.equal(typeValid(p, 'asset:img_0123456789abcdef01234567'), false, 'a reference is resolved before it is stored');
    assert.equal(typeValid(p, 'data:image/png;base64,AA"><script>'), false);
    assert.equal(typeValid(p, 'data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(typeValid(p, 'https://example.com/x.png'), false);
});

test('the filled document shows the picture where the field is', () => {
    const fill = prepareDocument(doc('<p>{{client}}</p><div class="photo">{{photo}}</div>', [
        { key: 'client', type: 'text' }, { key: 'photo', type: 'image', label: 'Product "A" photo' },
    ]), { client: 'Acme <b>', photo: PNG });
    assert.equal(fill.valid, true);
    assert.match(fill.bodyHtml, /<p>Acme &lt;b&gt;<\/p>/);
    assert.ok(fill.bodyHtml.includes(`<img class="doc-image" src="${PNG}" alt="Product &quot;A&quot; photo"`));
});

test('a wrong image value is named, and never printed', () => {
    const fill = prepareDocument(doc('<div>{{photo}}</div>', [{ key: 'photo', type: 'image', required: true }]), { photo: 'not a picture' });
    assert.equal(fill.valid, false);
    assert.ok(fill.issues.some((i) => i.key === 'photo' && i.code === 'type'));
});
