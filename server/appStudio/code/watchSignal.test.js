'use strict';
/**
 * The errors of code components in the watch after going live (watchSignal.mts): errors of the live
 * build since the go-live, of a component the live definition declares, against the span before it
 * (the replaced version's build and the live build itself); at least the minimum; skipped when the
 * code did not change or the counter has no baseline. A pass with the signal alerts the owner with
 * a notice that names the component by its label and points to its code.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/watchSignal.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { makeCodeErrorCounter } = require('./errorCounter.mts');
const { codeErrorSignal, codeErrorFindings, defaultCodeSignalDeps, withCodeErrors, CODE_ERRORS_FINDING } = require('./watchSignal.mts');
const { pgliteCodeStore } = require('./code.testkit.mts');
const { _setCodeStore } = require('../../stores/studioAppCode/index.mts');
const { watchPass, defaultWatchDeps } = require('../goLive/watch.mts');
const { noticeWords, sendWatchNotice } = require('../goLive/watchNotice.mts');

const LIVE = `sha256:${'1'.repeat(64)}`;
const OLD = `sha256:${'0'.repeat(64)}`;
const DRAFT = `sha256:${'d'.repeat(64)}`;
const MIN = 60_000;
const GO_LIVE = Date.parse('2026-12-10T08:00:00.000Z');
const ctx = { appId: 'app_c', version: 3, previousVersion: 2, since: new Date(GO_LIVE).toISOString(), until: new Date(GO_LIVE + 30 * MIN).toISOString() };
const LIVE_CODE = { build: LIVE, components: { OrderTimeline: 'Order timeline' }, previousBuild: OLD };

/** `n` errors of one class: [build, component, kind, minutes after the go-live] each. */
const times = (n, build, component, kind, min) => Array.from({ length: n }, () => [build, component, kind, min]);

/**
 * A counter with `events` and the signal over it, 30 minutes after the go-live. `opts`: the live
 * code (LIVE_CODE), the minimum (1), when the counter started (a day before).
 */
function signalOver(events, opts = {}) {
    const counter = makeCodeErrorCounter({ windowMs: 48 * 60 * MIN, startedAt: opts.startedAt ?? GO_LIVE - 24 * 60 * MIN });
    for (const [buildId, component, kind, min] of events) counter.record({ appId: 'app_c', buildId, component, kind }, GO_LIVE + min * MIN);
    const reads = [];
    const signal = codeErrorSignal({
        counter: () => counter, now: () => GO_LIVE + 30 * MIN, minErrors: () => opts.minErrors ?? 1,
        liveCode: async (appId, previous) => { reads.push([appId, previous]); return opts.live === undefined ? LIVE_CODE : opts.live; },
    });
    return { signal, reads, read: () => signal.read(ctx) };
}

test('a class of error the live build has since the go-live, and the code before never had, is a finding per component', async () => {
    const found = await signalOver([...times(2, LIVE, 'OrderTimeline', 'render', 1), [LIVE, 'OrderTimeline', 'call', 3], [OLD, 'OrderTimeline', 'timeout', -1]]).read();
    assert.deepEqual(found, [{ code: CODE_ERRORS_FINDING, component: 'OrderTimeline', codes: ['OrderTimeline.call', 'OrderTimeline.render'], now: 3, before: 0 }]);
});

test('unchanged code is no finding: the same build as the replaced version, or its own errors before the go-live as baseline', async () => {
    const events = [...times(5, LIVE, 'OrderTimeline', 'timeout', -10), [LIVE, 'OrderTimeline', 'timeout', 5]];
    assert.deepEqual(await signalOver(events, { live: { ...LIVE_CODE, previousBuild: LIVE } }).read(), [], 'the replaced version pinned this build');
    assert.deepEqual(await signalOver(events, { live: { ...LIVE_CODE, previousBuild: undefined } }).read(), [], 'the replaced version is not kept: the live build before the go-live is the baseline');
});

test('the baseline stays for the whole watch: errors of the old build long before still count', async () => {
    const found = await signalOver([...times(10, OLD, 'OrderTimeline', 'render', -25), [LIVE, 'OrderTimeline', 'render', 20]]).read();
    assert.deepEqual(found, [], 'one error now against ten in the same span before');
    assert.equal(codeErrorFindings({ now: [{ component: 'A', buildId: LIVE, kind: 'render', count: 4 }], before: [{ component: 'A', buildId: OLD, kind: 'render', count: 2 }], nowMs: 1, beforeMs: 1, minErrors: 1 }).length, 1, 'twice as often is worse');
    assert.equal(codeErrorFindings({ now: [{ component: 'A', buildId: LIVE, kind: 'render', count: 4 }], before: [{ component: 'A', buildId: OLD, kind: 'render', count: 2 }], nowMs: 1, beforeMs: 4, minErrors: 1 }).length, 1, 'per hour: a longer span before is a lower rate');
});

test('one report is no alarm: the minimum, a component the live app does not declare, another build', async () => {
    assert.deepEqual(await signalOver([[LIVE, 'OrderTimeline', 'load', 1]], { minErrors: 20 }).read(), [], 'below STUDIO_APP_WATCH_MIN_RUNS');
    assert.equal((await signalOver(times(20, LIVE, 'OrderTimeline', 'load', 1), { minErrors: 20 }).read()).length, 1, 'at the minimum');
    assert.deepEqual(await signalOver(times(20, LIVE, 'MadeUpName', 'load', 1), { minErrors: 20 }).read(), [], 'not declared by the live definition');
    assert.deepEqual(await signalOver([[OLD, 'OrderTimeline', 'render', 1]]).read(), [], 'a page still on the old build');
    assert.deepEqual(await signalOver([[LIVE, 'OrderTimeline', 'render', -2]]).read(), [], 'before the go-live');
    assert.deepEqual(await signalOver([[LIVE, 'OrderTimeline', 'render', 1]], { live: null }).read(), [], 'not published');
});

test('the owner\'s draft build is no baseline, and a counter that started after the go-live has none', async () => {
    const found = await signalOver([...times(9, DRAFT, 'OrderTimeline', 'render', -5), [LIVE, 'OrderTimeline', 'render', 1]]).read();
    assert.equal(found.length, 1, 'errors of a draft preview do not hide one of the live build');
    assert.deepEqual(await signalOver([[LIVE, 'OrderTimeline', 'render', 5]], { startedAt: GO_LIVE + 2 * MIN }).read(), []);
});

test('the counter is asked first: an app without errors reads nothing from the store', async () => {
    const quiet = signalOver([[LIVE, 'OrderTimeline', 'render', -3]]);
    assert.deepEqual(await quiet.read(), []);
    assert.deepEqual(quiet.reads, []);
    const loud = signalOver([[LIVE, 'OrderTimeline', 'render', 3]]);
    await loud.read();
    assert.deepEqual(loud.reads, [['app_c', 2]], 'the replaced version is asked for its build');
});

test('a pass with the signal alerts the owner with the component by its label, pointing to the code, not the runs', async () => {
    const watch = {
        id: 'glw_c', appId: 'app_c', version: 3, previousVersion: 2, previousLiveAt: null, startedAt: ctx.since, endsAt: new Date(GO_LIVE + 86_400_000).toISOString(),
        status: 'watching', findings: [], ownerId: 'owner', appName: 'Orders', organizationId: null, isPublished: true, liveVersion: 3,
        publishedDefinition: { actions: {}, codeComponents: { OrderTimeline: { label: 'Order timeline' } } },
    };
    const notices = [];
    const none = async () => [];
    const deps = withCodeErrors({
        store: () => ({ openWatches: async () => (watch.status === 'watching' ? [watch] : []), closeWatch: async (id, status) => { watch.status = status; return true; }, actionStats: none, errorCodes: none, triggerRuns: none }),
        limits: () => ({ hours: 24, minRuns: 20 }), signals: [], notify: async (n) => { notices.push(n); }, now: () => GO_LIVE + 600_000, log: { warn: () => {} },
    }, signalOver([[LIVE, 'OrderTimeline', 'render', 1]]).signal);
    assert.deepEqual(await watchPass(deps), { alerted: 1 });
    assert.deepEqual(notices[0].components, ['Order timeline']);
    assert.equal(noticeWords(notices[0]).message, 'Since version 3 of Orders went live, these code components fail more often than before: Order timeline. Open the app in the Studio to look at their code, or make the previous version live again in the version history.');
    assert.match(noticeWords({ ...notices[0], actions: ['Approve'] }).message, /these actions do worse than before: Approve, and these code components fail more often: Order timeline\./);
    const sent = [];
    const nl = { 'studio_code.watch_message_components': 'Sinds versie {version} van {app} live ging, gaan deze codecomponenten vaker mis dan eerst: {components}.' };
    await sendWatchNotice(notices[0], {
        notify: async (n) => { sent.push(n.words.message); }, getUser: async () => ({ email: 'owner@example.test' }), localeOf: async () => 'nl', mailConfigured: async () => true,
        translate: async (locale, key, vars) => (nl[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k])), sendMail: async (m) => { sent.push(m.text); }, clientHost: () => 'https://bee.example.test', log: { warn: () => {} },
    });
    assert.equal(sent[0].id, 'studio_code.watch_message_components');
    assert.equal(sent[0].vars.components, 'Order timeline');
    assert.match(sent[1], /^Sinds versie 3 van Orders live ging, gaan deze codecomponenten vaker mis dan eerst: Order timeline\./);
});

test('the store answers the live build, the labels and the build the replaced publication pinned', async () => {
    const kit = await pgliteCodeStore();
    _setCodeStore(kit.store);
    try {
        const def = (build) => JSON.stringify({ code: { build }, codeComponents: { OrderTimeline: { label: 'Order timeline' }, Plain: {} } });
        await kit.query('UPDATE studio_apps SET is_published = true, published_definition = $1::jsonb WHERE id = $2', [def(LIVE), 'app_a']);
        await kit.query("INSERT INTO studio_app_versions (id, app_id, definition, lane, published_version) VALUES ('v2', 'app_a', $1::jsonb, 'published', 2)", [def(OLD)]);
        const { liveCode } = defaultCodeSignalDeps();
        assert.deepEqual(await liveCode('app_a', 2), { build: LIVE, components: { OrderTimeline: 'Order timeline', Plain: 'Plain' }, previousBuild: OLD });
        assert.equal((await liveCode('app_a', 1)).previousBuild, undefined, 'a publication that is not kept');
        assert.equal(await liveCode('app_b', 2), null, 'not published');
    } finally {
        _setCodeStore(null);
        await kit.close();
    }
});

test('the watch boot starts carries the signal after its own ones', () => {
    assert.deepEqual(withCodeErrors(defaultWatchDeps()).signals.map((s) => s.name).slice(-1), [CODE_ERRORS_FINDING]);
});
