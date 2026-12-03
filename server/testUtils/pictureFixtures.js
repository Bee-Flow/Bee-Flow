// @typecheck strict
'use strict';

/**
 * Pictures for the tests of designed documents (core/documents/pictures/): a photo-like picture (smooth colour fields
 * with fine grain, many colours, no transparency) and a logo-like one (flat colours on transparency), made with sharp.
 */

const sharp = require('sharp');

/**
 * A photo-like PNG of `width` x `height`; `grain` is the noise amplitude (larger: a heavier file).
 * @param {number} width @param {number} height @param {{ grain?: number }} [options]
 * @returns {Promise<Buffer>}
 */
async function photoPng(width, height, { grain = 8 } = {}) {
    const raw = Buffer.alloc(width * height * 3);
    let seed = 7;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const noise = (seed % (2 * grain + 1)) - grain;
            const i = (y * width + x) * 3;
            raw[i] = Math.max(0, Math.min(255, 128 + 90 * Math.sin(x / 97) + noise));
            raw[i + 1] = Math.max(0, Math.min(255, 128 + 90 * Math.cos(y / 61) + noise));
            raw[i + 2] = Math.max(0, Math.min(255, 128 + 60 * Math.sin((x + y) / 143) + noise));
        }
    }
    return sharp(raw, { raw: { width, height, channels: 3 } }).blur(0.8).png().toBuffer();
}

/**
 * A logo-like PNG: a bar and a disc in two flat colours on transparency.
 * @param {number} width @param {number} height @param {string} [colour]
 * @returns {Promise<Buffer>}
 */
async function logoPng(width, height, colour = '#e8a33d') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="10" y="10" width="${width / 2}" height="${height - 20}" fill="#1f4e5a"/><circle cx="${width * 0.75}" cy="${height / 2}" r="${height / 3}" fill="${colour}"/></svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

/** A picture as a data: URL. @param {Buffer} bytes @param {string} [mime] */
const dataUrl = (bytes, mime = 'image/png') => `data:${mime};base64,${bytes.toString('base64')}`;

module.exports = { photoPng, logoPng, dataUrl };
