'use strict';
/**
 * core/documents/ooxml/xlsx/spanMap.mts: after many rounds of splices, every character
 * outside the reported spans is still the original text, in order. Random rounds against
 * the same check the edit tests use.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/spanMap.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { SpanTracker } = require('./spanMap.mts');
const { applySplices } = require('../xmlEdit.mts');
const { assertOutsideSpansUnchanged } = require('../../../../testUtils/ooxmlPackageDiff');

/** A small deterministic generator, so a failure can be replayed. */
function random(seed) {
    let state = seed;
    return (n) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state % n;
    };
}

function randomSplices(next, length) {
    const count = 1 + next(4);
    const points = Array.from({ length: count * 2 }, () => next(length + 1)).sort((a, b) => a - b);
    const out = [];
    for (let k = 0; k < count; k += 1) {
        const start = points[2 * k];
        const end = next(3) === 0 ? start : points[2 * k + 1];
        out.push({ start, end, text: 'x'.repeat(next(5)) });
    }
    return out.filter((s, i) => i === 0 || s.start >= out[i - 1].end);
}

/** Where each character of the current text came from (-1: inserted). */
function applyToOrigins(origin, splices) {
    const out = [];
    let at = 0;
    for (const s of [...splices].sort((a, b) => a.start - b.start)) {
        out.push(...origin.slice(at, s.start), ...Array.from({ length: s.text.length }, () => -1));
        at = s.end;
    }
    return [...out, ...origin.slice(at)];
}

test('spans in original offsets survive any sequence of splice rounds', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
        const next = random(seed);
        const original = 'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(2);
        let text = original;
        let origin = [...original].map((_, i) => i);
        const tracker = new SpanTracker();
        for (let round = 0; round < 1 + next(6); round += 1) {
            const splices = randomSplices(next, text.length);
            text = applySplices(text, splices);
            tracker.apply(splices);
            origin = applyToOrigins(origin, splices);
        }
        const spans = tracker.spans();
        assertOutsideSpansUnchanged(original, text, spans, `seed ${seed}`);
        const kept = new Set(origin.filter((i) => i >= 0));
        for (let i = 0; i < original.length; i += 1) {
            const inside = spans.some((s) => i >= s.start && i < s.end);
            assert.equal(inside, !kept.has(i), `seed ${seed}: original character ${i} ${inside ? 'reported changed but kept' : 'removed but not reported'}`);
        }
    }
});
