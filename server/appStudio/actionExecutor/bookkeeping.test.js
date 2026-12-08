/**
 * The bookkeeping after a committed record write (bookkeeping.mts): a data-version bump also
 * tells the AI table lookup's profile that the table changed (appStudio/tableProfiles.mts), even
 * when the bump itself fails, and a failure there never reaches the write.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/actionExecutor/bookkeeping.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert');

const B = require('./bookkeeping.mts');
const P = require('../tableProfiles.mts');

afterEach(() => P._resetSchedule());

const store = (fail = false) => {
    const bumps = [];
    return { bumps, bumpDataVersion: async (appId, key) => { if (fail) throw new Error('down'); bumps.push(`${appId}/${key}`); } };
};

test('a data-version bump notes the table for a profile after writes', async () => {
    const s = store();
    await B.bumpVersion({ id: 'app-1', userId: 'owner' }, 'bikes', { store: s });
    assert.deepStrictEqual(s.bumps, ['app-1/bikes']);
    assert.deepStrictEqual(P._pendingKeys(), ['app-1/bikes'], 'the real profile module was told');
});

test('a failed bump still notes the table: the write itself is committed', async () => {
    await B.bumpVersion({ id: 'app-2', userId: 'owner' }, 'bikes', { store: store(true) });
    assert.deepStrictEqual(P._pendingKeys(), ['app-2/bikes']);
});

test('a profile module that throws never reaches the write', async () => {
    const s = store();
    await B.bumpVersion({ id: 'app-3', userId: 'owner' }, 'bikes', { store: s, profiles: { noteTableChanged: () => { throw new Error('boom'); } } });
    assert.deepStrictEqual(s.bumps, ['app-3/bikes']);
});
