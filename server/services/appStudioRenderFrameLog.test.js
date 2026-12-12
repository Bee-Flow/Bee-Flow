'use strict';

/**
 * The React block frames' console in a headless render (./appStudioRenderFrameLog.mts): the lines
 * the relay carried, plus the lines only the frame's own console has (what the browser writes
 * there, a frame without a relay), each line once.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mergeFrameLog, frameConsoleEntry, fromBlockFrame, FRAME_CONSOLE_KEEP } = require('./appStudioRenderFrameLog.mts');

test('a frame line the relay carried is not added again; one the relay never saw is', () => {
    const relayed = [{ nodeId: 'cmp_a', level: 'error', text: 'from the block' }];
    const frame = [
        frameConsoleEntry('error', 'from the block'),
        frameConsoleEntry('error', "Connecting to 'https://example.invalid/' violates the following Content Security Policy directive: \"connect-src 'none'\"."),
        frameConsoleEntry('warning', 'a warning the browser wrote'),
    ];
    assert.deepEqual(mergeFrameLog(relayed, frame), [
        relayed[0],
        { level: 'error', text: frame[1].text },
        { level: 'warn', text: 'a warning the browser wrote' },
    ]);
});

test('each relayed line accounts for one frame line: the same text written twice by the frame and once by the relay stays twice', () => {
    const relayed = [{ nodeId: 'cmp_a', level: 'error', text: 'x' }];
    const frame = [frameConsoleEntry('error', 'x'), frameConsoleEntry('error', 'x')];
    assert.equal(mergeFrameLog(relayed, frame).length, 2);
});

test('the frame lines added are capped and cut like the relay\'s', () => {
    const frame = Array.from({ length: FRAME_CONSOLE_KEEP + 10 }, (_, i) => frameConsoleEntry('error', `${i} ${'y'.repeat(600)}`));
    const out = mergeFrameLog([], frame);
    assert.equal(out.length, FRAME_CONSOLE_KEEP);
    assert.equal(out[0].text.length, 500);
});

test('only a srcdoc document counts as a block frame', () => {
    assert.equal(fromBlockFrame({ location: () => ({ url: 'about:srcdoc' }) }), true);
    assert.equal(fromBlockFrame({ location: () => ({ url: 'https://preview.local/' }) }), false);
    assert.equal(fromBlockFrame({}), false);
});
