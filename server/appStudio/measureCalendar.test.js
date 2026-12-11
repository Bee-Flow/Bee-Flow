'use strict';

/**
 * The app's calendar on save and in its data job: a change of `calendar.timeZone` asks for a
 * confirmation (from a person in the editor, or held for the user by the builder), and once
 * confirmed the save queues the rebuild of `_bf_calendar`; the job builds the table on Postgres
 * (PGlite) in one transaction, again after a change, and drops it with the calendar.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { pgEngine } = require('../testUtils/appEngines');

/** @type {any} */ let audit;
/** @type {any} */ let job;
/** @type {any} */ let scope;
/** @type {any} */ let calendarSave;
test.before(async () => {
    audit = await import('../stores/studioAppMeasureAudit.mts');
    job = await import('./measureCalendar.mts');
    scope = await import('./goLive/saveScope.mts');
    calendarSave = await import('./dataModel/measureCalendarSave.mts');
});

const AMS = { tables: [], calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4, firstYear: 2025, lastYear: 2026 } };
const LONDON = { ...AMS, calendar: { ...AMS.calendar, timeZone: 'Europe/London' } };

/** A wrapped save over `before` (or what `modelOf` reads), recording the saves and the queued builds. */
function saver(before, modelOf = async () => before) {
    const saved = [];
    const queued = [];
    const save = audit.withMeasureAudit(async (appId, ownerId, model) => { saved.push(model); return { ok: true }; }, {
        modelOf, orgOf: async () => 'o1', log: async () => {},
        calendar: {
            check: calendarSave.checkZoneChange,
            after: (input) => calendarSave.afterCalendarSave(input, async (q) => { queued.push(q); }),
        },
    });
    return { save, saved, queued };
}

const refusalOf = async (fn) => { try { await fn(); } catch (err) { return err; } return assert.fail('the save went through'); };

test('a change of the calendar\'s zone asks for a confirmation, then saves and rebuilds the calendar', async () => {
    const s = saver(AMS);
    const err = await refusalOf(() => s.save('app1', 'u1', LONDON, {}));
    assert.equal(err.status, 409);
    assert.equal(err.code, 'golive.needs_ack');
    assert.deepEqual(err.details.missingAcks, ['calendar.timeZone']);
    assert.equal(err.details.lines[0].need, 'ack');
    assert.match(err.message, /from Europe\/Amsterdam to Europe\/London/);
    assert.match(err.message, /in the app editor/);
    assert.equal(s.saved.length, 0);

    await s.save('app1', 'u1', LONDON, { goLive: { acks: ['calendar.timeZone'] } });
    assert.equal(s.saved.length, 1);
    assert.deepEqual(s.queued, [{ appId: 'app1', orgId: 'o1', trigger: 'calendar_zone' }]);
});

test('the builder holds a change of zone for the user, and the confirmed call saves it', async () => {
    const s = saver(AMS);
    const held = await scope.inBuilderCall(() => s.save('app1', 'u1', LONDON, {}).catch((e) => e));
    assert.equal(held.refusal.code, 'golive.needs_ack');
    assert.deepEqual(held.refusal.missingAcks, ['calendar.timeZone']);
    assert.match(held.value.message, /Confirm the change/);
    await scope.asConfirmed('u1', ['calendar.timeZone'], () => s.save('app1', 'u1', LONDON, {}));
    assert.equal(s.saved.length, 1);
});

test('a new or changed calendar queues its build; an unchanged one does not', async () => {
    const fresh = saver({ tables: [] });
    await fresh.save('app1', 'u1', AMS, {});
    assert.deepEqual(fresh.queued.map((q) => q.trigger), ['calendar_saved']);
    const same = saver(AMS);
    await same.save('app1', 'u1', JSON.parse(JSON.stringify(AMS)), {});
    assert.deepEqual(same.queued, []);
    const fiscal = saver(AMS);
    await fiscal.save('app1', 'u1', { ...AMS, calendar: { ...AMS.calendar, fiscalYearStartMonth: 7 } }, {});
    assert.deepEqual(fiscal.queued.map((q) => q.trigger), ['calendar_saved']);
});

test('the calendar job builds _bf_calendar in one transaction, again after a change, and drops it without a calendar', async () => {
    const engine = pgEngine();
    try {
        let model = AMS;
        let transactions = 0;
        const deps = {
            appOf: async (id) => ({ id, userId: 'u1' }),
            modelOf: async () => model,
            transaction: async (app, fn) => {
                transactions += 1;
                await engine.exec('BEGIN');
                try { const out = await fn((sql, params = []) => engine.query(sql, params)); await engine.exec('COMMIT'); return out; } catch (e) { await engine.exec('ROLLBACK'); throw e; }
            },
        };
        const claimed = { jobId: 'j1', appId: 'app1', kind: 'calendar', tableId: '_bf_calendar' };
        assert.deepEqual(await job.runCalendarJob(claimed, deps), { status: 'done', rowsIn: 730, inserted: 730 });
        const day = async (d) => (await engine.query('SELECT fiscal_year_key, fiscal_period_key FROM "_bf_calendar" WHERE "date" = ?', [d])).rows[0];
        const { CALENDAR_STAMP_SQL, calendarStamp } = await import('../core/dataEngine/measures/calendarTable.mts');
        const stamp = async () => (await engine.query(CALENDAR_STAMP_SQL, [])).rows[0]?.stamp;
        assert.deepEqual(await day('2026-03-31'), { fiscal_year_key: 'FY2025', fiscal_period_key: 'FY2025-P12' });
        assert.equal(await stamp(), 'calendar:v1;fy=4;week=1;years=2025-2026', 'the table carries the settings it was built from');
        model = { ...AMS, calendar: { ...AMS.calendar, fiscalYearStartMonth: 1 } };
        await job.runCalendarJob(claimed, deps);
        assert.deepEqual(await day('2026-03-31'), { fiscal_year_key: 'FY2026', fiscal_period_key: 'FY2026-P03' });
        assert.equal(await stamp(), calendarStamp(model));
        assert.equal(calendarStamp(LONDON), calendarStamp(AMS), 'the zone is not in the stamp: the table holds dates');
        assert.equal(transactions, 2);
        model = { tables: [] };
        assert.deepEqual(await job.runCalendarJob(claimed, deps), { status: 'done' });
        const left = await engine.query("SELECT to_regclass('_bf_calendar') AS t", []);
        assert.equal(left.rows[0].t, null);
    } finally { await engine.close(); }
});

test('the calendar table is a registered copy without personal data, and its job a registered kind', async () => {
    const erase = await import('./warehouse/erase.mts');
    const kinds = await import('./warehouse/jobKinds.mts');
    assert.equal(erase.copyOfTable('_bf_calendar', null)?.name, 'calendar');
    assert.equal(erase.copyOfTable('_bf_calendar', null)?.personal, false);
    assert.equal(kinds.jobKind('calendar')?.lane, 'write');
    assert.equal(kinds.jobKind('calendar')?.needsWarehouse, false);
});

test('the worker\'s pass alone registers the calendar kind: after a boot a queued build is claimed before any measure read', () => {
    const { execFileSync } = require('node:child_process');
    const path = require('node:path');
    // A process of its own: this file already loaded measureCalendar.mts, which registers the kind.
    const { pathToFileURL } = require('node:url');
    const url = (file) => JSON.stringify(pathToFileURL(path.join(__dirname, 'warehouse', file)).href);
    const script = `import(${url('dataJobs.mts')}).then(() => import(${url('jobKinds.mts')}))`
        + ".then((k) => { process.stdout.write(String(k.jobKind('calendar')?.lane)); process.exit(0); })";
    const out = execFileSync(process.execPath, ['--require', './testUtils/registerFeatures.js', '-e', script], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
    assert.equal(out.trim(), 'write');
});

test('a save whose model before cannot be read still builds the calendar it saves', async () => {
    const s = saver(undefined, async () => { throw new Error('no read'); });
    await s.save('app1', 'u1', AMS, {});
    assert.deepEqual(s.queued, [{ appId: 'app1', orgId: 'o1', trigger: 'calendar_saved' }]);
});
