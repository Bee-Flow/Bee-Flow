'use strict';

/**
 * The page facts office_edit gives after changing a Word document (./officePageFacts.mts): how many pages it has now,
 * and what stands alone on a last page that holds only a little (the closing and signature of a letter).
 *
 * Run: cd server && node --test integrations/officePageFacts.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { wordPageFacts, pageFactsLine } = require('./officePageFacts.mts');

const lines = (...texts) => texts.map((s) => ({ s, eol: true }));
const input = { storageKey: 'users/u1/documents/2_x_Brief.docx', userId: 'u1', bytes: Buffer.from('PK'), format: 'docx' };

function deps(pages, { pdf = Buffer.from('%PDF') } = {}) {
    const asked = [];
    return {
        asked,
        pdfOf: async () => pdf,
        analyse: async (_pdf, wanted) => {
            asked.push(wanted);
            return { totalPages: pages.length, pages: wanted.filter((n) => n <= pages.length).map((n) => ({ page: n, items: pages[n - 1], chars: pages[n - 1].reduce((k, i) => k + i.s.length, 0) })) };
        },
    };
}

test('a letter whose closing ran onto page 2: the facts name the page and what stands alone on it', async () => {
    const d = deps([lines('Geachte heer Jansen,', 'Een lange brief over de bakkerij en de nieuwe ovens.'), lines('Met vriendelijke groet,', 'Ria de Boer')]);
    const facts = await wordPageFacts(input, d);
    assert.match(facts, /2 pages/);
    assert.match(facts, /Page 2 holds only: "Met vriendelijke groet, Ria de Boer"/);
    assert.match(facts, /one page/);
    assert.deepEqual(d.asked, [[], [2]], 'the count first, then only the last page');
});

test('one page, a full last page, no converter: a short fact or nothing', async () => {
    assert.equal(await wordPageFacts(input, deps([lines('Kort memo.')])), 'The document is 1 page now.');
    const full = lines(...Array.from({ length: 30 }, (_, k) => `Regel ${k} met genoeg tekst om een pagina te vullen.`));
    assert.equal(await wordPageFacts(input, deps([full, full])), 'The document is 2 pages now.');
    assert.equal(await wordPageFacts(input, deps([], { pdf: null })), null, 'no picture of the file: no facts');
    assert.equal(await wordPageFacts({ ...input, format: 'xlsx' }, deps([lines('x')])), null, 'only Word documents');
    assert.equal(pageFactsLine(3, 'x'.repeat(2000)), 'The document is 3 pages now.');
});
