// @typecheck
/**
 * Page marks: a PDF read page by page gets a [Page N] line per page, in the
 * page texts and the flat text alike, so the Privacy Shield's per-page offsets
 * still land on the right characters; and the stored text is cut back into
 * those pages (or into blocks when it has none).
 *
 * Run: node --test core/documents/pageMarks.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { markPages, pagesOf, parsePageRange, countPageMarks } = require('./pageMarks.mts');
const { entitiesToFlatOffsets, pageSpans } = require('./pageOffsets');

const extraction = () => ({
    kind: 'text', source: 'pdfjs',
    text: 'Intro by Jan Jansen\n\nPage two text',
    pages: [{ pageNumber: 1, text: 'Intro by Jan Jansen' }, { pageNumber: 2, text: '' }, { pageNumber: 3, text: 'Page two text' }],
});

test('marks every non-empty page and keeps the flat text the pages joined', () => {
    const marked = markPages(extraction());
    assert.equal(marked.text, '[Page 1]\nIntro by Jan Jansen\n\n[Page 3]\nPage two text');
    for (const span of pageSpans(marked.pages)) {
        const page = marked.pages.find(p => p.pageNumber === span.page);
        assert.equal(marked.text.slice(span.start, span.end), page?.text);
    }
    // A finding on page 1 at its own offset lands on the same characters of the flat text.
    const at = marked.pages[0].text.indexOf('Jan Jansen');
    const [flat] = entitiesToFlatOffsets([[{ offset: at, length: 10 }]], marked.pages);
    assert.equal(marked.text.slice(flat.offset, flat.offset + 10), 'Jan Jansen');
});

test('leaves anything not read page by page alone', () => {
    const ocr = { kind: 'text', text: 'no pages' };
    assert.equal(markPages(ocr), ocr);
    const images = { kind: 'images', pages: [{ pageNumber: 1, text: 'x' }] };
    assert.equal(markPages(images), images);
});

test('cuts a stored text back into its pages, without the chat\'s wrapper', () => {
    const stored = `[a.pdf — extracted via pdfjs, 3 pages]\n---\n${markPages(extraction()).text}\n---`;
    const { pages, numbered } = pagesOf(stored);
    assert.equal(numbered, true);
    assert.deepEqual(pages, [{ page: 1, text: 'Intro by Jan Jansen' }, { page: 3, text: 'Page two text' }]);
    assert.equal(countPageMarks(stored), 2);
});

test('a markdown rule early in a file is not taken for the wrapper', () => {
    const { pages } = pagesOf('[Page 1]\nTitle\n---\nBody');
    assert.equal(pages[0].text, 'Title\n---\nBody');
});

test('a text without marks becomes blocks', () => {
    const { pages, numbered } = pagesOf(`${'a'.repeat(2000)}\n\n${'b'.repeat(2000)}\n\n${'c'.repeat(2000)}`);
    assert.equal(numbered, false);
    assert.ok(pages.length >= 2);
    assert.ok(pages.every(p => p.text.length <= 3000));
});

test('page ranges as a model writes them', () => {
    assert.deepEqual(parsePageRange('15'), { from: 15, to: 15 });
    assert.deepEqual(parsePageRange('3-5'), { from: 3, to: 5 });
    assert.deepEqual(parsePageRange('3–5'), { from: 3, to: 5 });
    assert.deepEqual(parsePageRange('pages 3 to 5'), { from: 3, to: 5 });
    assert.deepEqual(parsePageRange('5-3'), { from: 3, to: 5 });
    assert.deepEqual(parsePageRange(7), { from: 7, to: 7 });
    assert.equal(parsePageRange('5-').from, 5);
    assert.equal(parsePageRange('all'), null);
    assert.equal(parsePageRange('0'), null);
});
