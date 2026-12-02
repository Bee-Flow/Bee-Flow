// @typecheck strict
/**
 * The deck a person sees in Bee Flow (the viewer, the chat's slides card, the library thumbnail, the PDF) is the
 * deck they download. Both renderers read their boxes from deckGeometry.mts; this test holds them to it from the
 * outside: it builds one fixture deck with every slide kind as a .pptx and as HTML, reads every shape's offset and
 * extent out of the .pptx (each slide and the layout it sits on) and every positioned box out of the HTML, and
 * asks that each has its twin on the other side, at the same place and with the same point sizes.
 *
 * Run: node --test core/documents/deckGeometry.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const JSZip = require('jszip');
const { normalizeDeck } = require('./deckModel');
const { resolveDeckTheme } = require('./deckThemeOptions');
const { iconPng } = require('./deckIcons');
const { buildPresentation } = require('./office/officegen');
const { deckToSlidesHtml } = require('./render/deckHtml');
const G = require('./deckGeometry.mts');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const EMU = 914400;
/** How far apart two twins may sit, in inches (rounding of EMU and of the HTML's percentages). */
const TOLERANCE = 0.02;

/** @typedef {{ x: number, y: number, w: number, h: number | null, sizes: number[], what: string }} Found */

/**
 * A deck with every slide kind, its pictures and icons resolved the way presentationRenderer resolves them.
 * @returns {Promise<any>} a normalised deck, as both builders take it
 */
async function fixtureDeck() {
    /** @type {any} */
    const deck = normalizeDeck({
        title: 'Fixture deck', subtitle: 'Every slide kind', author: 'Author', date: '2026-12-02',
        slides: [
            { title: '1950 | Kan een machine denken?', bullets: ['Alan Turing stelt het imitatiespel voor.', 'Een beoordelaar chat met een mens en een machine, zonder ze te zien.', 'De vraag: kan de beoordelaar de twee uit elkaar houden?'], image: { url: PNG }, notes: 'Not on the slide' },
            { title: 'Bullets', body: 'An intro paragraph.', bullets: ['One', '  Sub one', 'Two'] },
            { title: 'Image only', image: { url: PNG } },
            { title: 'Part two', layout: 'section', body: 'A section subtitle' },
            { title: 'Quote', quote: { text: 'Machines take me by surprise.', attribution: 'A. Turing' }, bullets: ['A line under it'] },
            { title: 'Table', table: { columns: ['Year', 'Event'], rows: [[1950, 'Test'], [1956, 'Dartmouth']] }, bullets: ['Under the table'] },
            { title: 'Columns', columns: [{ title: 'Left', bullets: ['l1'] }, { title: 'Right', bullets: ['r1'] }], body: 'Under the columns' },
            { title: 'Cards', cards: [{ title: 'Shield', text: 'Protects', icon: 'shield' }, { title: 'Picture', text: 'Has one', image: { url: PNG } }, { title: 'Plain', text: 'Nothing' }] },
            { title: 'Many cards', body: 'Above them', cards: [{ title: 'A', text: 'a' }, { title: 'B', text: 'b' }, { title: 'C', text: 'c' }, { title: 'D', text: 'd' }] },
            { title: 'Stats', stats: [{ value: '€ 1,2M', label: 'Revenue', delta: '+12%' }, { value: '94%', label: 'Uptime', icon: 'users' }] },
            { title: 'Stats with text', stats: [{ value: '3', label: 'A' }, { value: '4', label: 'B' }, { value: '5', label: 'C' }, { value: '6', label: 'D' }], bullets: ['Under the tiles'] },
            { title: 'Steps', layout: 'timeline', bullets: ['Kick-off', 'Build', 'Live'], body: 'Under the steps' },
            { title: 'Chart', chart: { type: 'column', labels: ['Q1', 'Q2'], series: [{ name: 'Revenue', values: [10, 20] }] }, bullets: ['Growth'] },
            { title: 'Chart alone', chart: { type: 'pie', labels: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }] } },
            { title: 'Emphasis', style: 'accent', bullets: ['Accent slide'] },
            { title: 'Dark', style: 'dark', bullets: ['Dark slide'] },
            { title: 'Opening', layout: 'title', body: 'A title slide' },
            { title: 'Thanks', layout: 'closing', body: 'mail@example.test' },
        ],
    });
    for (const s of deck.slides) {
        if (s.image) s.image.aspect = 1.6;
        for (const c of [...(s.cards || []), ...(s.stats || [])]) {
            if (c.icon) c.iconDataUrl = await iconPng(c.icon, '#123A5E', 64);
            if (c.image) c.image.aspect = 4 / 3;
        }
    }
    return deck;
}

/** The looks the fixture is drawn in: every cover style, the logo placements, a footer text, a template deck. */
function themes() {
    const base = { enabled: true, accent: '#0082C9', ink: '#1A1A1A', companyName: 'Acme', logoDataUrl: PNG };
    const template = { name: 'T', background: '#0082C9', coverBackground: '#0082C9', text: '#FFFFFF', accent: '#FFFFFF', fonts: { title: '', body: '' }, cover: { image: PNG, overlays: [] }, content: { image: PNG, overlays: [{ image: PNG, x: 0.05, y: 0.04, w: 0.09, h: 0.12 }] } };
    return {
        'band, accent cover, footer logo': { ...resolveDeckTheme(base, { footerText: 'Confidential' }), logoAspect: 2.5 },
        'clean, light cover, corner logo': { ...resolveDeckTheme(base, { preset: 'clean', logoPlacement: 'corner', coverStyle: 'light' }), logoAspect: 3 },
        'dark, split cover': { ...resolveDeckTheme(base, { preset: 'dark', coverStyle: 'split', tableStyle: 'lines' }), logoAspect: 1 },
        'template deck': resolveDeckTheme(base, { template }),
        neutral: resolveDeckTheme(null),
    };
}

/** @param {string} xml */
function shapesOf(xml) {
    /** @type {Found[]} */
    const out = [];
    for (const m of xml.matchAll(/<p:(sp|pic|graphicFrame)>([\s\S]*?)<\/p:\1>/g)) {
        const body = m[2];
        const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(body);
        const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(body);
        if (!off || !ext) continue;
        const table = body.includes('<a:tbl>');
        const sizes = table
            ? [...new Set([...body.matchAll(/<a:rPr[^>]* sz="(\d+)"/g)].map((s) => Number(s[1]) / 100))]
            : [...new Set([...body.matchAll(/<a:(?:rPr|defRPr)[^>]* sz="(\d+)"/g)].map((s) => Number(s[1]) / 100))];
        const name = (/name="([^"]*)"/.exec(body) || ['', ''])[1];
        out.push({ x: Number(off[1]) / EMU, y: Number(off[2]) / EMU, w: Number(ext[1]) / EMU, h: table ? null : Number(ext[2]) / EMU, sizes: sizes.sort((a, b) => a - b), what: `${m[1]} ${name}` });
    }
    return out;
}

/**
 * Every shape on each slide of the .pptx: the slide's own and its layout's.
 * @param {Buffer} buffer
 */
async function pptxSlides(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    /** @param {string} p */
    const read = async (p) => { const f = zip.file(p); return f ? f.async('string') : ''; };
    const slides = [];
    for (let n = 1; zip.file(`ppt/slides/slide${n}.xml`); n += 1) {
        const rels = await read(`ppt/slides/_rels/slide${n}.xml.rels`);
        const layout = (/Target="\.\.\/slideLayouts\/(slideLayout\d+\.xml)"/.exec(rels) || ['', ''])[1];
        slides.push([...shapesOf(await read(`ppt/slides/slide${n}.xml`)), ...(layout ? shapesOf(await read(`ppt/slideLayouts/${layout}`)) : [])]);
    }
    return slides;
}

/** Every positioned box in each section of the HTML, in inches, with the point sizes written inside it. */
function htmlSlides(/** @type {string} */ html) {
    const mmToPt = (/** @type {number} */ v) => Math.round(v / (297 / 10) * 72 * 10) / 10;
    return html.split('<section').slice(1).map((section) => {
        /** @type {Found[]} */
        const out = [];
        const re = /<(div|img|table|figure) class="([^"]*)"[^>]*? style="left:([\d.]+)%;top:([\d.]+)%;width:([\d.]+)%;(?:height:([\d.]+)%)?([^"]*)"/g;
        for (const m of section.matchAll(re)) {
            const rest = section.slice((m.index || 0) + m[0].length);
            const inner = m[1] === 'div' && m[2].startsWith('db ') ? rest.slice(0, rest.indexOf('</div></div>')) : (m[1] === 'table' ? rest.slice(0, rest.indexOf('</table>')) + m[7] : '');
            const sizes = [...new Set([...inner.matchAll(/font-size:calc\(var\(--fit, 1\) \* ([\d.]+)mm\)/g)].map((s) => mmToPt(Number(s[1]))))].sort((a, b) => a - b);
            out.push({ x: Number(m[3]) / 100 * G.SLIDE_W, y: Number(m[4]) / 100 * G.SLIDE_H, w: Number(m[5]) / 100 * G.SLIDE_W, h: m[6] === undefined ? null : Number(m[6]) / 100 * G.SLIDE_H, sizes, what: `${m[1]}.${m[2]}` });
        }
        return out;
    });
}

/** Whether two boxes are twins: the same place, and for a text box the same point sizes. A line (no height) is matched on its middle. */
function twins(/** @type {Found} */ a, /** @type {Found} */ b, { sizes = true } = {}) {
    const near = (/** @type {number} */ p, /** @type {number} */ q) => Math.abs(p - q) <= TOLERANCE;
    if (!near(a.x, b.x) || !near(a.w, b.w)) return false;
    if (a.h === 0 || b.h === 0) return near(a.y + (a.h || 0) / 2, b.y + (b.h || 0) / 2);
    if (!near(a.y, b.y)) return false;
    if (a.h !== null && b.h !== null && !near(a.h, b.h)) return false;
    return !sizes || !a.sizes.length || !b.sizes.length || a.sizes.join() === b.sizes.join();
}

/** @param {Found} f */
const show = (f) => `${f.what} [${[f.x, f.y, f.w, f.h].map((v) => (v === null ? '-' : v.toFixed(2))).join(', ')}]${f.sizes.length ? ` ${f.sizes.join('/')}pt` : ''}`;

for (const [name, theme] of Object.entries(themes())) {
    test(`every box of the .pptx has its twin in the HTML, and the other way round: ${name}`, async () => {
        const deck = await fixtureDeck();
        /** @type {any} */
        const marking = { footer_text: 'Generated with AI' };
        const built = await buildPresentation({ deck, theme, title: '', date: '2026-12-02', marking: { footerLine: marking.footer_text, keywords: [], description: '' } });
        const file = await pptxSlides(built.buffer);
        const page = htmlSlides(deckToSlidesHtml(deck, { theme, marking, date: '2026-12-02' }));
        assert.strictEqual(page.length, file.length, 'as many slides on the page as in the file');
        const problems = [];
        for (const [i, shapes] of file.entries()) {
            for (const s of shapes) if (!page[i].some((b) => twins(s, b))) problems.push(`slide ${i + 1}: the .pptx has ${show(s)}, the HTML has no box there`);
            for (const b of page[i]) if (!shapes.some((s) => twins(s, b))) problems.push(`slide ${i + 1}: the HTML has ${show(b)}, the .pptx has no shape there`);
        }
        assert.deepStrictEqual(problems, []);
    });
}

test('a slide of bullets and a picture: the bullets on the left in 20 pt, the picture on the right, in both', async () => {
    const deck = await fixtureDeck();
    /** @type {any} */
    const theme = resolveDeckTheme(null);
    const built = await buildPresentation({ deck, theme, title: '' });
    const shapes = (await pptxSlides(built.buffer))[1];
    const boxes = htmlSlides(deckToSlidesHtml(deck, { theme }))[1];
    const top = G.bodyTop(theme);
    const lay = G.imageLayout(deck.slides[0], top);
    assert.ok(lay.text && lay.image.x > lay.text.x + lay.text.w, 'the geometry puts the picture to the right of the text');
    const text = { ...lay.text, sizes: [20], what: 'bullets' };
    const image = { ...lay.image, sizes: [], what: 'picture' };
    for (const want of [text, image]) {
        assert.ok(shapes.some((s) => twins(want, s)), `the .pptx places the ${want.what} at ${show(want)}`);
        assert.ok(boxes.some((b) => twins(want, b)), `the HTML places the ${want.what} at ${show(want)}`);
    }
});

test('speaker notes stay off the slide in both', async () => {
    const deck = await fixtureDeck();
    const built = await buildPresentation({ deck, theme: null, title: '' });
    const zip = await JSZip.loadAsync(built.buffer);
    const slide = await /** @type {JSZip.JSZipObject} */ (zip.file('ppt/slides/slide2.xml')).async('string');
    assert.doesNotMatch(slide, /Not on the slide/);
    assert.doesNotMatch(deckToSlidesHtml(deck, { theme: null }), /Not on the slide/);
});
