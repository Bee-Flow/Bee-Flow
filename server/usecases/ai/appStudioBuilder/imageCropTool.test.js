'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const sharp = require('sharp');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { applyToolCall } = require('../../../appStudio/builderTools');
const { prepareAppCropTool, prepareAppViewTool, seams } = require('./imageCropTool.mts');

test('crop a canvas component by ID, save the copy and replace its source', async (t) => {
    const source = await sharp({ create: { width: 120, height: 60, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const app = { id: 'app-1', userId: 'owner' };
    const draft = { appId: app.id, userId: app.userId, def: emptyDefinition('Crop demo') };
    const parentId = draft.def.screens[0].sections[0].id;
    const { added } = await applyToolCall('app_add_components', {
        parentId, components: [{ type: 'image', props: { src: 'asset:original' } }],
    }, draft);
    const nodeId = added[0].id;

    t.mock.method(seams, 'apps', () => ({ getStudioApp: async () => app }));
    t.mock.method(seams, 'assets', () => ({
        getAssetRow: async (target, id) => {
            assert.equal(target, app);
            assert.equal(id, 'original');
            return { mimeType: 'image/png', scanned: true };
        },
        openAsset: async () => ({ stream: Readable.from([source]) }),
        storeAsset: async (target, bytes, mimeType) => {
            assert.equal(target, app);
            assert.equal(mimeType, 'image/png', 'a PNG stays a PNG');
            assert.equal((await sharp(bytes).metadata()).width, 60);
            return { ref: 'asset:cropped' };
        },
    }));

    const reviews = [];
    const view = prepareAppViewTool(draft, [], reviews);
    assert.equal((await view.execute({ image: nodeId })).shown, true);
    assert.match(reviews[0].dataUrl, /^data:image\/jpeg;base64,/);
    const tool = prepareAppCropTool(draft, [], reviews);
    const result = await tool.execute({ image: nodeId, aspect_ratio: '1:1' });
    assert.deepEqual([result.ref, result.width, result.height, result.filename], ['asset:cropped', 60, 60, 'cropped-image.png']);
    assert.equal(reviews.length, 2);
    assert.match(reviews[1].label, /cropped-image.png/);
    const replaced = await applyToolCall('app_update_component', { id: nodeId, props: { src: result.ref } }, draft);
    assert.equal(replaced.error, undefined);
    assert.equal(draft.def.screens[0].sections[0].children[0].props.src, 'asset:cropped');
});

test('app crop refuses a different owner before it reads any asset', async (t) => {
    t.mock.method(seams, 'apps', () => ({ getStudioApp: async () => ({ id: 'app-1', userId: 'another-owner' }) }));
    t.mock.method(seams, 'assets', () => assert.fail('Unexpected asset lookup'));
    const tool = prepareAppCropTool({ appId: 'app-1', userId: 'owner' }, []);
    assert.match((await tool.execute({ image: 'asset:original', aspect_ratio: '1:1' })).error, /Only the app owner/);
});
