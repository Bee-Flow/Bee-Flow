'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { tokenize, splitPassages, bm25, fuseRanks, rankPassages, excerpt, _internals } = require('./passages');

test('tokenize: lower case, accents and stop words out, long words also as a stem prefix', () => {
    assert.deepStrictEqual(tokenize('De Prijzen van het Café, 2026!'), ['prijzen', 'prijz*', 'cafe', '2026']);
    assert.deepStrictEqual(tokenize('a 5 x'), ['5']);
});

test('splitPassages: blocks under their heading, long blocks cut at sentences', () => {
    const long = 'Een zin over het onderwerp. '.repeat(80);
    const ps = splitPassages(`# Titel\n\nIntro.\n\n## Deel 2\n\n${long}\n\nSlot.`);
    assert.strictEqual(ps[0].text, '# Titel\nIntro.');
    assert.ok(ps.slice(1).every((p) => p.heading === '## Deel 2' && p.text.startsWith('## Deel 2\n')));
    assert.ok(ps.every((p) => p.text.length <= _internals.MAX_BLOCK_CHARS + 20), 'no passage grows past the block limit');
    assert.deepStrictEqual(ps.map((p) => p.index), ps.map((_, i) => i));
    assert.deepStrictEqual(splitPassages(''), []);
});

test('bm25: the doc with the rare query word wins; no query, no score', () => {
    const docs = [['werkplek', 'veilig'], ['ventilatie', 'werkplek'], ['werkplek']];
    const scores = bm25(['ventilatie'], docs);
    assert.ok(scores[1] > 0 && scores[0] === 0 && scores[2] === 0);
    assert.deepStrictEqual(bm25([], docs), [0, 0, 0]);
});

test('fuseRanks: an item high in both orders beats one high in one', () => {
    const fused = fuseRanks([[0, 1, 2], [1, 0, 2]]);
    assert.ok(fused.get(0) === fused.get(1));
    assert.ok(fused.get(1) > fused.get(2));
});

test('rankPassages: lexical by default; a semantic score reorders the candidates', async () => {
    const ps = splitPassages('# A\n\nOver de ventilatie van ruimtes.\n\n# B\n\nVentilatie en luchtverversing op de werkplek.\n\n# C\n\nOver iets anders.');
    const lexical = await rankPassages('ventilatie werkplek', ps);
    assert.strictEqual(lexical[0].index, 1);
    assert.strictEqual(lexical[lexical.length - 1].score, 0);
    const semantic = await rankPassages('ventilatie', ps, { score: async (_q, texts) => texts.map((t) => (t.includes('ruimtes') ? 0.9 : 0.1)) });
    assert.strictEqual(semantic[0].index, 0);
    const broken = await rankPassages('ventilatie', ps, { score: async () => { throw new Error('model down'); } });
    assert.strictEqual(broken.length, 3, 'a failing semantic score falls back to BM25');
});

test('rankPassages: without a word in common the semantic score decides among the first passages', async () => {
    const ps = splitPassages('# A\n\nEen.\n\n# B\n\nTwee.\n\n# C\n\nDrie.');
    const ranked = await rankPassages('aircondition', ps, { score: async (_q, texts) => texts.map((t) => (t.includes('Drie') ? 1 : 0)) });
    assert.strictEqual(ranked[0].index, 2);
});

test('excerpt: best passages within the budget, in page order, gaps marked; the start when nothing matches', () => {
    const ps = [0, 1, 2, 3, 4].map((i) => ({ text: `Passage ${i} `.repeat(10).trim(), heading: '', index: i }));
    const out = excerpt(ps, [{ index: 3, score: 2 }, { index: 1, score: 1 }, { index: 0, score: 0 }], 300);
    assert.ok(out.startsWith('[…]\n\nPassage 1'));
    assert.ok(out.indexOf('Passage 1') < out.indexOf('Passage 3'));
    assert.match(out, /Passage 1[^\n]*\n\n\[…\]\n\nPassage 3[^\n]*\n\n\[…\]$/);
    const head = excerpt(ps, ps.map((p) => ({ index: p.index, score: 0 })), 250);
    assert.ok(head.startsWith('Passage 0'));
    assert.strictEqual(excerpt([], [], 100), '');
});
