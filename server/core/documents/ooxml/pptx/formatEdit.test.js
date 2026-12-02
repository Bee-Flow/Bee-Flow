'use strict';
/**
 * core/documents/ooxml/pptx/edit.mts, formatting and shapes: AT-2 (improve the formatting of a
 * deck in place) on a deck from the product's own builder and on the layout fixture, several
 * operations on one shape merged into one write, and refusals that store nothing and say what
 * to pass instead. Every edit is checked with assertPackageDiff (schema order included).
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/formatEdit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readDeck } = require('./deck.mts');
const { layoutView } = require('./layoutView.mts');
const { extractPptxText } = require('../../pptxExtractor');
const { layoutDeck, tenSlideDeck } = require('../../../../testUtils/ooxmlPptxFixtures');
const { assertPackageDiff, partText } = require('../../../../testUtils/ooxmlPackageDiff');
const S = require('../../../../testUtils/pptxFormatScenarios');

const slideParts = (numbers) => numbers.map((n) => `ppt/slides/slide${n}.xml`);
const deckOf = async (buffer) => readDeck(await openPackage(buffer));

/** Distinct boxes of a role on slides `from`..`to`, leaving out the refs in `skip`. */
function boxesOf(deck, role, from, to, skip = new Set()) {
    const boxes = new Set();
    for (const slide of deck.slides.slice(from - 1, to)) {
        for (const s of slide.shapes) if (s.role === role && !skip.has(s.ref) && (s.text.trim() || s.kind !== 'text')) boxes.add((s.bbox ?? s.box).map((v) => Math.round(v * 100)).join(','));
    }
    return [...boxes];
}

test('AT-2 on a deck from the product\'s builder: badge, one place per role, restyled titles and closing slide; only slides change', async () => {
    const { before, edit } = await S.at2History();
    assert.equal(edit.result.ok, true, JSON.stringify(edit.result.errors));
    const touched = slideParts([2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(edit.changes.touched.sort(), [...touched].sort());
    assert.deepEqual(edit.changes.added, []);
    assertPackageDiff(before, edit.out, { touched, spans: edit.spans });

    const was = await deckOf(before);
    const deck = await deckOf(edit.out);
    const badges = new Set(deck.slides.flatMap((s) => s.shapes.filter((x) => x.name.startsWith('Bee Flow: year badge')).map((x) => x.ref)));
    assert.equal(badges.size, 7, 'one badge on each of slides 2-8');
    assert.ok(boxesOf(was, 'body', 2, 8).length > 1 && boxesOf(was, 'picture', 2, 8).length > 1, 'the deck starts with bodies and pictures in more than one place');
    for (const role of ['title', 'body', 'picture']) assert.equal(boxesOf(deck, role, 2, 8, badges).length, 1, `${role}: one box on slides 2-8`);
    const title = deck.slides[2].shapes.find((s) => s.role === 'title');
    assert.equal(title.look.size, 28);
    assert.equal(title.look.color, '#FFD166');
    assert.deepEqual(edit.result.issues, [], 'no new overlap, nothing hard to read');

    const closing = deck.slides[8];
    assert.equal(closing.shapes.find((s) => s.id === '2').look.size, 44);
    assert.equal(closing.shapes.find((s) => s.id === '2').look.align, 'ctr');
    assert.equal(closing.background.fill.from, 'slide');
    assert.equal(closing.background.fill.color, '#0F172A');

    const text = (await extractPptxText(edit.out)).text;
    for (const line of (await extractPptxText(before)).text.split('\n').filter((l) => l.trim() && l !== 'Vragen?')) assert.ok(text.includes(line), `still reads "${line}"`);
    for (const year of S.YEARS) assert.ok(text.includes(year));
    assert.ok(text.includes('Regels schrijven → Patronen leren → Inhoud genereren') && text.includes('Wat wordt de volgende stap?'));

    assert.ok(edit.result.after.length <= 20 && edit.result.after.length > 0);
    assert.ok(edit.result.after.some((l) => l.startsWith('s9 bg slide solid #0F172A')), edit.result.after.join('\n'));
    assert.ok(edit.result.changed.includes('s3/3') && edit.result.changed.includes('s9/bg'), edit.result.changed.join(' '));
    const copy = edit.result.applied.find((a) => a.op === 'copy_geometry');
    assert.deepEqual(copy.refs, ['s3/3', 's4/3', 's5/3', 's6/3', 's7/3', 's8/3']);
});

test('a text colour that reads poorly on the band behind it is named; a theme colour stays a theme colour', async () => {
    const { before } = await S.at2History();
    const r = await S.editDeck(before, [{ op: 'format_text', slides: '2-3', match: { role: 'title' }, color: 'accent1' }]);
    assert.ok(partText(r.out, 'ppt/slides/slide3.xml').includes('<a:schemeClr val="accent1"/>'));
    assert.deepEqual(r.result.issues.map((w) => `${w.ref} ${w.detail}`), [
        's2/2 text #4472C4 on about #123A5E: 2.5:1, needs 3:1',
        's3/2 text #4472C4 on about #123A5E: 2.5:1, needs 3:1',
    ]);
});

test('AT-2 on the layout fixture: titles at one place (a placeholder gets its own box), the group moved as a whole, schema order clean', async () => {
    const { before, edit } = await S.at2Layout();
    assert.equal(edit.result.ok, true, JSON.stringify(edit.result.errors));
    const touched = slideParts([1, 2, 3, 4]);
    assertPackageDiff(before, edit.out, { touched, spans: edit.spans });
    const deck = await deckOf(edit.out);
    assert.equal(boxesOf(deck, 'title', 1, 4).length, 1, 'every title in one place');
    assert.equal(deck.slides[0].shapes.find((s) => s.id === '2').from, undefined, 'slide 1\'s title has its own box now');
    assert.ok(edit.result.applied.find((a) => a.op === 'copy_geometry').summary.endsWith('2 were placeholders; their boxes are now set on the slide.'), edit.result.applied[1].summary);
    const group = deck.slides[1].shapes.find((s) => s.id === '6');
    assert.deepEqual(group.box.slice(0, 2).map((v) => Math.round(v * 100)), [8, 30], 'the group\'s members moved with it');
    assert.ok(edit.result.changed.includes('s2/6') && edit.result.changed.includes('s2/7'), `the members of the moved group are what the preview outlines: ${edit.result.changed}`);
    assert.ok(!edit.result.changed.includes('s2/5'), 'the group itself is no object of the hit map');
    assert.ok(partText(edit.out, 'ppt/slides/slide2.xml').includes('<a:chOff x="0" y="0"/><a:chExt cx="2000000" cy="1000000"/>'), 'the child frame is untouched');
    assert.deepEqual(edit.result.issues.filter((w) => w.kind === 'overlap'), []);
    assert.ok(layoutView(deck, {}).text.includes('title 1 box'), 'the layout view reads one title box');
});

test('geometry, fill and text format of one shape in one edit are merged into one write of each element', async () => {
    const before = await layoutDeck();
    const r = await S.editDeck(before, [
        { op: 'set_geometry', refs: ['s2/2'], x: 10, w: 60 },
        { op: 'set_fill_line', refs: ['s2/2'], fill: '#FFF7ED', line: { color: 'accent2', width: 2 } },
        { op: 'format_text', refs: ['s2/2'], size: 30, color: 'accent2', italic: true },
        { op: 'set_geometry', refs: ['s2/2'], y: 5 },
    ]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result.errors));
    assertPackageDiff(before, r.out, { touched: ['ppt/slides/slide2.xml'], spans: r.spans });
    const xml = partText(r.out, 'ppt/slides/slide2.xml');
    const spPr = xml.slice(xml.indexOf('<p:spPr>', xml.indexOf('name="Title 1"')), xml.indexOf('</p:spPr>', xml.indexOf('name="Title 1"')) + 9);
    assert.equal(spPr, '<p:spPr><a:xfrm><a:off x="1219200" y="342900"/><a:ext cx="7315200" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        + '<a:solidFill><a:srgbClr val="FFF7ED"/></a:solidFill><a:ln w="25400"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:ln></p:spPr>');
    assert.ok(xml.includes('<a:rPr lang="en-US" sz="3000" b="1" i="1"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill><a:latin typeface="Arial"/></a:rPr>'), 'run: size, italic, colour, font kept');
    assert.equal(r.spans['ppt/slides/slide2.xml'].length, 2, 'one splice for p:spPr, one for the run properties');
});

test('a placeholder that inherits its box gets an a:xfrm first in p:spPr; a new a:rPr goes first in its run', async () => {
    const before = await tenSlideDeck();
    const r = await S.editDeck(before, [{ op: 'set_geometry', refs: ['s1/3'], h: 50 }, { op: 'format_text', refs: ['s1/3'], bold: true, paragraphs: [2] }]);
    assertPackageDiff(before, r.out, { touched: ['ppt/slides/slide1.xml'], spans: r.spans });
    const xml = partText(r.out, 'ppt/slides/slide1.xml');
    assert.ok(xml.includes('<p:spPr><a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="3429000"/></a:xfrm></p:spPr>'), xml.slice(0, 1500));
    assert.equal((await deckOf(r.out)).slides[0].shapes[1].box.map((v) => Math.round(v * 100))[3], 50);
});

test('a malformed operation is refused with its signature and an example; the edit stores nothing', async () => {
    const before = await layoutDeck();
    const r = await S.editDeck(before, [{ op: 'format_text', slides: '2', match: { role: 'title' }, size: 'big' }]);
    assert.equal(r.out, null);
    assert.equal(r.result.ok, false);
    const message = r.result.errors[0].message;
    assert.ok(message.startsWith('Operation 1 (format_text): "size" must be a number. Signature: format_text {'), message);
    assert.ok(message.includes('Example: {"op":"format_text"'), message);
    const none = await S.editDeck(before, [{ op: 'format_text', slides: '1-4', match: { role: 'chart' }, bold: true }]);
    assert.ok(none.result.errors[0].message.includes('no shape on the named slides matches {"role":"chart"}. Roles there:'), none.result.errors[0].message);
    const unknown = await S.editDeck(before, [{ op: 'set_fill_line', refs: ['s9/2'], fill: 'accent1' }]);
    assert.ok(unknown.result.errors[0].message.includes('s9/2 names no shape of this presentation'), unknown.result.errors[0].message);
});

test('a group member is not moved on its own; a box beyond the slide needs allowOutside; text and format of one shape are two edits', async () => {
    const before = await layoutDeck();
    const member = await S.editDeck(before, [{ op: 'set_geometry', refs: ['s2/7'], x: 50 }]);
    assert.ok(member.result.errors[0].message.includes('s2/7 sits in group s2/5; move the whole group (refs:["s2/5"])'), member.result.errors[0].message);
    const outside = await S.editDeck(before, [{ op: 'set_geometry', refs: ['s2/2'], x: 90 }]);
    assert.ok(outside.result.errors[0].message.includes('reaches beyond the slide; pass "allowOutside": true'), outside.result.errors[0].message);
    assert.equal((await S.editDeck(before, [{ op: 'set_geometry', refs: ['s2/2'], x: 90, allowOutside: true }])).result.ok, true);
    const both = await S.editDeck(before, [{ op: 'set_shape_text', slide: 2, shape: '2', paragraphs: ['New'] }, { op: 'format_text', refs: ['s2/2'], size: 20 }]);
    assert.equal(both.result.errors[0].message, 'Operation 1 sets the text of s2/2 and operation 2 its format. Make the text change in this edit and the format change in the next one.');
    assert.equal(both.out, null);
});

test('align, distribute, set_theme and set_slide_layout', async () => {
    const before = await layoutDeck();
    const aligned = await S.editDeck(before, [{ op: 'align', refs: ['s4/3', 's4/7'], edge: 'left', to: 'margins', margin: 2 }]);
    assertPackageDiff(before, aligned.out, { touched: ['ppt/slides/slide4.xml'], spans: aligned.spans });
    const deck = await deckOf(aligned.out);
    for (const id of ['3', '7']) assert.equal(Math.round(deck.slides[3].shapes.find((s) => s.id === id).box[0] * 12192000), 720000);
    const spread = await S.editDeck(before, [{ op: 'distribute', refs: ['s4/4', 's4/5', 's4/6'], direction: 'horizontal' }]);
    assert.equal(spread.result.ok, true, JSON.stringify(spread.result.errors));
    const theme = await S.editDeck(before, [{ op: 'set_theme', colors: { accent1: '#0F766E', dk1: '#111111' }, fonts: { major: 'Georgia' } }]);
    assertPackageDiff(before, theme.out, { touched: ['ppt/theme/theme1.xml'], spans: theme.spans });
    assert.ok(partText(theme.out, 'ppt/theme/theme1.xml').includes('<a:dk1><a:srgbClr val="111111"/></a:dk1>'), 'the system colour gives way to the new colour');
    assert.match(theme.result.applied[0].summary, /^Changed the theme: accent1 #0F766E, dk1 #111111, headings Georgia\. About \d+% of the deck/);
    const relaid = await S.editDeck(before, [{ op: 'set_slide_layout', slides: '1', layout: 'Photo' }]);
    assert.ok(relaid.result.errors[0].message.includes('layout "Photo" has no place for s1/2 "Title 1" (title)'), relaid.result.errors[0].message);
    const moved = await S.editDeck(before, [{ op: 'set_slide_layout', slides: '4', layout: 'Title and Content' }]);
    assertPackageDiff(before, moved.out, { touched: ['ppt/slides/_rels/slide4.xml.rels'] });
    assert.equal((await deckOf(moved.out)).slides[3].layout, 'Title and Content');
    const master = await S.editDeck(before, [{ op: 'set_layout_placeholder', layout: 'Photo', type: 'title' }]);
    assert.ok(master.result.errors[0].message.includes('slide masters and layouts are not changed in this round'));
});
