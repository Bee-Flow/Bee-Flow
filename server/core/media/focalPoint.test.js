'use strict';

/**
 * The focal point of a stored picture (core/media/focalPoint.mts): where the
 * subject is, so a card that crops the picture keeps it in view.
 *
 * Run: cd server && node --test core/media/focalPoint.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { focalPointOf } = require('./focalPoint.mts');

/** A grey picture with a bright square of `size` px whose top-left corner is at (left, top). */
async function picture(width, height, left, top, size = 60, format = 'jpeg') {
    const subject = await sharp({ create: { width: size, height: size, channels: 3, background: { r: 255, g: 40, b: 0 } } }).png().toBuffer();
    return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 120, b: 120 } } })
        .composite([{ input: subject, left, top }]).toFormat(format).toBuffer();
}

test('the subject of a landscape, a portrait and a square picture is found within a few percent', async () => {
    for (const [w, h, l, t] of [[600, 300, 500, 200], [200, 400, 120, 40], [300, 300, 200, 220]]) {
        const focus = await focalPointOf(await picture(w, h, l, t));
        assert.ok(focus, `${w}x${h}`);
        const want = { x: ((l + 30) / w) * 100, y: ((t + 30) / h) * 100 };
        assert.ok(Math.abs(focus.x - want.x) < 8, `${w}x${h} x ${focus.x} vs ${want.x}`);
        assert.ok(Math.abs(focus.y - want.y) < 8, `${w}x${h} y ${focus.y} vs ${want.y}`);
    }
});

test('a large JPEG or WebP, which the decoder shrinks while loading, still gets the point where its subject is', async () => {
    const cases = [
        [1600, 900, 0.17, 0.19, 'jpeg'], [1600, 900, 0.55, 0.53, 'jpeg'], [1200, 800, 0.5, 0.5, 'jpeg'],
        [2400, 1600, 0.2, 0.2, 'jpeg'], [4800, 3200, 0.8, 0.25, 'jpeg'],
        [1600, 900, 0.2, 0.2, 'webp'], [1200, 1200, 0.8, 0.25, 'webp'], [600, 600, 0.2, 0.2, 'webp'],
    ];
    for (const [w, h, fx, fy, format] of cases) {
        const size = Math.round(Math.min(w, h) / 6);
        const focus = await focalPointOf(await picture(w, h, Math.round(fx * w - size / 2), Math.round(fy * h - size / 2), size, format));
        assert.ok(focus, `${format} ${w}x${h}`);
        assert.ok(Math.abs(focus.x - fx * 100) < 6, `${format} ${w}x${h} x ${focus.x} vs ${fx * 100}`);
        assert.ok(Math.abs(focus.y - fy * 100) < 6, `${format} ${w}x${h} y ${focus.y} vs ${fy * 100}`);
    }
});

test('bytes that are not a picture, or a tiny one, have no focal point, and nothing throws', async () => {
    assert.equal(await focalPointOf(Buffer.from('not a picture')), null);
    assert.equal(await focalPointOf(Buffer.alloc(0)), null);
    assert.equal(await focalPointOf(await sharp({ create: { width: 20, height: 400, channels: 3, background: '#808080' } }).png().toBuffer()), null, 'too narrow to crop');
});
