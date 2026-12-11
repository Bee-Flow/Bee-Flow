'use strict';

/**
 * app_set_calendar: a new calendar starts in the zone of the app's format, the answer names a few
 * days by the fiscal year the builder set, a calendar that does not fit is refused before any
 * save, the rebase applies the same change over the server's model, and a change of zone is
 * reported. The confirmation a change of zone needs is in appStudio/measureCalendar.test.js.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureModel } = require('../../testUtils/measureWorld.testkit');
const { applySetCalendar } = require('./measureCalendarTool.mts');

const NOW = new Date('2026-12-10T12:00:00Z');

function harness(model = measureModel(), def = { format: { timeZone: 'Europe/Amsterdam' } }) {
    const draft = { appId: 'app-1', userId: 'u1', def, dataModel: model, dataModelVersion: 3 };
    const calls = { saved: [], rebase: null };
    const deps = {
        persist: async (d, next, rebase) => { calls.saved.push(next); calls.rebase = rebase; d.dataModel = next; d.dataModelVersion = 4; return { ok: true }; },
        now: () => NOW,
    };
    return { draft, calls, deps };
}

test('a new calendar takes the zone of the format and names days by the fiscal year it sets', async () => {
    const { draft, calls, deps } = harness();
    const out = await applySetCalendar(draft, { fiscalYearStartMonth: 4 }, deps);
    assert.deepEqual(out.calendar, { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4 });
    assert.equal(calls.saved[0].calendar.timeZone, 'Europe/Amsterdam');
    assert.deepEqual(out.sampleDays.map((d) => [d.date, d.fiscalYear, d.fiscalPeriod]), [
        ['2026-12-10', 'FY2026', 'FY2026-P09'],
        ['2026-04-01', 'FY2026', 'FY2026-P01'],
        ['2026-03-31', 'FY2025', 'FY2025-P12'],
    ]);
    assert.ok(out.hierarchies, 'the date hierarchies come back');
    assert.equal(out.modelVersion, 4);
    const rebased = calls.rebase({ tables: measureModel().tables, measures: [], calendar: { timeZone: 'UTC' } });
    assert.deepEqual(rebased.calendar, { timeZone: 'UTC', fiscalYearStartMonth: 4 }, 'the rebase merges over the server calendar');
});

test('a calendar that does not fit is refused before any save; the same calendar again saves nothing', async () => {
    const { draft, calls, deps } = harness({ ...measureModel(), calendar: { timeZone: 'UTC' } });
    const bad = await applySetCalendar(draft, { fiscalYearStartMonth: 13, timeZone: 'Mars/Base' }, deps);
    assert.match(bad.error, /cannot be saved/);
    assert.ok(bad.errors.length >= 2, bad.errors.join('\n'));
    const same = await applySetCalendar(draft, { timeZone: 'UTC' }, deps);
    assert.equal(same.unchanged, true);
    assert.equal(calls.saved.length, 0);
    assert.match((await applySetCalendar(draft, 'yes', deps)).error, /remove: true/);
});

test('a change of zone is reported, and remove takes the calendar away', async () => {
    const { draft, calls, deps } = harness({ ...measureModel(), calendar: { timeZone: 'UTC' } });
    const moved = await applySetCalendar(draft, { timeZone: 'Europe/Amsterdam' }, deps);
    assert.deepEqual(moved.zoneChanged, { from: 'UTC', to: 'Europe/Amsterdam' });
    const gone = await applySetCalendar(draft, { remove: true }, deps);
    assert.equal(gone.calendar, null);
    assert.equal(calls.saved[1].calendar, undefined);
    assert.match(gone.note, /no calendar/);
});

test('without a format zone a new calendar starts in the default zone', async () => {
    const { draft, deps } = harness(measureModel(), { screens: [] });
    const out = await applySetCalendar(draft, { weekStart: 'sunday' }, deps);
    assert.equal(typeof out.calendar.timeZone, 'string');
    assert.equal(out.calendar.weekStart, 'sunday');
});
