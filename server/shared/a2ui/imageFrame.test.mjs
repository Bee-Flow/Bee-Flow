import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BEEFLOW_CATALOG_ID, IMAGE_ASPECTS, a2uiExpressPrompt, compileA2uiExpress, emptyA2uiState, focusOfImageUrl, imageFrame,
    parseImageFocus, validateA2uiMessages, withImageFocus,
} from './index.mjs';

const URL = '/api/storage/file/users/u1/images/web-abc.jpg';

/** @param {object} image */
function card(image) {
    return [{
        version: '1.0',
        createSurface: {
            surfaceId: 's1',
            catalogId: BEEFLOW_CATALOG_ID,
            components: [{ id: 'root', component: 'Card', child: 'img' }, { id: 'img', component: 'Image', url: URL, ...image }],
            dataModel: { focus: 'top' },
        },
    }];
}

test('parseImageFocus: the five words and x/y percentages, anything else is null', () => {
    assert.deepEqual(parseImageFocus('top'), { x: 50, y: 0 });
    assert.deepEqual(parseImageFocus('bottom'), { x: 50, y: 100 });
    assert.deepEqual(parseImageFocus('left'), { x: 0, y: 50 });
    assert.deepEqual(parseImageFocus('right'), { x: 100, y: 50 });
    assert.deepEqual(parseImageFocus(' Center '), { x: 50, y: 50 });
    assert.deepEqual(parseImageFocus('30% 20%'), { x: 30, y: 20 });
    assert.deepEqual(parseImageFocus('30 20'), { x: 30, y: 20 });
    assert.deepEqual(parseImageFocus('12.5%,80%'), { x: 12.5, y: 80 });
    for (const bad of ['middle', '', '30%', '120% 20%', '-1% 5%', '1% 2% 3%', 'x% y%', null, 42, {}]) {
        assert.equal(parseImageFocus(bad), null, String(bad));
    }
});

test('the focal point travels in the address fragment and never changes what is fetched', () => {
    const marked = withImageFocus(URL, { x: 42.4, y: 31.6 });
    assert.equal(marked, `${URL}#focus=42,32`);
    assert.deepEqual(focusOfImageUrl(marked), { x: 42, y: 32 });
    assert.equal(withImageFocus(`${URL}#focus=10,10`, { x: 70, y: 20 }), `${URL}#focus=70,20`);
    assert.equal(withImageFocus(`${URL}?conv=c1`, { x: 70, y: 20 }), `${URL}?conv=c1#focus=70,20`);
    assert.equal(focusOfImageUrl(`${URL}?conv=c1&type=direct#focus=5,95`)?.y, 95);
    assert.equal(focusOfImageUrl(URL), null);
    assert.equal(focusOfImageUrl(`${URL}#focus=500,2`), null);
    assert.equal(focusOfImageUrl(`${URL}#other=1&focus=20,30`)?.x, 20);
});

test('a focal point near the centre is left out: the frame is centred already', () => {
    assert.equal(withImageFocus(URL, { x: 52, y: 47 }), URL);
    assert.equal(withImageFocus(`${URL}#focus=10,10`, { x: 50, y: 50 }), URL);
    assert.equal(withImageFocus(URL, null), URL);
});

test('imageFrame: an explicit focus wins over the address, aspect shapes the frame', () => {
    const fromUrl = imageFrame({ url: `${URL}#focus=30,10` });
    assert.equal(fromUrl.objectPosition, '30% 10%');
    assert.equal(fromUrl.aspectRatio, null);
    const explicit = imageFrame({ url: `${URL}#focus=30,10`, focus: 'bottom', aspect: '16:9' });
    assert.equal(explicit.objectPosition, '50% 100%');
    assert.equal(explicit.aspectRatio, '16 / 9');
    const bad = imageFrame({ url: `${URL}#focus=30,10`, focus: 'nowhere', aspect: '5:4' });
    assert.equal(bad.objectPosition, '30% 10%');
    assert.equal(bad.aspectRatio, null);
    assert.deepEqual(imageFrame({ url: URL }), { objectPosition: null, aspectRatio: null });
});

test('the Bee Flow Image takes focus (literal or bound) and aspect; a wrong one is refused', () => {
    assert.ok(IMAGE_ASPECTS.includes('16:9'));
    for (const good of [{ focus: 'top' }, { focus: '30% 20%' }, { focus: { '@path': '/focus' } }, { aspect: '4:3', fit: 'cover' }]) {
        assert.deepEqual(validateA2uiMessages(card(good)).errors, [], JSON.stringify(good));
    }
    const wrongFocus = validateA2uiMessages(card({ focus: 'middle' }));
    assert.equal(wrongFocus.ok, false);
    assert.match(wrongFocus.errors[0].message, /top, center, bottom, left, right/);
    assert.equal(validateA2uiMessages(card({ aspect: '5:4' })).ok, false);
});

test('Express sets the crop by name, and the prompt tells the model about it', () => {
    const out = compileA2uiExpress(`root = Card(Image("${URL}#focus=40,20", focus="top", aspect="3:2"))`, emptyA2uiState());
    assert.equal(out.ok, true, JSON.stringify(out.errors));
    const image = out.messages[0].createSurface.components.find((c) => c.component === 'Image');
    assert.equal(image.focus, 'top');
    assert.equal(image.aspect, '3:2');
    const prompt = a2uiExpressPrompt();
    assert.match(prompt, /Image\(url, description\?, fit\?:[^)]*focus\?[^)]*aspect\?:1:1\|/);
    assert.match(prompt, /#focus=/);
});
