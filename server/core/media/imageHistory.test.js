'use strict';

/**
 * Turn 2 sees turn 1's image: an assistant message with stored images gets a
 * reference line in the text the AI reads, so "put this image in a document"
 * uses that image instead of generating a new one.
 *
 * Run: cd server && node --test core/media/imageHistory.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { withImageReferences, imageKeysOfMessages, needsImageReferences } = require('./imageHistory.mts');
const { hydrateHistoryAttachments } = require('../agentRuntime/historyHydrator');

test('an assistant message with an image carries its reference', () => {
    const out = withImageReferences('Here is your bee.', [{ url: '/api/storage/file/users/u1/images/img_1.png', ref: 'asset:img_0123456789abcdef01234567' }]);
    assert.equal(out, 'Here is your bee.\n\n[image generated: asset:img_0123456789abcdef01234567]');
});

test('without an asset reference the own storage URL is the reference; a data-only image has none', () => {
    assert.equal(withImageReferences('', [{ url: '/api/storage/file/users/u1/images/a.png' }]), '[image generated: /api/storage/file/users/u1/images/a.png]');
    assert.equal(withImageReferences('Hi', [{ data: 'AAAA', mimeType: 'image/png' }]), 'Hi');
    assert.equal(needsImageReferences({ role: 'user', images: [{ ref: 'asset:img_0123456789abcdef01234567' }] }), false);
});

test('the history the next turn reads contains the image of the turn before', async () => {
    const messages = [
        { role: 'user', content: 'Make an image of a bee' },
        { role: 'assistant', content: 'Done.', images: [{ url: '/api/storage/file/users/u1/images/img_1.png', ref: 'asset:img_0123456789abcdef01234567' }] },
        { role: 'user', content: 'Put this image in a new document' },
    ];
    await hydrateHistoryAttachments(messages, { userId: 'u1', skipLast: true });
    assert.match(String(messages[1].content), /\[image generated: asset:img_0123456789abcdef01234567\]/);
    assert.equal(messages[2].content, 'Put this image in a new document');
});

test('the own stored images of a conversation are found, generated and uploaded, never another user\'s', () => {
    const found = imageKeysOfMessages([
        { role: 'user', attachments: [{ name: 'logo.png', type: 'image/png', storageKey: 'users/u1/uploads/upload_1.png' }, { name: 'x.pdf', type: 'application/pdf', storageKey: 'users/u1/uploads/x.pdf' }] },
        { role: 'assistant', images: [{ url: '/api/storage/file/users/u1/images/img_2.png' }, { url: '/api/storage/file/users/u2/images/img_3.png' }] },
    ], 'u1');
    assert.deepEqual(found, [
        { key: 'users/u1/uploads/upload_1.png', origin: 'uploaded', mimeType: 'image/png' },
        { key: 'users/u1/images/img_2.png', origin: 'generated', mimeType: null },
    ]);
});

test('a slim client history gets the stored images of its assistant messages back, without their bytes', () => {
    const { mergeAttachmentSidecars } = require('../conversation/historyMerge');
    const client = [{ role: 'user', content: 'Make a bee' }, { role: 'assistant', content: 'Done.' }];
    const db = [
        { id: 'm1', role: 'user', content: 'Make a bee' },
        { id: 'm2', role: 'assistant', content: 'Done.', images: [{ data: 'AAAA', mimeType: 'image/png', url: '/api/storage/file/users/u1/images/a.png', ref: 'asset:img_0123456789abcdef01234567' }] },
    ];
    const merged = mergeAttachmentSidecars(client, db);
    assert.deepEqual(merged[1].images, [{ url: '/api/storage/file/users/u1/images/a.png', ref: 'asset:img_0123456789abcdef01234567' }]);
    assert.equal(merged[0].images, undefined);
});

test('madeImages: the asset refs of the assistant messages, oldest first, each once (the newest place wins)', () => {
    const { madeImages } = require('./imageHistory.mts');
    const messages = [
        { role: 'assistant', images: [{ ref: 'asset:img_a', filename: 'a.png' }, { url: '/api/storage/file/x' }] },
        { role: 'user', images: [{ ref: 'asset:img_user' }] },
        { role: 'assistant', images: [{ ref: 'asset:img_b' }, { ref: 'asset:img_a', filename: 'a.png' }] },
    ];
    assert.deepEqual(madeImages(messages), [{ ref: 'asset:img_b' }, { ref: 'asset:img_a', name: 'a.png' }]);
    assert.deepEqual(madeImages(null), []);
});
