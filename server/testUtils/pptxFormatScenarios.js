// @typecheck strict
'use strict';
/**
 * The acceptance scenarios of PowerPoint formatting (core/documents/ooxml/pptx/edit.mts), shared by
 * the unit tests and the opt-in office suite test, so the suite loads exactly what the tests check.
 *
 *   testImage({ color, width, height, format, name })   an image as the tool layer passes it: bytes,
 *                                                        type, size, sha256 and a pixel sample
 *   historyDeck()        a deck from the product's own builder: a cover, seven history slides with a
 *                        title, bullets and a picture, and a closing slide
 *   editDeck(buffer, operations)   { out, result, changes, spans } of one edit (null out when refused)
 *   at2History()         AT-2 on historyDeck: a year badge on slides 2-8, body and picture at slide 2's
 *                        place on every slide, larger titles in another colour, a restyled closing slide
 *                        (after one edit that moved some bodies and pictures, so there is something to fix)
 *   at2Layout()          AT-2 on layoutDeck: badge, titles at one place and restyled, the group moved
 *   at3Layout()          AT-3 on layoutDeck: one picture as the background of every slide (slide 4's
 *                        full-slide picture replaced), a picture replaced in its frame, a picture added
 */
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { openPackage } = /** @type {typeof import('../core/documents/ooxml/package.mts')} */ (require('../core/documents/ooxml/package.mts'));
const { editPptx } = /** @type {typeof import('../core/documents/ooxml/pptx/edit.mts')} */ (require('../core/documents/ooxml/pptx/edit.mts'));
const { layoutDeck } = require('./ooxmlPptxFixtures');

/**
 * @param {{ color?: string, width?: number, height?: number, format?: 'png' | 'jpeg', name?: string }} [o]
 */
async function testImage(o = {}) {
    const width = o.width ?? 64;
    const height = o.height ?? 36;
    const base = sharp({ create: { width, height, channels: 3, background: o.color ?? '#E8EEF5' } });
    const bytes = o.format === 'png' ? await base.png().toBuffer() : await base.jpeg({ quality: 82 }).toBuffer();
    const raw = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return {
        bytes, contentType: /** @type {'image/png' | 'image/jpeg'} */ (o.format === 'png' ? 'image/png' : 'image/jpeg'), widthPx: width, heightPx: height,
        sha256: createHash('sha256').update(bytes).digest('hex'), name: o.name ?? 'new-background.jpeg',
        sample: { width: raw.info.width, height: raw.info.height, rgba: new Uint8Array(raw.data) },
    };
}

const YEARS = ['1950', '1960', '1970', '1980', '1990', '2000', '2010'];

async function historyDeck() {
    const { normalizeDeck } = require('../core/documents/deckModel');
    const { buildPresentation } = require('../core/documents/office/officegen');
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } }).png().toBuffer();
    const image = { url: `data:image/png;base64,${png.toString('base64')}` };
    const slides = YEARS.map((year, k) => ({ title: `${year}: stap ${k + 1}`, bullets: [`Punt een van ${year}`, `Punt twee van ${year}`], image }));
    const deck = normalizeDeck({ title: 'Historie', subtitle: 'Van relais tot chip', slides: [...slides, { title: 'Bedankt', layout: 'closing', body: 'Vragen?' }] });
    return (await buildPresentation({ deck: /** @type {import('../core/documents/deckModel').Deck} */ (/** @type {unknown} */ (deck)) })).buffer;
}

/** @param {Buffer} buffer @param {Array<Record<string, unknown>>} operations @param {string[]} [acknowledge] */
async function editDeck(buffer, operations, acknowledge) {
    const pkg = await openPackage(buffer);
    const outcome = await editPptx(pkg, { operations, ...(acknowledge ? { acknowledge } : {}) });
    return { ...outcome, out: outcome.changed ? await pkg.toBuffer() : null, changes: pkg.changes() };
}

/** AT-2 on the builder deck, after an edit that moved the bodies of slides 3 and 5 and the picture of slide 6. */
async function at2History() {
    const built = await historyDeck();
    const messy = await editDeck(built, [
        { op: 'set_geometry', refs: ['s3/3', 's5/3'], x: 8, y: 22 },
        { op: 'set_geometry', refs: ['s6/4'], x: 50, y: 30, w: 40 },
    ]);
    const before = /** @type {Buffer} */ (messy.out);
    const edit = await editDeck(before, [
        { op: 'add_shape', slides: '2-8', kind: 'roundRect', box: { x: 84, y: 14, w: 11, h: 4.5 }, fill: '#B45309', textPerSlide: Object.fromEntries(YEARS.map((y, k) => [String(k + 2), y])), size: 12, bold: true, color: '#FFFFFF', name: 'year badge' },
        { op: 'copy_geometry', from: 's2/3', slides: '3-8', match: { role: 'body' } },
        { op: 'copy_geometry', from: 's2/4', slides: '3-8', match: { role: 'picture' } },
        { op: 'format_text', slides: '2-8', match: { role: 'title' }, size: 28, color: '#FFD166' },
        { op: 'format_text', refs: ['s9/2'], size: 44, align: 'center' },
        { op: 'set_shape_text', slide: 9, shape: '3', paragraphs: ['Wat wordt de volgende stap?'] },
        { op: 'add_shape', slides: '9', kind: 'textbox', box: { x: 6, y: 78, w: 88, h: 8 }, text: 'Regels schrijven → Patronen leren → Inhoud genereren', size: 18, color: '#FFFFFF', align: 'center' },
        { op: 'set_background', slides: '9', fill: '#0F172A' },
    ]);
    return { built, before, edit };
}

async function at2Layout() {
    const before = await layoutDeck();
    const edit = await editDeck(before, [
        { op: 'add_shape', slides: '2-4', kind: 'roundRect', box: { x: 80, y: 1, w: 10, h: 4.5 }, fill: 'accent1', textPerSlide: { 2: '1971', 3: '1980', 4: '1990' }, size: 12, bold: true, color: '#FFFFFF' },
        { op: 'copy_geometry', from: 's2/2', slides: 'all', match: { role: 'title' } },
        { op: 'format_text', slides: 'all', match: { role: 'title' }, size: 32, color: 'accent2', bold: true },
        { op: 'set_geometry', refs: ['s2/5'], x: 8, y: 30 },
    ]);
    return { before, edit };
}

async function at3Layout() {
    const before = await layoutDeck();
    const image = await testImage({ color: '#1E293B', name: 'night.jpeg' });
    const background = await editDeck(before, [{ op: 'set_background', slides: 'all', image }]);
    const chip = await testImage({ color: '#F5F5F5', width: 64, height: 36, format: 'png', name: 'chip-new.png' });
    const pictures = await editDeck(/** @type {Buffer} */ (background.out), [
        { op: 'replace_picture', refs: ['s2/7'], image: chip },
        { op: 'add_picture', slides: '1', image, box: { x: 60, y: 60, w: 30, h: 30 } },
    ]);
    return { before, image, chip, background, pictures };
}

module.exports = { testImage, historyDeck, editDeck, at2History, at2Layout, at3Layout, YEARS };
