'use strict';

/**
 * The watch after a go-live (watch.mts) with its notice (watchNotice.mts): what counts as worse, that
 * a finding gives one notice and one mail naming only the app and the actions, the seam for further
 * signals, and when a watch ends green or superseded. The store is an in-memory stand-in; its SQL is
 * in stores/studioApp/goLiveWatch.pg.test.js.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/watch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { compareVersions, watchPass, startGoLiveWatch, watchIsGreen, actionsOfFindings } = require('./watch.mts');
const { sendWatchNotice } = require('./watchNotice.mts');

const stats = (actionId, runs, errors, p95Ms = 100, origin = 'click') => ({ actionId, origin, runs, errors, p95Ms });
const side = (o = {}) => ({ stats: o.stats || [], codes: o.codes || [], triggers: o.triggers || [], hours: o.hours ?? 24 });

test('a doubled error rate, a doubled p95 and a trigger that runs twice as often are worse', () => {
    const found = compareVersions({
        now: side({ stats: [stats('act_approve', 40, 8), stats('act_send', 30, 0, 900)], triggers: [{ triggerId: 'trg_new', runs: 60 }], hours: 12 }),
        before: side({ stats: [stats('act_approve', 40, 4), stats('act_send', 30, 0, 400)], triggers: [{ triggerId: 'trg_new', runs: 50 }], hours: 24 }),
        beforeCodes: [], minRuns: 20,
    });
    assert.deepEqual(found.map((f) => [f.code, f.actionId ?? f.triggerId]), [['error_rate', 'act_approve'], ['slower', 'act_send'], ['trigger_runs', 'trg_new']]);
});

test('under the minimum of runs only a new error code counts, from its first run', () => {
    const found = compareVersions({
        now: side({ stats: [stats('act_month_end', 1, 1)], codes: [{ actionId: 'act_month_end', origin: 'click', codes: ['step_failed'] }] }),
        before: side({ stats: [stats('act_month_end', 1, 0)] }),
        beforeCodes: [{ actionId: 'act_month_end', origin: 'click', codes: ['timeout'] }], minRuns: 20,
    });
    assert.deepEqual(found, [{ code: 'new_error_code', actionId: 'act_month_end', origin: 'click', codes: ['step_failed'] }]);
    // The same rise with too few runs on either side is no finding.
    assert.deepEqual(compareVersions({ now: side({ stats: [stats('a', 10, 5)] }), before: side({ stats: [stats('a', 10, 1)] }), beforeCodes: [], minRuns: 20 }), []);
    assert.equal(compareVersions({ now: side({ stats: [stats('a', 10, 5)] }), before: side({ stats: [stats('a', 10, 1)] }), beforeCodes: [], minRuns: 0 }).length, 1, '0: no minimum');
});

const T0 = Date.parse('2026-12-10T08:00:00.000Z');
const HOUR = 3_600_000;

/** One open watch of version 5 over version 4, an in-memory store, a clock and the sent notices and mails. */
function world(o = {}) {
    const w = {
        clock: T0 + 2 * HOUR, notices: [], mails: [], warnings: [],
        watch: {
            id: 'glw_1', appId: 'app_1', version: 5, previousVersion: 4, previousLiveAt: null, startedAt: new Date(T0).toISOString(),
            endsAt: new Date(T0 + 24 * HOUR).toISOString(), status: 'watching', findings: [], ownerId: 'owner', appName: 'Orders',
            organizationId: 'org_1', isPublished: true, liveVersion: 5, publishedDefinition: { actions: { act_approve: {} }, triggers: [] }, ...(o.watch || {}),
        },
        stats: o.stats || { 5: [stats('act_approve', 40, 8)], 4: [stats('act_approve', 40, 4)] },
        codes: o.codes || {},
    };
    const store = {
        openWatches: async (limit) => { w.passLimit = limit; return w.watch.status === 'watching' ? [w.watch] : []; },
        closeWatch: async (_id, status, findings = []) => { if (w.watch.status !== 'watching') return false; Object.assign(w.watch, { status, findings }); return true; },
        actionStats: async (_a, v) => w.stats[v] || [],
        errorCodes: async (_a, v) => w.codes[v] || [],
        triggerRuns: async () => [],
        startWatch: async (appId, live) => { w.started = { appId, ...live }; return { id: 'glw_2' }; },
        latestWatch: async () => w.watch,
    };
    const noticeDeps = {
        notify: async (n) => { w.notices.push(n); },
        getUser: async () => ({ email: 'owner@example.test' }),
        localeOf: async () => 'en',
        translate: async (_l, key) => key,
        sendMail: async (m) => { w.mails.push(m); },
        mailConfigured: async () => true,
        clientHost: () => 'https://studio.example.test',
        log: { warn: (m) => w.warnings.push(m) },
    };
    w.deps = {
        store: () => store, limits: () => ({ hours: 24, minRuns: 20 }), signals: o.signals || [],
        notify: (n) => sendWatchNotice(n, noticeDeps), now: () => w.clock, log: { warn: (m) => w.warnings.push(m) },
    };
    return w;
}

test('a doubled error rate gives one notice and one mail that name only the app and the action', async () => {
    const w = world({ codes: { 5: [{ actionId: 'act_approve', origin: 'click', codes: ['row_secret_value_xyz'] }], 4: [{ actionId: 'act_approve', origin: 'click', codes: ['row_secret_value_xyz'] }] } });
    assert.deepEqual(await watchPass(w.deps), { alerted: 1 });
    assert.deepEqual(await watchPass(w.deps), {}, 'the watch is closed: a second pass sends nothing');
    assert.equal(w.notices.length, 1);
    assert.equal(w.mails.length, 1);
    const [notice] = w.notices;
    assert.equal(notice.title, 'Orders: the new live version does worse');
    assert.match(notice.message, /act_approve/);
    assert.equal(notice.link, '/app/studio/apps/app_1');
    // No error code, no finding code: the app and the action are all the words name.
    const words = JSON.stringify([notice.title, notice.message, notice.words, w.mails[0].subject, w.mails[0].text, w.mails[0].html]);
    assert.doesNotMatch(words, /row_secret_value_xyz|error_rate/);
    assert.match(w.mails[0].text, /Orders.*act_approve/s);
    assert.equal(w.watch.status, 'alerted');
    assert.deepEqual(w.watch.findings.map((f) => f.code), ['error_rate']);
});

test('an action that runs once a month gives a notice for one new error code, under the minimum of runs', async () => {
    const w = world({
        stats: { 5: [stats('act_month_end', 1, 1)], 4: [stats('act_month_end', 1, 0)] },
        codes: { 5: [{ actionId: 'act_month_end', origin: 'click', codes: ['step_failed'] }], 4: [{ actionId: 'act_month_end', origin: 'click', codes: ['timeout'] }] },
    });
    w.deps.limits = () => ({ hours: 24, minRuns: 20, passLimit: 7 });
    assert.deepEqual(await watchPass(w.deps), { alerted: 1 });
    assert.equal(w.passLimit, 7, 'the pass takes STUDIO_APP_WATCH_PASS_LIMIT watches');
    assert.deepEqual(w.watch.findings.map((f) => [f.code, f.actionId]), [['new_error_code', 'act_month_end']]);
    assert.equal(w.notices.length, 1);
    assert.match(w.notices[0].message, /act_month_end/);
    assert.equal(w.mails.length, 1);
});

test('a doubled p95 duration of an action is reported', async () => {
    const w = world({ stats: { 5: [stats('act_approve', 30, 0, 2400)], 4: [stats('act_approve', 30, 0, 1000)] } });
    await watchPass(w.deps);
    assert.deepEqual(w.watch.findings.map((f) => [f.code, f.actionId]), [['slower', 'act_approve']]);
    assert.equal(w.notices.length, 1);
});

test('a further signal joins the findings; a failing one is logged and the rest goes on', async () => {
    const seen = [];
    const w = world({
        stats: { 5: [stats('act_approve', 40, 4)], 4: [stats('act_approve', 40, 4)] },
        signals: [
            { name: 'broken', read: async () => { throw new Error('not there'); } },
            { name: 'component_errors', read: async (ctx) => { seen.push(ctx); return [{ code: 'component_errors', actionId: 'act_approve', now: 3, before: 0 }]; } },
        ],
    });
    assert.deepEqual(await watchPass(w.deps), { alerted: 1 });
    assert.deepEqual(seen[0], { appId: 'app_1', version: 5, previousVersion: 4, since: new Date(T0).toISOString(), until: new Date(T0 + 2 * HOUR).toISOString() });
    assert.match(w.warnings.join('\n'), /signal broken failed/);
});

test('a window that ends without a finding closes green; a version no longer live closes superseded', async () => {
    const quiet = { 5: [stats('act_approve', 40, 4)], 4: [stats('act_approve', 40, 4)] };
    const w = world({ stats: quiet });
    assert.deepEqual(await watchPass(w.deps), { watching: 1 });
    w.clock = T0 + 25 * HOUR;
    assert.deepEqual(await watchPass(w.deps), { green: 1 });
    assert.equal(await watchIsGreen('app_1', 5, w.deps), true);
    assert.equal(await watchIsGreen('app_1', 4, w.deps), false);
    const gone = world({ stats: quiet, watch: { liveVersion: 6 } });
    assert.deepEqual(await watchPass(gone.deps), { superseded: 1 });
    assert.equal(gone.notices.length, 0);
});

test('a go-live with nothing to compare starts no watch', async () => {
    const w = world();
    assert.equal(await startGoLiveWatch('app_1', { version: 1, previousVersion: null, previousLiveAt: null }, w.deps), null);
    assert.equal(await startGoLiveWatch('app_1', { version: 4, previousVersion: 4, previousLiveAt: null }, w.deps), null);
    await startGoLiveWatch('app_1', { version: 5, previousVersion: 4, previousLiveAt: '2026-12-01T00:00:00.000Z' }, w.deps);
    assert.deepEqual(w.started, { appId: 'app_1', version: 5, previousVersion: 4, previousLiveAt: '2026-12-01T00:00:00.000Z', hours: 24 });
    const off = world();
    off.deps.limits = () => ({ hours: 0, minRuns: 20 });
    assert.equal(await startGoLiveWatch('app_1', { version: 5, previousVersion: 4, previousLiveAt: null }, off.deps), null, 'STUDIO_APP_WATCH_HOURS=0 watches nothing');
    assert.equal(off.started, undefined);
});

test('a trigger finding names the action the trigger runs', () => {
    const def = { triggers: [{ id: 'trg_nightly', kind: 'schedule', actionId: 'act_sync' }] };
    assert.deepEqual(actionsOfFindings([{ code: 'trigger_runs', triggerId: 'trg_nightly' }, { code: 'slower', actionId: 'act_send' }], def), ['act_sync', 'act_send']);
});
