'use strict';
/**
 * A picture cannot be checked for personal data (the Privacy Shield reads text). With the shield on, an uploaded
 * image is reported as "not checked" so the member is told, instead of assuming it was protected. DB-free: the image
 * is sent inline (no user id, so no storage upload).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { processAttachments } = require('./attachmentProcessor');

const image = { name: 'photo.png', type: 'image/png', content: 'data:image/png;base64,iVBORw0KGgo=' };

test('with the Privacy Shield on, an uploaded image is reported as not checked', async () => {
    const lastMsg = { role: 'user', content: 'what is on this?' };
    const { attachmentScanSummaries } = await processAttachments([image], lastMsg, null, { orgShield: { enabled: true } });
    assert.equal(attachmentScanSummaries.length, 1);
    assert.equal(attachmentScanSummaries[0].filename, 'photo.png');
    assert.equal(attachmentScanSummaries[0].reason, 'image_not_checked');
    assert.equal(attachmentScanSummaries[0].action, 'pass');
    assert.equal(attachmentScanSummaries[0].count, 0);
    // The image itself still goes: the member chose to send it.
    assert.ok(lastMsg.content.some(p => p.type === 'image_url'));
});

test('without the Privacy Shield there is nothing to report', async () => {
    const lastMsg = { role: 'user', content: 'what is on this?' };
    const { attachmentScanSummaries } = await processAttachments([image], lastMsg, null, {});
    assert.deepEqual(attachmentScanSummaries, []);
    const off = await processAttachments([image], { role: 'user', content: 'x' }, null, { orgShield: { enabled: false } });
    assert.deepEqual(off.attachmentScanSummaries, []);
});
