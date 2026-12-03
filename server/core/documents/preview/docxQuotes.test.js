/**
 * core/documents/preview/docxQuotes.mts — text selected on the PDF pages of a Word file, mapped to the
 * document's own paragraphs with a plain string match: spacing, ligatures and capitals of the PDF
 * text do not matter, a quote over two paragraphs covers both, a repeated quote takes the match on
 * or next to its page (else the first, with a note) and of those the paragraph it is the whole of (else the
 * ones it starts), and a quote that matches nothing has no refs.
 *
 * Run: cd server && node --test core/documents/preview/docxQuotes.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { matchQuotes, fold } = require('./docxQuotes.mts');
const { runOoxmlJobInProcess } = require('../ooxml/worker.mts');

const body = (...texts) => ({ body: true, paragraphs: texts.map((text, i) => ({ ref: `p:${i + 1}`, text })) });

test('fold drops whitespace and soft hyphens, folds ligatures and capitals', () => {
    assert.equal(fold('Betaling binnen  30\nDAGEN'), 'betalingbinnen30dagen');
    assert.equal(fold('ﬁnal pay­ment'), 'finalpayment');
});

test('a unique quote maps to its paragraph, whatever the PDF did to the spacing', () => {
    const stories = [body('Introduction', 'Betaling binnen 30 dagen na factuurdatum.', 'Closing words')];
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Betaling  binnen 30\ndagen', page: 1 }]), [{ page: 1, refs: ['p:2'] }]);
});

test('a quote over two paragraphs covers both', () => {
    const stories = [body('First part ends here.', 'Second part starts here.', 'Third')];
    assert.deepEqual(matchQuotes(stories, [{ quote: 'ends here.\nSecond part', page: 1 }])[0].refs, ['p:1', 'p:2']);
});

test('a repeated quote: the match on or next to its page, else the first with a note', () => {
    const filler = Array.from({ length: 8 }, (_, i) => `Filler paragraph number ${i} with some words in it.`);
    const stories = [body('Total due', ...filler, 'Total due', ...filler)];
    const [late] = matchQuotes(stories, [{ quote: 'Total due', page: 4 }], 4);
    assert.deepEqual(late.refs, ['p:10']);
    assert.equal(late.note, undefined);
    const [early] = matchQuotes(stories, [{ quote: 'Total due', page: 1 }], 4);
    assert.deepEqual(early.refs, ['p:1']);
    const [unknownPages] = matchQuotes(stories, [{ quote: 'Total due', page: 3 }]);
    assert.deepEqual(unknownPages.refs, ['p:1']);
    assert.match(unknownPages.note, /appears 2 times; the first is used/);
});

test('a repeated quote on one page: the paragraph it is the whole of, else the one it starts, else all', () => {
    const stories = [body('Acme Installations Ltd.', 'Dear Ms Smith,', 'We thank you on behalf of Acme Installations Ltd. for your order.', 'Acme Installations Ltd. Main Street 1')];
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Acme Installations Ltd.', page: 1 }], 1)[0].refs, ['p:1']);
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Acme Installa', page: 1 }], 1)[0].refs, ['p:1', 'p:4']);
    assert.deepEqual(matchQuotes(stories, [{ quote: 'on behalf of', page: 1 }], 1)[0].refs, ['p:3']);
    const twice = [body('Pay within 30 days, or pay within 30 days.')];
    assert.deepEqual(matchQuotes(twice, [{ quote: 'within 30 days', page: 1 }], 1)[0].refs, ['p:1']);
});

test('a list number in front of a line still finds the paragraph; nothing found leaves no refs', () => {
    const stories = [body('Heading', 'Deliver the goods on time')];
    assert.deepEqual(matchQuotes(stories, [{ quote: '1. Deliver the goods on time', page: 1 }])[0].refs, ['p:2']);
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Not in this document at all', page: 2 }]), [{ page: 2, refs: [] }]);
    assert.deepEqual(matchQuotes(stories, [{ quote: ' a ', page: 1 }])[0].refs, []);
});

test('a word the page hyphenated at a line end still finds its paragraph; a real hyphen is kept first', () => {
    const SHY = '\u00AD';
    const stories = [body('Intro', `De arbeids${SHY}ongeschiktheids${SHY}verzekering is apart.`, 'Stuur een e-mail naar ons.')];
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Arbeids-', page: 1 }])[0].refs, ['p:2']);
    assert.deepEqual(matchQuotes(stories, [{ quote: 'De arbeids-\nongeschiktheids-\nverzekering', page: 1 }])[0].refs, ['p:2']);
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Stuur een e-\nmail naar ons', page: 1 }])[0].refs, ['p:3']);
});

test('a header line matches its own story, never text running into the body', () => {
    const stories = [body('Body text'), { body: false, paragraphs: [{ ref: 'p:h1', text: 'Company report' }] }];
    assert.deepEqual(matchQuotes(stories, [{ quote: 'Company report', page: 3 }], 5)[0].refs, ['p:h1']);
    assert.deepEqual(matchQuotes(stories, [{ quote: 'textCompany', page: 1 }])[0].refs, []);
});

test('the docx.quotes job reads a real document: refs, their text, and refs that are not there', async () => {
    const d = require('docx');
    const doc = new d.Document({ sections: [{ children: [
        new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Offer')] }),
        new d.Paragraph({ children: [new d.TextRun('Payment within '), new d.TextRun({ text: '30 days', bold: true }), new d.TextRun('.')] }),
    ] }] });
    const buffer = await d.Packer.toBuffer(doc);
    const { result } = await runOoxmlJobInProcess({ handler: 'docx.quotes', buffer, args: { quotes: [{ quote: 'Payment within 30', page: 1 }], refs: ['p:nope'] } });
    assert.equal(result.matches[0].refs.length, 1);
    const ref = result.matches[0].refs[0];
    assert.ok(ref.startsWith('p:'));
    assert.deepEqual(result.known, [ref]);
    assert.deepEqual(result.unknown, ['p:nope']);
    assert.equal(result.texts[ref], 'Payment within 30 days.');
});
