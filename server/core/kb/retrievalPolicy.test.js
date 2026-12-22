// @typecheck strict
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { contextualVector, cpuScoreKind, language, stemmer, contextualText, terms, uniquePassages, relevant, retrievalPlan, preprocessQuery } = require('./retrievalPolicy');
const { ftsQueriesFor, fuseCandidates } = require('./localSearchSteps');
const { scoredResults } = require('../../integrations/kbSearchShaping');

test('query syntax uses implicit AND, not a literal AND, and does not lose short words', () => {
    assert.equal(ftsQueriesFor('ouderschapsverlof aanvragen').ftsQueryStr, '"ouderschapsverlof" "aanvragen"');
    assert.equal(ftsQueriesFor('x OR y').ftsQueryStr, '"x" "OR" "y"');
    assert.equal(preprocessQuery('History of medicine'), 'History of medicine');
    assert.deepEqual(terms('A + B'), ['A', 'B']);
    assert.ok(terms('育児休暇を申請する').length > 1);
    assert.ok(terms('การเดินทางไปทำงาน').length > 1);
    assert.equal(language('the company policy', 'pt-BR'), 'pt');
    assert.equal(stemmer(language('de vergoeding voor vervoer')), 'dutch');
    assert.equal(stemmer(language('旅行費用')), 'simple');
    assert.equal(stemmer("en');DROP"), 'simple');
    assert.equal(contextualText('Policy', 'Policy'), 'Policy');
    assert.equal(contextualText('Exceptions', 'Policy'), 'Policy\nExceptions');
});

test('preserve conflicting terms, even in long, otherwise identical passages', () => {
    const body = 'This policy applies to all covered orders delivered before the end of the current quarter.';
    const rows = ['14', '30', '14', '14%', '€14', '-14', '١٤', '٢٠', '14.5'].map(n => ({ content: body + ' ' + n }));
    assert.equal(uniquePassages(rows).length, 8);
    const clauses = ['30 USD', '30 EUR', 'must apply', 'must not apply', 'must apply'];
    assert.equal(uniquePassages(clauses.map(content => ({ content: body + content }))).length, 4);
    assert.equal(uniquePassages([{ content: '# Plan A\n' + body }, { content: '# Plan B\n' + body }]).length, 2);
});

test('a zero-score neighbor cannot hide a later comparison hit when reranking is offline', () => {
    const hit = { content: 'B', score_kind: 'rrf', score: 0.016, document_id: 'matched' };
    const neighbor = { ...hit, score: 0, document_id: 'adjacent' };
    const other = { ...hit, content: 'C' };
    const rows = uniquePassages([neighbor, other, hit]).filter(row => relevant(row, 0));
    assert.deepEqual(rows, [hit, other]);
    assert.deepEqual(uniquePassages([hit, other, neighbor]), rows);
});

test('a provider outage cannot turn the best hybrid hit into an empty tool response', () => {
    const hit = { id: 1, content: 'The exact answer' };
    const [row] = fuseCandidates([hit], [hit], { query: 'Where is the answer', topK: 5 });
    assert.ok(row.score < 0.035);
    assert.equal(relevant(row, 0.72), true);
    assert.equal(scoredResults([row], 0.35).length, 1);
    assert.equal(relevant({ score_kind: 'rrf', score: 0 }, 0), false);
    assert.equal(relevant({ score_kind: 'cpu', score: 0.04 }, 0.72), true);
    assert.equal(relevant({ score: 0.04 }, 0.72), false);
});

test('one bounded plan for simple, compound and versioned questions', () => {
    assert.equal(retrievalPlan('休暇', 4).mode, 'short');
    assert.equal(retrievalPlan('Quel est le délai de paiement ?', 5).mode, 'standard');
    assert.deepEqual(retrievalPlan('Compare 2025 and 2026', 5).variants, ['Compare 2025', 'Compare 2026']);
    assert.deepEqual(retrievalPlan('¿Cuánto cuesta? ¿Cuándo empieza?', 5).variants, ['¿Cuánto cuesta', '¿Cuándo empieza']);
    assert.equal(retrievalPlan('test; '.repeat(400), 10).variants.length, 1);
});

test('sentence punctuation never disables a metadata constraint or becomes part of a version', () => {
    for (const end of ['?', '？', '؟', '.', '。', '!']) {
        const plan = retrievalPlan('renewal type:meeting date:2026-03' + end, 5);
        assert.deepEqual(plan.filters, { type: 'meeting', date: '2026-03' });
        assert.equal(plan.query, 'renewal');
        assert.deepEqual(retrievalPlan('更新 version:2.1' + end, 5).filters, { version: '2.1' });
    }
});

test('follow-ups use a compatible previous topic only, never for a standalone question', () => {
    assert.equal(contextualVector('En in 2026?', '[0,1]', '[1,0]'), '[0.55,0.45]');
    assert.equal(contextualVector('来年呢？', '[0,1]', '[1,0]'), '[0.55,0.45]');
    for (const q of ['WHAT ABOUT\t2026?', 'وماذا عن العام القادم؟', '来年では?', '내년은요']) {
        assert.equal(contextualVector(q, '[0,1]', '[1,0]'), '[0.55,0.45]');
    }
    for (const q of ['Energy policy', 'Android', '来年呢？別の話', 'x'.repeat(100000)]) {
        assert.equal(contextualVector(q, '[0,1]', '[1,0]'), '[0,1]');
    }
    assert.equal(contextualVector('And in 2026?', '[0,1]', '[1]'), '[0,1]');
    assert.equal(contextualVector('New topic', '[0,1]', '[1,0]'), '[0,1]');
    assert.equal(contextualVector('And in 2026?', '[0,1]', null), '[0,1]');
});

test('weak CPU matches need agreement, zero scores never qualify', () => {
    const keep = (/** @type {number} */ index, /** @type {number} */ score) =>
        relevant({ score_kind: cpuScoreKind(0, index, score), score }, 0.72);
    assert.ok(keep(0, 0.004));
    assert.ok(!keep(1, 0.004));
    assert.ok(!keep(0, 0));
});
