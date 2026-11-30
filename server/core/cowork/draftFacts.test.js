// @typecheck strict
/**
 * Figures in a drafted answer that the mail does not contain (./draftFacts.mts).
 *
 * Run: cd server && node --test core/cowork/draftFacts.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { figuresOf, unverifiedFigures, canonical, unverifiedNote, MAX_UNVERIFIED } = require('./draftFacts.mts');

test('one figure in its several spellings is the same figure', () => {
    assert.strictEqual(canonical('1.250,00'), '1250');
    assert.strictEqual(canonical('1,250.00'), '1250');
    assert.strictEqual(canonical('1250'), '1250');
    assert.strictEqual(canonical('0612'), '612');
});

test('a figure from the mail is known; an amount, date or percentage that is not, is named as written', () => {
    const mail = figuresOf('Uw factuur 2026-0042 van € 1.250,00 vervalt op 12-03-2026.');
    assert.deepStrictEqual(unverifiedFigures('Het bedrag van €1250 staat op factuur 2026-0042, te betalen voor 12-03-2026.', mail), []);
    assert.deepStrictEqual(unverifiedFigures('We geven 15% korting en storten € 300,00 terug voor 1-4-2026.', mail), ['15', '300,00', '1-4-2026']);
});

test('single digits are left out, and the list stops at MAX_UNVERIFIED', () => {
    assert.deepStrictEqual(unverifiedFigures('U krijgt 2 bijlagen en 1 vraag.', new Set()), []);
    const many = Array.from({ length: 15 }, (_, i) => String(100 + i)).join(' ');
    assert.strictEqual(unverifiedFigures(many, new Set()).length, MAX_UNVERIFIED);
});

test('a date whose parts are all in the mail counts as known', () => {
    assert.deepStrictEqual(unverifiedFigures('Op 12/03 bellen we.', figuresOf('We spreken elkaar 12 maart, om 03 uur.')), []);
});

test('the note to the run names the figures and what to do with them', () => {
    assert.match(unverifiedNote(['15%']), /Check: 15% is not in the email/);
    assert.match(unverifiedNote(['1', '2']), /are not in the email/);
});
