'use strict';
// A picture in a direct chat with the Privacy Shield on is reported as "not checked" (the shield reads text).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const storageStore = require('../../../stores/storageStore');
const { processAttachment } = require('./attachmentFormats');

const image = { name: 'photo.png', type: 'image/png', content: 'data:image/png;base64,iVBORw0KGgo=' };
function ctx(shield) {
    return {
        userId: 'u1', adapter: { supportsVision: () => true }, modelId: 'm', config: {}, shield,
        contentParts: [], persistedAttachments: [], summaries: [], pushAttachment: async () => {}, scan: async (t) => t,
    };
}

test('with the Privacy Shield on, a picture is reported as not checked and still sent', async (t) => {
    t.mock.method(storageStore, 'isAvailable', () => false);
    const c = ctx({ enabled: true });
    await processAttachment(image, c);
    assert.equal(c.summaries.length, 1);
    assert.equal(c.summaries[0].reason, 'image_not_checked');
    assert.ok(c.contentParts.some(p => p.type === 'image_url'));
});

test('without the Privacy Shield nothing is reported', async (t) => {
    t.mock.method(storageStore, 'isAvailable', () => false);
    const c = ctx(null);
    await processAttachment(image, c);
    assert.deepEqual(c.summaries, []);
});
