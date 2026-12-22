'use strict';
/**
 * What a build agent of a team run was given, held against the app (./assignment.mts), and the
 * sentences the run leaves for the person at its end (./runClosing.mts noteGaps).
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/team/assignment.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assignmentGaps, planGaps, unplacedCode, hasGaps } = require('./assignment.mts');
const { noteGaps } = require('./runClosing.mts');
const { noteDryRun, screenFeedback, deferredRead } = require('./screenProgress.mts');

const text = { id: 'cmp_t', type: 'text', props: { text: 'x' } };
const codeNode = (component) => ({ id: `cmp_${component}`, type: 'code_component', props: { component } });
const def = (screens, codeComponents = {}) => ({ screens, codeComponents });
const agent = (screens, extra = {}) => ({ id: 'build_a', kind: 'build', title: 'A', brief: '', after: [], screens, ...extra });

test('a protected table is never retried and an empty-screen hint includes only the assigned target', () => {
    const work = { ids: ['scr_own'], dryRunDenied: 0 };
    const draft = def([
        { id: 'scr_other', sections: [{ id: 'sec_other', children: [] }] },
        { id: 'scr_own', sections: [{ id: 'sec_own', children: [] }] },
    ]);
    assert.ok(noteDryRun(work, 'app_dry_run', false, 'no_grade'));
    assert.equal(deferredRead(work, 'app_dry_run').code, 'check_deferred');
    assert.equal(deferredRead(work, 'app_add_components'), null);
    const note = screenFeedback(work, draft).join('\n');
    assert.match(note, /Stop repeating it/);
    assert.match(note, /"screenId":"scr_own","parentId":"sec_own"/);
    assert.doesNotMatch(note, /scr_other|sec_other|Correct the arguments/);
});

test('a planned screen that is gone, or whose sections hold no component, is a gap; a screen with a component or a code screen is built', () => {
    const d = def([
        { id: 'scr_full', name: 'Full', sections: [{ id: 'sec_1', children: [text] }] },
        { id: 'scr_empty', name: 'Empty', sections: [{ id: 'sec_2', name: 'A named section', children: [] }] },
        { id: 'scr_code', name: 'Planning', kind: 'code', sections: [{ id: 'sec_3', children: [codeNode('Planning')] }] },
        { id: 'scr_new_id', name: 'Renamed Id', sections: [{ id: 'sec_4', children: [text] }] },
    ]);
    const gaps = assignmentGaps(agent([
        { name: 'Full', id: 'scr_full' }, { name: 'Empty', id: 'scr_empty' }, { name: 'Planning', id: 'scr_code' },
        { name: 'Dashboard', id: 'scr_gone' }, { name: 'renamed id', id: 'scr_old_id' },
    ]), d, new Set());
    assert.deepEqual(gaps.screens, [
        { screenId: 'scr_empty', name: 'Empty', gap: 'empty', agentId: 'build_a' },
        { screenId: 'scr_gone', name: 'Dashboard', gap: 'missing', agentId: 'build_a' },
    ], 'a screen whose id is gone but whose name is there counts as that screen');
    assert.deepEqual(gaps.code, []);
    assert.equal(hasGaps(gaps), true);
    assert.equal(hasGaps(assignmentGaps(agent([{ name: 'Full', id: 'scr_full' }]), d, new Set())), false);
    assert.deepEqual(assignmentGaps({ ...agent([{ name: 'Empty', id: 'scr_empty' }]), kind: 'data' }, d, new Set()), { screens: [], code: [] }, 'only a screens part is held to its screens');
});

test('a part that places code and holds none: the components of this run that no screen holds are its gap', () => {
    const d = def([
        { id: 'scr_a', name: 'A', sections: [{ id: 'sec_a', children: [text] }] },
        { id: 'scr_b', name: 'B', sections: [{ id: 'sec_b', children: [{ id: 'cmp_box', type: 'card', children: [codeNode('Placed')] }] }] },
    ], { Chart: {}, Placed: {}, Old: {} });
    assert.deepEqual(unplacedCode(d, new Set(['Old'])), ['Chart'], 'placed deep inside a container counts; a component from before the run is not this run\'s');
    assert.deepEqual(assignmentGaps(agent([{ name: 'A', id: 'scr_a' }], { usesCode: true }), d, new Set(['Old'])).code, ['Chart']);
    assert.deepEqual(assignmentGaps(agent([{ name: 'B', id: 'scr_b' }], { usesCode: true }), d, new Set(['Old'])).code, [], 'its screen holds a code component');
    assert.deepEqual(assignmentGaps(agent([{ name: 'A', id: 'scr_a' }]), d, new Set(['Old'])).code, [], 'a part that places no code');
});

test('at the end of a run the person reads one sentence per missing or empty planned screen and per code component of the run that no screen shows', () => {
    const plan = {
        summary: '', contract: '', leftOut: [],
        agents: [
            { id: 'code', kind: 'code', title: 'Code', brief: '', after: [], screens: [] },
            agent([{ name: 'Dashboard', id: 'scr_dash' }, { name: 'Forecast', id: 'scr_fc' }], { usesCode: true }),
        ],
    };
    const d = def([{ id: 'scr_fc', name: 'Forecast', sections: [{ id: 'sec', children: [] }] }], { ForecastChart: {} });
    const run = { plan, codeBefore: new Set(), left: [] };
    noteGaps(run, d);
    assert.deepEqual(run.left, [
        { key: 'studio_team.left_screen_missing', vars: { screen: 'Dashboard' } },
        { key: 'studio_team.left_screen_empty', vars: { screen: 'Forecast' } },
        { key: 'studio_team.left_code_unplaced', vars: { name: 'ForecastChart' } },
    ]);
    assert.deepEqual(planGaps(null, d, new Set()), { screens: [], code: [] }, 'a run without a plan has nothing to hold');
    const quiet = { plan: null, codeBefore: new Set(), left: [] };
    noteGaps(quiet, d);
    assert.deepEqual(quiet.left, []);
});
