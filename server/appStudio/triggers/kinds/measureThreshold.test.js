'use strict';

/**
 * The threshold trigger: one run per crossing, never the value in what the action is handed, the
 * switch gates it, a threshold on a schedule is armed like any trigger, and an owner who left or an
 * app that changed hands holds it back until the new owner publishes.
 *
 * Run: cd server && node --test appStudio/triggers/kinds/measureThreshold.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { evaluateThreshold, isCrossed, readThreshold } = require('./measureThreshold.mts');
const { canonTriggers, validateTriggers, triggerFingerprint } = require('../triggerSpec.mts');
const { triggerKind } = require('../triggerKinds.mts');
const { loadUnattendedContext } = require('../unattendedIdentity.mts');
const { fireTrigger } = require('../triggerFire.mts');

const TRIGGER = { id: 'limit', kind: 'measureThreshold', actionId: 'act_tell', measure: 'revenue', op: 'gt', value: 100, schedule: { everyMinutes: 60 } };
const ARM = { appId: 'app_1', triggerId: 'limit', config: triggerKind('measureThreshold').config(TRIGGER) };
const INPUT = { app: { id: 'app_1', userId: 'owner', organizationId: 'org_1' }, def: {}, model: {}, viewer: { id: 'owner' } };

/** The readings of a test, one per evaluation; `met` is what the last settled run remembered. */
function deps(readings, over = {}) {
    const state = { stored: over.met ? { measure: 'revenue', op: 'gt', value: 100, met: true } : null, audits: [], set: [], get met() { return this.stored?.met === true; } };
    let at = 0;
    return {
        state,
        switchOff: async () => over.off ?? null,
        read: async () => { if (over.readFails) throw new Error('boom'); return { value: readings[Math.min(at++, readings.length - 1)], name: 'Revenue' }; },
        readState: async () => state.stored,
        writeState: async (_a, _t, stored) => { state.stored = stored; state.set.push(stored.met); },
        audit: async (...a) => { state.audits.push(a); },
    };
}

/** One evaluation, and what the run's start tells it afterwards. */
async function tick(d, started = true) {
    const answer = await evaluateThreshold(ARM, INPUT, d);
    if (answer.fire) await answer.settle?.(started);
    return answer;
}

test('it fires once when the value crosses the limit, not while it stays beyond it, and again after it came back', async () => {
    const d = deps([50, 120, 130, 90, 140]);
    assert.equal((await tick(d)).fire, false, 'within the limit');
    const crossed = await tick(d);
    assert.equal(crossed.fire, true, 'the crossing fires');
    assert.equal((await tick(d)).fire, false, 'still beyond: one crossing, one run');
    assert.equal((await tick(d)).fire, false, 'back within');
    assert.equal((await tick(d)).fire, true, 'crossed again');
    assert.equal(d.state.audits.length, 2, 'each run is one audit line');
});

test('a new limit, operator or measure starts again from within the limit: beyond the new one it fires', async () => {
    const d = deps([120, 250, 250]);
    assert.equal((await tick(d)).fire, true, 'crossed 100');
    const raised = { ...ARM, config: { ...ARM.config, value: 200 } };
    const first = await evaluateThreshold(raised, INPUT, d);
    assert.equal(first.fire, true, 'beyond the new limit of 200 is a crossing of its own');
    await first.settle?.(true);
    assert.equal((await evaluateThreshold(raised, INPUT, d)).fire, false, 'and once only');
    assert.deepEqual(d.state.stored, { measure: 'revenue', op: 'gt', value: 200, met: true });
});

test('the action is handed the measure and the limit, never the value', async () => {
    const answer = await tick(deps([500]));
    assert.deepEqual(answer.scope, { trigger: { kind: 'measureThreshold', measureThreshold: { measure: 'revenue', name: 'Revenue', op: 'gt', limit: 100 } } });
    assert.ok(!JSON.stringify(answer).includes('500'), 'the owner\'s reading is not in what the action reads');
});

test('a fire that did not start a run is tried again at the next time: the crossing is not lost', async () => {
    const d = deps([500, 500]);
    assert.equal((await tick(d, false)).fire, true);
    assert.equal(d.state.met, false, 'the reading is remembered only when the run started');
    assert.equal((await tick(d, true)).fire, true);
    assert.equal(d.state.met, true);
});

test('with the switch off nothing is read and nothing fires; a measure that cannot be read skips the time', async () => {
    const off = await tick(deps([500], { off: 'Report delivery is turned off.' }));
    assert.deepEqual([off.fire, off.status], [false, 'refused']);
    const failed = await tick(deps([500], { readFails: true }));
    assert.deepEqual([failed.fire, failed.status], [false, 'skipped']);
});

test('the comparison: each operator, a measure without a value is never beyond the limit', () => {
    assert.deepEqual([isCrossed(101, 'gt', 100), isCrossed(100, 'gt', 100), isCrossed(100, 'gte', 100), isCrossed(99, 'lt', 100), isCrossed(100, 'lte', 100)], [true, false, true, true, true]);
    for (const v of [null, undefined, '', 'many', NaN]) assert.equal(isCrossed(v, 'lt', 100), false, String(v));
    assert.equal(readThreshold({ measure: 'x', op: 'between', value: 1 }).ok, false);
    assert.equal(readThreshold({ measure: 'x', op: 'gt', value: '1' }).ok, false);
});

test('the kind answers the test form with capture, and a threshold is canonical and validated like a trigger', () => {
    assert.equal(triggerKind('measureThreshold').test, 'capture');
    const repairs = [];
    const [kept] = canonTriggers([{ ...TRIGGER, extra: 1 }], (code) => repairs.push(code), { renameMap: new Map() });
    assert.deepEqual(Object.keys(kept).sort(), ['actionId', 'id', 'kind', 'measure', 'op', 'schedule', 'value']);
    assert.deepEqual(canonTriggers([{ ...TRIGGER, op: 'near' }], (c) => repairs.push(c), { renameMap: new Map() }), undefined);
    assert.ok(repairs.includes('triggers.threshold_invalid'));
    const findings = [];
    validateTriggers([{ ...TRIGGER, measure: 'ghost' }], { def: { actions: { act_tell: { kind: 'sequence', steps: [] } } }, pushE: (f) => findings.push(f), pushW: () => {}, dataModel: { measures: [{ key: 'revenue' }] } });
    assert.match(findings.map((f) => f.message).join('|'), /no measure "ghost"/);
});

test('each finding of a threshold carries the sentence a person reads, as a key without the action id or a field name', () => {
    const said = (trigger) => {
        const findings = [];
        validateTriggers([trigger], { def: { actions: { act_tell: { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'c', recipients: ['owner@example.com'], content: 'threshold' }] } } }, pushE: (f) => findings.push(f), pushW: () => {}, dataModel: { measures: [{ key: 'revenue' }] } });
        return findings.map((f) => f.msg?.key);
    };
    assert.deepEqual(said({ ...TRIGGER, value: undefined }), ['studio_apps_schedule.finding.threshold_value']);
    assert.deepEqual(said({ ...TRIGGER, measure: 'ghost' }), ['studio_apps_schedule.finding.threshold_measure_gone']);
    assert.deepEqual(said({ ...TRIGGER, op: 'near' }), ['studio_apps_schedule.finding.threshold_op']);
    assert.deepEqual(said({ ...TRIGGER, schedule: undefined }), ['studio_apps_schedule.finding.threshold_schedule']);
    const empty = [];
    validateTriggers([TRIGGER], { def: { actions: { act_tell: { kind: 'sequence', steps: [] } } }, pushE: (f) => empty.push(f), pushW: () => {} });
    assert.deepEqual(empty.map((f) => f.msg), [{ key: 'studio_apps_schedule.finding.action_empty' }]);
});

test('an owner who left, or an app that changed hands, holds the threshold back; the new owner publishes to arm it again', async () => {
    const def = { schemaVersion: 5, actions: { act_tell: { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_1', content: 'threshold', recipients: ['a@org.test'] }] } }, triggers: [TRIGGER] };
    const app = { id: 'app_1', userId: 'owner', organizationId: 'org_1', isPublished: true, publishedDefinition: def, publishedVersion: 3 };
    const owner = { id: 'owner', status: 'active', organizationId: 'org_1' };
    const armed = { appId: 'app_1', triggerId: 'limit', ownerUserId: 'owner', fingerprint: triggerFingerprint(def, TRIGGER) };
    const read = (over = {}) => ({
        getApp: async () => ('app' in over ? over.app : app), getUser: async () => ('owner' in over ? over.owner : owner),
        isActiveAccount: (u) => !!u && (!u.status || u.status === 'active'), hasAppStudio: async () => true, getModel: async () => ({}),
        resolveRole: async (a, id) => (a.userId === id ? 'owner' : null), resumeScope: async () => null,
    });
    const happy = await loadUnattendedContext(armed, read());
    assert.equal(happy.ok, true, JSON.stringify(happy));
    const left = await loadUnattendedContext(armed, read({ owner: { ...owner, status: 'deactivated' } }));
    assert.deepEqual([left.ok, left.code, left.stale], [false, 'owner_inactive', false], 'held back for now: it stays armed and fires again when the account is active');
    const handedOver = await loadUnattendedContext(armed, read({ app: { ...app, userId: 'new_owner' } }));
    assert.deepEqual([handedOver.ok, handedOver.code, handedOver.stale], [false, 'owner_changed', true], 'disarmed: the new owner has to publish');
});

test('a fire runs the gate after the identity and the limits, and starts the run with what the gate hands over', async () => {
    const started = [];
    const skips = [];
    const row = { appId: 'app_1', triggerId: 'limit', ownerUserId: 'owner', kind: 'measureThreshold', actionId: 'act_tell', config: ARM.config, fingerprint: 'f', consecutiveFailures: 0, fireSeq: 0 };
    const kind = triggerKind('measureThreshold');
    const real = kind.gate;
    let answer = { fire: false, status: 'unchanged', note: 'The value is within the limit.' };
    kind.gate = async () => answer;
    try {
        const fireDeps = {
            store: () => ({ claimFire: async (r) => r, recordSkip: async (_r, status, note) => { skips.push([status, note]); }, recordStart: async () => {}, countRunningRuns: async () => 0, countRunsInWindow: async () => 0, remove: async () => {} }),
            context: async () => ({ ok: true, input: { app: INPUT.app, def: {}, model: {}, viewer: { id: 'owner' }, scope: {} }, trigger: TRIGGER }),
            start: async (input) => { started.push(input.scope); return { ok: true, jobId: 'job' }; },
            now: () => 0, limits: () => ({ runsPerApp: 0, firesPerHour: 0, minIntervalSeconds: 0 }), staleMs: () => 1, log: { info() {}, warn() {} },
        };
        assert.equal(await fireTrigger(row, fireDeps), 'skipped');
        assert.deepEqual(skips, [['unchanged', 'The value is within the limit.']], 'a gate that says no starts nothing and says why');
        assert.equal(started.length, 0);
        answer = { fire: true, scope: { trigger: { kind: 'measureThreshold' } } };
        assert.equal(await fireTrigger(row, fireDeps), 'fired');
        assert.deepEqual(started, [{ trigger: { kind: 'measureThreshold' } }]);
    } finally { kind.gate = real; }
});

test('arming forgets the state of a threshold trigger the published app no longer arms, and keeps the others', async () => {
    const { syncAppTriggers } = require('../triggerSync.mts');
    const { triggerLimits } = require('../triggerLimits.mts');
    const forgotten = [];
    const other = { ...TRIGGER, id: 'other' };
    const app = (triggers, isPublished = true) => ({ id: 'app_1', userId: 'owner', isPublished, publishedDefinition: { schemaVersion: 5, actions: { act_tell: { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_1', content: 'threshold', recipients: ['a@org.test'] }] } }, triggers } });
    const run = (row) => syncAppTriggers('app_1', {
        getApp: async () => row,
        store: () => ({ syncApp: async () => ({ armed: 0, updated: 0, kept: 0, removed: 0 }), disarmApp: async () => 0 }),
        now: () => 0, limits: () => triggerLimits({}), log: { info() {}, warn() {} },
        forgetThresholds: async (appId, keep) => { forgotten.push([appId, [...keep]]); },
    });
    await run(app([TRIGGER, other]));
    await run(app([TRIGGER]));
    await run(app([TRIGGER], false));
    assert.deepEqual(forgotten, [['app_1', ['limit', 'other']], ['app_1', ['limit']], ['app_1', []]]);

    const { forgetThresholdsExcept, thresholdKey } = require('../../../stores/studioReportState.mts');
    const kept = new Map([[thresholdKey('app_1', 'limit'), { met: true }], [thresholdKey('app_1', 'gone'), { met: true }], [thresholdKey('app_2', 'gone'), { met: true }]]);
    const store = { listKeysWithPrefix: async (p) => [...kept.keys()].filter((k) => k.startsWith(p)), deleteConfig: async (k) => kept.delete(k) };
    assert.equal(await forgetThresholdsExcept('app_1', ['limit'], store), 1);
    assert.deepEqual([...kept.keys()], [thresholdKey('app_1', 'limit'), thresholdKey('app_2', 'gone')]);
});

test('a threshold saved next to a schedule stays in the definition: canonicalize keeps both and validation passes', () => {
    const { canonicalizeAppDefinition } = require('../../canonicalize');
    const { validateAppDefinition } = require('../../validate');
    const { emptyDefinition } = require('../../componentSpecs');
    const def = emptyDefinition('Sales');
    def.actions = {
        act_daily: { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_mail', screenId: def.screens[0].id, recipients: ['owner@example.org'] }] },
        act_warn: { kind: 'sequence', steps: [{ kind: 'send_view', connectorId: 'conn_mail', content: 'threshold', recipients: ['owner@example.org'] }] },
    };
    def.triggers = [
        { id: 'trigger1', kind: 'schedule', actionId: 'act_daily', schedule: { cron: '0 8 * * 1', tz: 'Europe/Amsterdam' } },
        { id: 'trigger2', kind: 'measureThreshold', actionId: 'act_warn', measure: 'revenue', op: 'lt', value: 20000, schedule: { everyMinutes: 60 } },
    ];
    const { def: canonical } = canonicalizeAppDefinition(def);
    assert.deepEqual(canonical.triggers.map((t) => t.kind), ['schedule', 'measureThreshold']);
    const { errors } = validateAppDefinition(canonical, { dataModel: { measures: [{ key: 'revenue', table: 'orders' }] } });
    assert.deepEqual(errors.filter((e) => String(e.code).startsWith('triggers.')), []);
});
