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
async function picture(width, height, left, top, size = 60) {
    const subject = await sharp({ create: { width: size, height: size, channels: 3, background: { r: 255, g: 40, b: 0 } } }).png().toBuffer();
    return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 120, b: 120 } } })
        .composite([{ input: subject, left, top }]).jpeg().toBuffer();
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

test('bytes that are not a picture, or a tiny one, have no focal point, and nothing throws', async () => {
    assert.equal(await focalPointOf(Buffer.from('not a picture')), null);
    assert.equal(await focalPointOf(Buffer.alloc(0)), null);
    assert.equal(await focalPointOf(await sharp({ create: { width: 20, height: 400, channels: 3, background: '#808080' } }).png().toBuffer()), null, 'too narrow to crop');
});
