/**
 * The definition rebase's own parts: the log of unsaved calls, the id renaming and the replay.
 * The replay through the real dispatcher and store seam is in builderTools.test.js (persistDraft
 * rebase) and studioAppRebase.pglite.test.js.
 *
 * Run: cd server && node --test appStudio/builderTools/definitionRebase.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const rebase = require('./definitionRebase.mts');

const def = (screens) => ({ screens: screens.map(([id, secId]) => ({ id, name: id, sections: [{ id: secId, children: [] }] })), actions: {} });

test('renameIds renames whole ids in keys and text, never a longer id that starts the same', () => {
    const map = new Map([['scr_ab', 'scr_xy']]);
    const out = rebase.renameIds({ scr_ab: 'go scr_ab', other: ['scr_abc', 'x.scr_ab.y', 'scr_ab_2'] }, map);
    assert.deepEqual(out, { scr_xy: 'go scr_xy', other: ['scr_abc', 'x.scr_xy.y', 'scr_ab_2'] });
});

test('alignIds pairs ids of the same kind, and refuses another count, another kind or an id already there', () => {
    const d = def([['scr_new', 'sec_new']]);
    assert.deepEqual(rebase.alignIds(d, ['scr_new', 'sec_new'], ['scr_old', 'sec_old']), def([['scr_old', 'sec_old']]));
    assert.equal(rebase.alignIds(d, ['scr_new'], ['scr_old', 'sec_old']), null);
    assert.equal(rebase.alignIds(d, ['scr_new', 'sec_new'], ['sec_old', 'scr_old']), null);
    assert.equal(rebase.alignIds(def([['scr_new', 'sec_new'], ['scr_old', 'sec_x']]), ['scr_new', 'sec_new'], ['scr_old', 'sec_old']), null);
});

test('the log holds a copy of each call with the ids it made; a save clears it', () => {
    const wrap = { def: def([['scr_a', 'sec_a']]) };
    const args = { name: 'B' };
    const before = wrap.def;
    wrap.def = def([['scr_a', 'sec_a'], ['scr_b', 'sec_b']]);
    rebase.noteUnsavedOp(wrap, 'app_add_screen', args, before);
    args.name = 'changed later';
    assert.deepEqual(rebase.unsavedOps(wrap), [{ name: 'app_add_screen', args: { name: 'B' }, minted: ['scr_b', 'sec_b'], state: {} }]);
    rebase.clearUnsavedOps(wrap);
    assert.deepEqual(rebase.unsavedOps(wrap), []);
});

test('replayUnsavedOps runs each call with the state it read the first time, not the state the turn ended with', async () => {
    const wrap = { def: def([['scr_a', 'sec_a']]), _addedBatches: new Map([['b1', { partial: true }], ['b2', { partial: true }]]), _lastAddedScreenId: 'scr_b' };
    const first = rebase.replayState({ _addedBatches: new Map([['b1', { partial: true }]]), _lastAddedScreenId: 'scr_a' });
    wrap._unsavedOps = [
        { name: 'app_add_components', args: {}, minted: [], state: first },
        { name: 'app_add_components', args: {}, minted: [], state: rebase.replayState(wrap) },
    ];
    const seen = [];
    const out = await rebase.replayUnsavedOps(wrap.def, wrap, (_name, _args, scratch) => {
        seen.push([[...scratch._addedBatches.keys()], scratch._lastAddedScreenId]);
        scratch._addedBatches.set('replayed', {});
        return { ok: true };
    });
    assert.ok(!out.error);
    assert.deepEqual(seen, [[['b1'], 'scr_a'], [['b1', 'b2'], 'scr_b']]);
    assert.deepEqual([...first._addedBatches.keys(), ...wrap._addedBatches.keys()], ['b1', 'b1', 'b2'], 'the log and the draft keep their own copies');
});

test('replayUnsavedOps: nothing logged adopts the newer version; a call that fails stops with its reason; the draft is untouched', async () => {
    const newer = def([['scr_a', 'sec_a'], ['scr_p', 'sec_p']]);
    assert.deepEqual(await rebase.replayUnsavedOps(newer, { def: {} }, () => ({})), { def: newer, unchanged: true });

    const wrap = { def: def([['scr_a', 'sec_a']]), _unsavedOps: [{ name: 'app_remove_screen', args: { screenId: 'scr_gone' }, minted: [] }] };
    const draftBefore = wrap.def;
    const out = await rebase.replayUnsavedOps(newer, wrap, () => ({ error: 'Unknown screenId "scr_gone".' }));
    assert.deepEqual(out, { error: 'app_remove_screen could not be applied again: Unknown screenId "scr_gone".' });
    assert.equal(wrap.def, draftBefore);
});

test('replayUnsavedOps hands back the data side a replayed call saved again', async () => {
    const wrap = { def: def([['scr_a', 'sec_a']]), dataModel: { v: 1 }, dataModelVersion: 1, _unsavedOps: [{ name: 'app_set_roles', args: {}, minted: [] }] };
    const out = await rebase.replayUnsavedOps(def([['scr_a', 'sec_a']]), wrap, (_name, _args, scratch) => {
        scratch.dataModel = { v: 2 };
        scratch.dataModelVersion = 2;
        scratch.def = { ...scratch.def, roles: [{ id: 'admin', name: 'Admin' }] };
        return { ok: true };
    });
    assert.deepEqual(out.def.roles, [{ id: 'admin', name: 'Admin' }]);
    assert.deepEqual([wrap.dataModel, wrap.dataModelVersion], [{ v: 2 }, 2]);
});
