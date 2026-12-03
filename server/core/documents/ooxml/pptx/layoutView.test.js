'use strict';
/**
 * core/documents/ooxml/pptx/layoutView.mts: the layout view as compact text lines: an overview
 * without per-shape detail, shape lines for a slide range or refs with the asked field sets, the
 * size budget for a small context, and paging under OFFICE_INSPECT_MAX_CHARS.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/layoutView.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readDeck } = require('./deck.mts');
const { layoutView, slideNumbers } = require('./layoutView.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

let deck;
let ten;
test.before(async () => {
    deck = readDeck(await openPackage(await P.layoutDeck()));
    ten = readDeck(await openPackage(await P.tenSlideDeck()));
});

test('overview: size, theme, coverage, layouts, backgrounds, one line per slide and consistency', () => {
    const lines = layoutView(deck).text.split('\n');
    assert.equal(lines[0], 'deck 4 slides (1 hidden), 33.9×19.1 cm 16:9; box = x,y,w,h % of slide');
    assert.match(lines[1], /^theme "Fixture" fonts Calibri Light\/Calibri; /);
    assert.match(lines[2], /^themeCoverage \d+(\.\d)?% \(fonts /);
    assert.equal(lines[3], 'layouts: Title and Content s1-s3 · Photo s4');
    assert.equal(lines[4], 'backgrounds: master picture background.png s1-s3 · slide picture s4/2 s4');
    assert.equal(lines[7], 's3 hidden "Verborgen" title');
    assert.equal(lines[8], 's4 "Een foto als achtergrond" background title body×3 footer number ! overlap s4/4×s4/5; off-slide s4/6; overflow s4/4');
    assert.match(lines[9], /^consistency \(whole %\): title 3 boxes: 5,4,90,17 s1,s3 · /);
});

test('the overview of a deck with direct formatting says a theme change would barely show', async () => {
    const product = readDeck(await openPackage(await P.productDeck()));
    assert.match(layoutView(product).text, /^themeCoverage 0% \(fonts 0%, colours 0%\): formatting is set directly/m);
});

test('slides: the master shapes below, every shown shape with box and format by default; text cut to 80 characters', () => {
    const text = layoutView(deck, { slides: '2' }).text;
    assert.deepEqual(text.split('\n'), [
        'slide 33.9×19.1 cm 16:9; box = x,y,w,h % of slide',
        's2 [Title and Content] bg master picture background.png (3 slides) margins 3.8,6.7,21.3,41.7',
        'under: master picture 92.5,2.2,6.3,5.6',
        's2/2 title "1971: De microprocessor" box 3.8,6.7,75,13.3 f1',
        's2/6 body "Intel 4004" box 8.2,29.2,32.8,7.3 grp=5 f2',
        's2/7 picture box 8.2,36.5,16.4,21.9 grp=5 crop=10,0,10,0 img=chip.png',
        'fonts: f1 Arial 28 bold #1F2937 left · f2 Calibri* 18* #000000* left (* inherited)',
    ]);
    const long = layoutView(deck, { slides: '4', fields: ['text'] }).text;
    assert.match(long, /"Een veel te lange tekst die nooit in dit kleine vak past, hoe je het ook draait of keert, want het vak is klein\."$/m);
    assert.doesNotMatch(long, / box \d/);
    assert.match(layoutView(deck, { slides: '4' }).text, /"Een veel te lange tekst die nooit in dit kleine vak past, hoe je het ook draait…" box /);
});

test('refs: exactly those shapes, their neighbours and unknown refs', () => {
    const text = layoutView(deck, { refs: ['s1/4', 's9/1'], fields: ['box'] }).text;
    assert.match(text, /^s1\/4 body "Draft" box 75,66\.7,15,13\.3 rot=45$/m);
    assert.match(text, /^near: s1\/2 title 5,4,90,17 · s1\/3 body 7,27,86,63$/m);
    assert.match(text, /^unknown refs: s9\/1$/m);
    assert.doesNotMatch(text, /^fonts:/m);
});

test('size: a 10-slide overview stays under 2,500 characters, three shapes under 1,200', () => {
    const overview = layoutView(ten).text;
    const detail = layoutView(ten, { refs: ['s2/2', 's3/2', 's4/3'] }).text;
    assert.ok(overview.length < 2500, `overview ${overview.length}`);
    assert.ok(detail.length < 1200, `detail ${detail.length}`);
    assert.equal(overview.split('\n').filter((l) => /^s\d+ /.test(l)).length, 10);
});

test('detail pages break between slides under OFFICE_INSPECT_MAX_CHARS', (t) => {
    t.after(() => { delete process.env.OFFICE_INSPECT_MAX_CHARS; });
    process.env.OFFICE_INSPECT_MAX_CHARS = '900';
    const first = layoutView(ten, { slides: '1-10' });
    assert.ok(first.nextCursor);
    const second = layoutView(ten, { slides: '1-10', cursor: first.nextCursor });
    assert.match(second.text, new RegExp(`^s${Number(first.nextCursor) + 1} `, 'm'));
});

test('slide ranges accept "2-4", "1,3" and "s2"', () => {
    assert.deepEqual(slideNumbers(ten, '2-4'), [2, 3, 4]);
    assert.deepEqual(slideNumbers(ten, '3,1'), [1, 3]);
    assert.deepEqual(slideNumbers(ten, 's2'), [2]);
    assert.equal(slideNumbers(ten, '').length, 10);
});

test('a band on the layout shows as an under: line, so white text over it makes sense', async () => {
    const product = readDeck(await openPackage(await P.productDeck()));
    assert.match(layoutView(product, { slides: '2' }).text, /^under: layout shape 0,0,100,15\.1 fill=#123A5E$/m);
});
