/**
 * A turn that would end on an announcement gets one more round (./closingCheck.mts, wired in
 * ./buildRound.js settleToolLessRound): the person reads what was done and what was not, never a promise.
 *
 * Run: cd server && node --test usecases/ai/appStudioBuilder/closingCheck.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { announcesInsteadOfClosing, CLOSING_NOTE } = require('./closingCheck.mts');
const { settleToolLessRound } = require('./buildRound');

test('a closing that only announces work is told apart from one that reports', () => {
    for (const said of [
        'Ik bekijk eerst de huidige opslagactie en de tabel.',
        'Ik ga nu de klantkolom vullen…',
        'Let me check the save action first.',
        "I'll wire the button next.",
        'Eerst kijk ik naar het formulier:',
    ]) assert.equal(announcesInsteadOfClosing(said), true, said);
    for (const said of [
        'Het vinkje Facturabel staat in het formulier. De kolom Klant heb ik niet gevuld: het formulier kiest een naam, geen klantrecord.',
        'The form now saves the Billable box. I did not fill the Client column.',
        '', null,
    ]) assert.equal(announcesInsteadOfClosing(said), false, String(said));
});

function ctxAndState() {
    const messages = [];
    const ctx = { messages, sendError: () => { throw new Error('no error expected'); }, modelId: 'm' };
    const ls = { truncationRetries: 0, truncationRaises: 0, emptyReplyRetries: 0, invalidArgsRetries: 0, roundMaxTokens: 1000 };
    return { ctx, ls, messages };
}

test('the turn does not end on "Ik bekijk eerst …": the model gets one round to do it or to close truthfully', () => {
    const { ctx, ls, messages } = ctxAndState();
    const announce = { content: 'Ik bekijk eerst de huidige opslagactie en de tabel.', finishReason: 'stop' };
    assert.equal(settleToolLessRound(announce, null, [], 3, ctx, ls), 'retry');
    assert.equal(messages.at(-2).content, announce.content);
    assert.equal(messages.at(-1).content, CLOSING_NOTE);
    // Once per turn: a second announcement ends the turn as it is.
    assert.equal(settleToolLessRound(announce, null, [], 4, ctx, ls), 'done');
});

test('a closing that reports ends the turn at once', () => {
    const { ctx, ls, messages } = ctxAndState();
    const report = { content: 'Het vinkje staat in het formulier. De kolom Klant heb ik niet gevuld, omdat het formulier geen klantrecord kiest.', finishReason: 'stop' };
    assert.equal(settleToolLessRound(report, null, [], 3, ctx, ls), 'done');
    assert.equal(messages.length, 0);
});
