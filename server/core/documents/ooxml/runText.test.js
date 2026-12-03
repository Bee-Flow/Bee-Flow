'use strict';
/**
 * core/documents/ooxml/runText.mts: the reader's text of a Word or DrawingML paragraph mapped
 * to its runs, plain-text search, which spans may change, and replacements written as splices
 * that keep every run property.
 *
 * Run: cd server && node --test core/documents/ooxml/runText.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const rt = require('./runText.mts');
const x = require('./xmlSpans.mts');
const { findAll } = require('./docx/replaceText.mts');

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** The paragraphs of a Word body made of `inner`, read with one field tracker. */
function word(inner) {
    const doc = x.parseXml(`<w:document ${W}><w:body>${inner}</w:body></w:document>`);
    const fields = new rt.FieldTracker();
    return { doc, fields, paragraphs: [...x.descendants(doc.root, 'p', rt.W_NS)].map((p) => rt.readParagraph(p, 'word', fields)) };
}

function drawing(inner) {
    const doc = x.parseXml(`<a:txBody ${A}>${inner}</a:txBody>`);
    return { doc, paragraphs: x.childElements(doc.root, 'p', rt.A_NS).map((p) => rt.readParagraph(p, 'drawing')) };
}

/** Replace every match of `find` in the first paragraph and return the new XML. */
function replaced(built, find, text, options = {}) {
    const pt = built.paragraphs[0];
    const matches = findAll(pt.text, find, options).filter((m) => rt.blockedBy(pt, m.start, m.end) === null);
    return x.applySplices(built.doc.source, rt.replacementSplices(built.doc.source, pt, matches.map((m) => ({ ...m, text }))));
}

test('Word: text across runs, tabs and breaks; deleted text, field instructions and hidden text left out', () => {
    const { paragraphs: [pt] } = word('<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Net </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>pro</w:t></w:r><w:proofErr w:type="spellStart"/><w:r><w:t>fit</w:t><w:tab/><w:t>12</w:t><w:br/></w:r>'
        + '<w:del w:id="1" w:author="A"><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r></w:p>');
    assert.equal(pt.text, 'Net profit\t12\n');
    assert.deepEqual(pt.pieces.map((p) => p.before), [null, null, null, null, null, null]);
    assert.ok(pt.features.has('tracked change'));
});

test('Word: a complex field is a locked span, and a field spanning paragraphs locks them all', () => {
    const { paragraphs, fields } = word('<w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve"> of</w:t></w:r></w:p>'
        + '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>TOC \\o</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Intro</w:t></w:r></w:p><w:p><w:r><w:t>Scope</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p><w:p><w:r><w:t>Body</w:t></w:r></w:p>');
    assert.equal(paragraphs[0].text, 'Page 3 of');
    assert.equal(rt.blockedBy(paragraphs[0], 5, 6), 'field');
    assert.equal(rt.blockedBy(paragraphs[0], 0, 4), null);
    assert.equal(rt.blockedBy(paragraphs[0], 3, 7), 'field');
    assert.equal(rt.blockedBy(paragraphs[1], 0, 5), 'field');
    assert.equal(rt.blockedBy(paragraphs[2], 0, 5), 'field');
    assert.equal(rt.blockedBy(paragraphs[3], 0, 4), null);
    assert.deepEqual(fields.instructions, ['PAGE', 'TOC']);
});

test('Word: a match across a hyperlink, content control, insertion, bookmark or comment edge is blocked; inside one it is not', () => {
    const { paragraphs } = word('<w:p><w:r><w:t xml:space="preserve">See </w:t></w:r><w:hyperlink r:id="rId1" xmlns:r="urn:r"><w:r><w:t>our site</w:t></w:r></w:hyperlink></w:p>'
        + '<w:p><w:r><w:t xml:space="preserve">Client: </w:t></w:r><w:sdt><w:sdtContent><w:r><w:t>Acme</w:t></w:r></w:sdtContent></w:sdt></w:p>'
        + '<w:p><w:r><w:t xml:space="preserve">a </w:t></w:r><w:bookmarkStart w:id="0" w:name="m"/><w:r><w:t>b</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>'
        + '<w:p><w:r><w:t xml:space="preserve">x </w:t></w:r><w:ins w:id="2" w:author="A"><w:r><w:t>y</w:t></w:r></w:ins></w:p>'
        + '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>noted</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:t xml:space="preserve"> rest</w:t></w:r></w:p>');
    assert.equal(rt.blockedBy(paragraphs[0], 0, 7), 'hyperlink');
    assert.equal(rt.blockedBy(paragraphs[0], 4, 12), null);
    assert.equal(rt.blockedBy(paragraphs[1], 6, 12), 'content control');
    assert.equal(rt.blockedBy(paragraphs[1], 8, 12), null);
    assert.equal(rt.blockedBy(paragraphs[2], 0, 3), 'bookmark');
    assert.equal(rt.blockedBy(paragraphs[3], 0, 3), 'tracked change');
    assert.equal(rt.blockedBy(paragraphs[4], 3, 8), 'comment');
    assert.equal(rt.blockedBy(paragraphs[4], 0, 5), null);
});

test('findAll: plain text, any case by default, whole words on request, no pattern syntax', () => {
    assert.deepEqual(findAll('Acme acme ACME', 'acme'), [{ start: 0, end: 4 }, { start: 5, end: 9 }, { start: 10, end: 14 }]);
    assert.deepEqual(findAll('Acme acme', 'acme', { matchCase: true }), [{ start: 5, end: 9 }]);
    assert.deepEqual(findAll('cat catalog cat_x scat cat', 'cat', { wholeWord: true }), [{ start: 0, end: 3 }, { start: 23, end: 26 }]);
    assert.deepEqual(findAll('a.c abc', 'a.c'), [{ start: 0, end: 3 }]);
    assert.deepEqual(findAll('aaa', 'aa'), [{ start: 0, end: 2 }]);
    assert.deepEqual(findAll('Straße STRASSE', 'straße'), [{ start: 0, end: 6 }]);
});

test('Word replacement across runs: the first run takes the text with its own properties, emptied runs go', () => {
    const built = word('<w:p><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">Net </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>pro</w:t></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>fit up</w:t></w:r></w:p>');
    const out = replaced(built, 'profit', 'margin');
    assert.equal(out.includes('<w:r><w:rPr><w:b/></w:rPr><w:t>margin</w:t></w:r>'), true);
    assert.equal(out.includes('<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve"> up</w:t></w:r>'), true);
    assert.equal(out.includes('<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">Net </w:t></w:r>'), true);
    const again = word(out.slice(out.indexOf('<w:body>') + 8, out.indexOf('</w:body>'))).paragraphs[0];
    assert.equal(again.text, 'Net margin up');
});

test('Word replacement: several matches in one run, leading spaces kept, tabs and line breaks written as elements', () => {
    const built = word('<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>a-b-a</w:t></w:r></w:p>');
    assert.ok(replaced(built, 'a', ' x').includes('<w:t xml:space="preserve"> x-b- x</w:t>'));
    const tabbed = replaced(word('<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Name: X</w:t></w:r></w:p>'), ': ', '\t');
    assert.ok(tabbed.includes('<w:r><w:rPr><w:b/></w:rPr><w:t>Name</w:t><w:tab/><w:t>X</w:t></w:r>'), tabbed);
    const broken = replaced(word('<w:p><w:r><w:t>one two</w:t></w:r></w:p>'), ' ', '\n');
    assert.ok(broken.includes('<w:r><w:t>one</w:t><w:br/><w:t>two</w:t></w:r>'), broken);
});

test('Word replacement with nothing removes the runs it empties, not runs that hold more', () => {
    const built = word('<w:p><w:r><w:t xml:space="preserve">keep </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>drop</w:t></w:r><w:r><w:t>me</w:t><w:lastRenderedPageBreak/></w:r></w:p>');
    const out = replaced(built, 'dropme', '');
    assert.ok(!out.includes('<w:b/>'));
    assert.ok(out.includes('<w:r><w:lastRenderedPageBreak/></w:r>'), out);
    assert.ok(out.includes('keep '));
});

test('DrawingML: runs, a:br and a:fld; a hyperlink run is its own span; a replacement with a line break splits the run', () => {
    const built = drawing('<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" b="1"/><a:t>Acme </a:t></a:r><a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rId2"/></a:rPr><a:t>site</a:t></a:r><a:br><a:rPr lang="en-US"/></a:br><a:fld id="{1}" type="slidenum"><a:rPr lang="en-US"/><a:t>4</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>');
    const [pt] = built.paragraphs;
    assert.equal(pt.text, 'Acme site\n4');
    assert.equal(rt.blockedBy(pt, 0, 9), 'hyperlink');
    assert.equal(rt.blockedBy(pt, 5, 9), null);
    assert.equal(rt.blockedBy(pt, 10, 11), 'field');
    const out = replaced(built, 'Acme ', 'Acme\nCorp ');
    assert.ok(out.includes('<a:r><a:rPr lang="en-US" b="1"/><a:t>Acme</a:t></a:r><a:br><a:rPr lang="en-US" b="1"/></a:br><a:r><a:rPr lang="en-US" b="1"/><a:t>Corp </a:t></a:r>'), out);
    assert.equal(drawing(out.slice(out.indexOf('>') + 1, out.lastIndexOf('<'))).paragraphs[0].text, 'Acme\nCorp site\n4');
});

test('escaping: replacement text is escaped and characters XML cannot hold are dropped', () => {
    const out = replaced(word('<w:p><w:r><w:t>X</w:t></w:r></w:p>'), 'X', 'R&D <team> \u0001"q"');
    assert.ok(out.includes('<w:t>R&amp;D &lt;team&gt; "q"</w:t>'), out);
    assert.ok(x.isWellFormedXml(out));
});
