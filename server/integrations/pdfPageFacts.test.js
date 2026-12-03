'use strict';
/**
 * The checkable facts of a PDF made in the chat (integrations/pdfPageFacts.mts): the check as one line,
 * the headings per page read from the PDF's own text (lines set clearly larger than the body), and the
 * files list of a later turn that keeps them (core/documents/chatFilesPrompt.mts).
 *
 * Run: cd server && node --test integrations/pdfPageFacts.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLine, factsLine, pageHeadings, pageLines } = require('./pdfPageFacts.mts');
const { filesManifest } = require('../core/documents/chatFilesPrompt.mts');
const { collectChatFiles } = require('../core/documents/chatFiles.mts');

const line = (text, size) => ({ text, x: 0, endX: 100, y: 0, size, columns: false });

test('headings per page: the larger lines, not the body text, not a long sentence set large', () => {
    const pages = [
        { height: 842, lines: [line('Offerte', 22), line('Geachte heer Visser,', 10), line('Werkzaamheden', 14), line('Vervangen groepenkast en aardlekschakelaars in de meterkast', 10)] },
        { height: 842, lines: [line('Voorwaarden', 14), line('Betaling binnen 30 dagen.', 10), line('x'.repeat(120), 16)] },
        { height: 842, lines: [line('Alleen tekst hier, geen kop.', 10)] },
    ];
    assert.deepEqual(pageHeadings(pages), [['Offerte', 'Werkzaamheden'], ['Voorwaarden'], []]);
    assert.deepEqual(pageHeadings([]), []);
});

test('the check line and the facts line', () => {
    const result = { ok: false, facts: 103, kept: 103, sentences: 40, sentencesKept: 36, missing: [], changed: [], fewer: [], reworded: [], placeholders: [], sourceEmpty: false, truncated: false };
    const check = checkLine(result, 'Offerte.pdf');
    assert.equal(check, 'check: 103 of 103 facts match Offerte.pdf; 4 sentences worded differently');
    const pages = pageLines([['Offerte'], ['Totaal € 1.975,30'], ['Voorwaarden']], [['Offerte'], [], ['Voorwaarden']]);
    assert.equal(factsLine(check, pages), `${check}. pages: 1: headings: Offerte; 2: no heading, starts "Totaal € 1.975,30"; 3: headings: Voorwaarden`);
    assert.equal(factsLine(null, []), '');
});

test('a later turn\'s files list keeps a made PDF\'s facts, and says to answer from them', () => {
    const card = {
        kind: 'pdf', name: 'Offerte nieuw.pdf', officeOf: {
            name: 'Offerte nieuw.pdf', version: 2, storageKey: 'users/u1/documents/x_Offerte nieuw.pdf', format: 'pdf',
            built: { documentId: 'doc1', fingerprint: 'fp' }, facts: 'check: 103 of 103 facts match Offerte.pdf. pages: 1: headings: Offerte',
        },
    };
    const files = collectChatFiles([{ role: 'assistant', files: [card] }], 'u1');
    assert.deepEqual(files[0].built, { documentId: 'doc1', fingerprint: 'fp' });
    const manifest = filesManifest(files);
    assert.ok(manifest.includes('Latest version: 2. Facts (v2): check: 103 of 103 facts match Offerte.pdf. pages: 1: headings: Offerte.'), manifest);
    assert.ok(manifest.includes('Answer what a file now holds or whether it matches only from these lines, a tool result or a fresh look'), manifest);
});
