const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { VisionImages } = require('./aiPhotos.mts');

const jpeg = (bytes) => ({ mimeType: 'image/jpeg', base64: bytes.toString('base64') });
const bytesOf = (block) => Buffer.from(block.image_url.url.split(',')[1], 'base64');
const png = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };

// Each corner has its own colour. Odd dimensions catch rounding at the edges.
const width = 2049;
const height = 1201;
const colours = ['#ff0000', '#00ff00', '#0000ff', '#ffffff'];
async function corners(orientation = 1) {
    const patches = colours.map((background, i) => ({
        input: { create: { width: 1024, height: 600, channels: 3, background } },
        left: i % 2 ? 1025 : 0, top: i >= 2 ? 601 : 0,
    }));
    return jpeg(await sharp({ create: { width, height, channels: 3, background: '#222' } })
        .composite(patches).withMetadata({ orientation }).jpeg().toBuffer());
}

test('default: upright photos keep their bytes, rotated photos keep their displayed size', async () => {
    const batch = new VisionImages(30, false);
    const normal = await corners();
    const [original] = await batch.add([normal], normal.mimeType, 1);
    assert.equal(bytesOf(original).toString('base64'), normal.base64);
    const [rotated] = await batch.add([await corners(6)], normal.mimeType, 2);
    const meta = await sharp(bytesOf(rotated)).metadata();
    assert.deepEqual([meta.width, meta.height, meta.orientation], [height, width, undefined]);
    assert.deepEqual(await batch.extra(Infinity), []);
});

test('detail views use the upright corners and all four refer back to the same attachment', async () => {
    const batch = new VisionImages(30, true);
    const shot = await corners(6);
    await batch.add([shot], shot.mimeType, 3);
    await batch.add([shot], shot.mimeType, 4);
    const views = await batch.extra(16 * 1024 * 1024);
    assert.equal(views.length, 8);
    assert.equal(batch.remaining, 24);
    assert.deepEqual(await batch.extra(Infinity), []);
    const expected = [[0, 0, 255], [255, 0, 0], [255, 255, 255], [0, 255, 0]];
    for (const [i, name] of ['top left', 'top right', 'bottom left', 'bottom right'].entries()) {
        assert.ok(views[2 * i].text.includes(`Attachment 3, ${name}`));
        const view = sharp(bytesOf(views[2 * i + 1]));
        const meta = await view.metadata();
        assert.deepEqual([meta.width, meta.height], [661, 1127]);
        const pixel = await view.extract({ left: 300, top: 500, width: 1, height: 1 }).raw().toBuffer();
        assert.ok(expected[i].every((v, j) => Math.abs(pixel[j] - v) < 5), name);
    }
});

test('large views keep the centre in all four corners and cap the longest side', async () => {
    const bytes = await sharp({ create: { width: 4096, height: 2048, channels: 3, background: 'black' } })
        .composite([{ input: { create: { width: 64, height: 64, channels: 3, background: 'white' } } }])
        .png().toBuffer();
    const batch = new VisionImages(5, true);
    await batch.add([{ mimeType: 'image/png', base64: bytes.toString('base64') }], 'image/png', 1);
    const views = await batch.extra(Infinity);
    assert.equal(batch.remaining, 0);
    for (let i = 0; i < 4; i++) {
        const view = sharp(bytesOf(views[i * 2 + 1]));
        const meta = await view.metadata();
        assert.deepEqual([meta.width, meta.height], [1536, 768]);
        const left = Math.round(meta.width * (i % 2 ? 1 : 10) / 11);
        const top = Math.round(meta.height * (i >= 2 ? 1 : 10) / 11);
        const pixel = await view.extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
        assert.ok(pixel[0] > 250);
    }
});

test('full images and document pages take priority over optional views under both limits', async () => {
    const shot = await corners();
    const batch = new VisionImages(5, true);
    await batch.add([shot], shot.mimeType, 1);
    const pages = await batch.add([png, png], 'application/pdf', 2);
    assert.equal(pages.length, 2);
    assert.equal(batch.remaining, 2);
    assert.deepEqual(await batch.extra(Infinity), []);
    const tight = new VisionImages(5, true);
    const receipt = { sourceId: 'doc_a', index: 2, images: 1 };
    const [label] = await tight.add([shot], shot.mimeType, 1, receipt);
    assert.equal(label.text, '[doc_a] [Attachment 3, full image]');
    assert.deepEqual(await tight.extra(Buffer.byteLength(shot.base64, 'base64') + 1), []);
    assert.equal(tight.remaining, 4);
    assert.equal(receipt.images, 1);
});

test('small, unreadable and animated images keep their original bytes without extra views', async () => {
    const batch = new VisionImages(30, true);
    const small = jpeg(await sharp({ create: { width: 30, height: 50, channels: 3, background: 'white' } }).jpeg().toBuffer());
    const frames = Buffer.alloc(2050 * 20 * 3);
    frames.fill(255, frames.length / 2);
    const animated = await sharp(frames, { raw: { width: 2050, height: 20, pageHeight: 10, channels: 3 } })
        .webp({ delay: [120, 120] }).toBuffer();
    assert.equal((await sharp(animated).metadata()).pages, 2);
    for (const image of [small, png, { mimeType: 'image/webp', base64: animated.toString('base64') }]) {
        const [, block] = await batch.add([image], image.mimeType, 1);
        assert.equal(block.image_url.url, `data:${image.mimeType};base64,${image.base64}`);
    }
    assert.deepEqual(await batch.extra(Infinity), []);
});

test('both AI steps keep identically named photos in order and send the views in a single request', async (t) => {
    const { Readable } = require('node:stream');
    const runtime = require('./aiRuntime');
    const { aiExtractStep, aiGenerateStep } = require('./actionExecutor/aiSteps');
    const storage = require('../stores/storageStore');
    const files = new Map();
    for (const width of [400, 2100, 800]) {
        const jpg = await sharp({ create: { width, height: 800, channels: 3, background: '#978' } }).jpeg().toBuffer();
        files.set(String(width), jpg);
    }
    t.mock.method(require('../stores/studioAppDataStore'), 'getAttachment', async (id) => ({
        sha256: id, scanned: true, mimeType: 'image/jpeg',
    }));
    t.mock.method(storage, 'buildStudioAppAttachmentKey', (_owner, _app, id) => id);
    t.mock.method(storage, 'streamFile', async id => ({ stream: Readable.from([files.get(id)]) }));
    t.mock.method(runtime, 'resolveOwnerModel', async () => ({ modelId: 'test', supportsVision: true, options: {} }));
    t.mock.method(runtime, 'groundWithKB', async () => ({ context: '', chunks: [] }));
    const generate = t.mock.method(runtime, 'runTextWithTools', async () => ({ text: 'Example' }));
    const extract = t.mock.method(runtime, 'runStructuredWithTools', async () => ({ structured: { rows: [{ title: 'Example' }] } }));
    const app = { id: 'example', userId: 'owner' };
    const ctx = { viewerId: 'owner', role: 'owner', vars: {}, formValues: {} };
    const source = { kind: 'static', value: Array.from(files.keys(), fileId => ({ kind: 'studio_attachment', fileId, name: 'photo.jpg' })) };
    const settings = { documentMode: 'images', photoDetails: true, sourceReport: true };
    const reply = await aiGenerateStep(app, {}, { ...settings, attachments: source, prompt: 'Read the label.' }, ctx);
    const rows = await aiExtractStep(app, {}, { ...settings, source, schema: [{ name: 'title', type: 'string' }] }, ctx);
    for (const [call, result] of [[generate, reply.result], [extract, rows.result]]) {
        const { documents, selected, read, partial } = result.sourceReport;
        assert.deepEqual([selected, read, partial], [3, 3, false]);
        assert.deepEqual(documents.map(d => [d.fileId, d.images, d.pages]), [['400', 1, null], ['2100', 5, null], ['800', 1, null]]);
        assert.equal(call.mock.callCount(), 1);
        const { user } = call.mock.calls[0].arguments[2];
        const labels = user.flatMap((part, i) => part.type === 'image_url' ? [user[i - 1].text] : []);
        assert.equal(labels.length, 7);
        assert.deepEqual(labels.slice(0, 3), documents.map(d => `[${d.sourceId}] [Attachment ${d.index + 1}, full image]`));
        assert.ok(labels.slice(3).every(label => label.startsWith(`[${documents[1].sourceId}] [Attachment 2,`) && label.includes('close-up')));
    }
});
