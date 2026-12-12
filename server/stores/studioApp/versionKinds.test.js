'use strict';

/**
 * What kind each row of the version history is (./versionKinds.mts), read from the summary its
 * writer stored, and the builder's summaries this reading depends on.
 *
 * Run: cd server && node --test stores/studioApp/versionKinds.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyVersionSummary } = require('./versionKinds.mts');

test('every summary a writer stores reads as a kind, a maker and a step', () => {
    const cases = [
        ['Published', 'published', { kind: 'published', madeBy: 'person', step: 'published' }],
        ['Published', 'checkpoint', { kind: 'published', madeBy: 'person', step: 'published' }],
        ['AI checkpoint — before plan', 'checkpoint', { kind: 'checkpoint', madeBy: 'builder', step: 'before_plan' }],
        ['AI checkpoint — Customer screens', 'checkpoint', { kind: 'checkpoint', madeBy: 'builder', step: 'phase', note: 'Customer screens' }],
        ['AI build finished', 'checkpoint', { kind: 'autosave', madeBy: 'builder', step: 'finished' }],
        ['AI change', 'checkpoint', { kind: 'autosave', madeBy: 'builder', step: 'change' }],
        ['Before restoring v-1', 'checkpoint', { kind: 'autosave', madeBy: 'person', step: 'before_restore', restoredFromId: 'v-1' }],
        ['Restored from v-1', 'checkpoint', { kind: 'restore', madeBy: 'person', step: 'restored', restoredFromId: 'v-1' }],
        ['Checkpoint', 'checkpoint', { kind: 'checkpoint', madeBy: 'person', step: 'saved' }],
        ['', 'checkpoint', { kind: 'checkpoint', madeBy: 'person', step: 'saved' }],
        ['Before the big import', 'checkpoint', { kind: 'checkpoint', madeBy: 'person', step: 'note', note: 'Before the big import' }],
    ];
    for (const [summary, lane, want] of cases) assert.deepEqual(classifyVersionSummary(summary, lane), want, summary);
});

test('the builder writes exactly the summaries the history reads', () => {
    const turnEnd = require('../../usecases/ai/appStudioBuilder/turnEndVersion');
    assert.equal(classifyVersionSummary(turnEnd.BUILD_FINISHED_SUMMARY, 'checkpoint').step, 'finished');
    assert.equal(classifyVersionSummary(turnEnd.CHANGE_SUMMARY, 'checkpoint').step, 'change');
});

test('a phase checkpoint the builder writes reads back as that phase', () => {
    const { builderPhaseSummary } = require('./versionKinds.mts');
    assert.deepEqual(classifyVersionSummary(builderPhaseSummary('Customer screens'), 'checkpoint'),
        { kind: 'checkpoint', madeBy: 'builder', step: 'phase', note: 'Customer screens' });
    // A phase without a name is still the builder's, never a person's note.
    assert.equal(classifyVersionSummary(builderPhaseSummary(undefined), 'checkpoint').madeBy, 'builder');
});
