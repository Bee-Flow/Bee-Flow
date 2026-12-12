'use strict';

// The change route with its ports faked: what each step refuses, and what it saves. The route on
// a real Postgres engine with live writes is in ./fieldChangeRoute.pg.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const route = require('./fieldChangeRoute.mts');

const APP = { id: 'app_1', userId: 'u_owner' };
const baseModel = () => ({ tables: [{ id: 'tbl_o', key: 'orders', fields: [{ id: 'fld_a', key: 'amount', type: 'text' }, { id: 'fld_s', key: 'status', type: 'text' }] }] });
const DRAFT = { screens: [{ id: 's', sections: [{ id: 'x', children: [{ id: 'n', type: 'table', props: { data: { kind: 'records', tableId: 'tbl_o' }, columns: [{ field: 'amount' }] } }] }] }] };

/** Fake ports around an in-memory model, draft, change list and job. */
function harness(over = {}) {
    const st = { model: baseModel(), version: 3, draft: structuredClone(DRAFT), rows: new Map(), saves: [], job: null, busy: false, live: null, watch: null, pending: { rulesChanged: false, stale: false }, watchHours: 24, code: {}, tests: [] };
    const changes = {
        insertChange: async (_q, c) => { st.rows.set(c.id, { ...c, step: 'filling', jobId: null, switchedAt: null }); },
        openChangeOf: async (_q, _a, t, f) => [...st.rows.values()].find((r) => r.tableId === t && r.fromFieldId === f && ['filling', 'switched'].includes(r.step)) ?? null,
        getChange: async (_q, _a, id) => (st.rows.get(id) ? { ...st.rows.get(id) } : null),
        listChanges: async () => [...st.rows.values()],
        moveChange: async (_q, _a, id, from, to) => {
            const r = st.rows.get(id);
            if (!r || r.step !== from) return false;
            Object.assign(r, { step: to });
            return true;
        },
        switchChange: async (_q, _a, id, switchedVersion) => {
            const r = st.rows.get(id);
            if (!r || r.step !== 'filling') return false;
            Object.assign(r, { step: 'switched', switchedAt: new Date(Date.now() - 1000).toISOString(), switchedVersion });
            return true;
        },
        setJob: async (_q, _a, id, jobId) => { st.rows.get(id).jobId = jobId; },
    };
    const deps = {
        db: () => ({}), changes,
        getModel: async () => ({ model: structuredClone(st.model), modelVersion: st.version }),
        save: async (_app, model, opts) => { st.saves.push({ model, opts }); st.model = model; st.version += 1; return { ok: true, version: st.version }; },
        getDraft: async () => st.draft,
        // As the store: an unchanged draft is not written and gets no new version.
        rewriteDraft: async (_app, fn) => {
            const next = fn(st.draft);
            const same = JSON.stringify(next) === JSON.stringify(st.draft);
            st.draft = next;
            return same ? null : { version: (st.defVersion = (st.defVersion ?? 4) + 1) };
        },
        live: async () => st.live,
        latestWatch: async () => st.watch,
        busy: async () => st.busy,
        dryRun: async () => ({ rows: 5, wouldChange: 4, errors: 1, total: 120 }),
        startFill: async () => { st.job = { jobId: 'job_1', status: 'running' }; return { jobId: 'job_1' }; },
        job: async () => st.job,
        pending: async () => st.pending,
        watchHours: () => st.watchHours,
        keepDays: () => 30,
        codeTexts: async () => st.code,
        tests: async () => st.tests,
        ...over,
    };
    return { st, deps };
}

const input = (change = { type: 'number' }) => ({ tableId: 'tbl_o', fieldId: 'fld_a', change, actorId: 'u_owner' });
const tableOf = (st) => st.model.tables[0];

test('the proposal counts rows, values, misfits and places, and writes nothing', async () => {
    const { st, deps } = harness({ live: async () => ({ isPublished: true, publishedDefinition: DRAFT, publishedVersion: 2 }) });
    const p = await route.proposeFieldChange(APP, input(), deps);
    assert.deepEqual(p.counts, { rows: 120, values: 5, fit: 4, wontFit: 1, places: 1 }, 'with a value: the 4 that fit and the 1 that does not');
    assert.equal(p.liveReads, true);
    assert.deepEqual(p.steps.map((s) => s.key), ['add', 'fill', 'switch', 'publish', 'finish']);
    assert.equal(p.steps[1].text, 'A job fills it for 120 rows (5 with a value): 4 fit the new type, 1 does not fit and stays empty. Meanwhile the live version keeps writing “amount”, and the rule fills the new field on each change.');
    assert.equal(p.steps[1].msg.key, 'studio_tests.fc_step_fill_misfit', 'every step is a key with values, said in the person\'s language');
    assert.equal(p.newField.key, 'amount_new');
    assert.equal(st.saves.length, 0);
});

test('a change that names nothing, or a type a rule cannot fill, is refused', async () => {
    const { deps } = harness();
    await assert.rejects(route.proposeFieldChange(APP, input({}), deps), { code: 'change_empty' });
    await assert.rejects(route.proposeFieldChange(APP, input({ type: 'file' }), deps), { code: 'change_unsupported' });
    await assert.rejects(route.proposeFieldChange(APP, { ...input(), fieldId: 'fld_x' }, deps), { code: 'field_not_found' });
});

test('the route does not start next to a running job on the table (409 table_busy), nor twice', async () => {
    const busy = harness();
    busy.st.busy = true;
    await assert.rejects(route.startFieldChange(APP, input(), busy.deps), { status: 409, code: 'table_busy' });
    assert.equal(busy.st.saves.length, 0);

    const { st, deps } = harness();
    const out = await route.startFieldChange(APP, input({ type: 'number', required: true }), deps);
    assert.equal(out.jobId, 'job_1');
    const nf = tableOf(st).fields.find((f) => f.key === 'amount_new');
    assert.equal(nf.type, 'number');
    assert.equal(nf.required, undefined, 'the new field gets its rules at the switch, so live writes are not refused');
    assert.deepEqual(tableOf(st).derive.map((d) => [d.target, d.expr]), [['amount_new', 'amount']]);
    await assert.rejects(route.startFieldChange(APP, input(), deps), { status: 409, code: 'change_in_progress' });
});

test('the switch waits for the job, then moves the draft to the new field', async () => {
    const { st, deps } = harness();
    const { change } = await route.startFieldChange(APP, input({ type: 'number', required: true }), deps);
    await assert.rejects(route.switchFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_not_filled' });
    st.job.status = 'done';
    const out = await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    assert.equal(out.places, 1);
    assert.equal(out.change.step, 'switched');
    assert.equal(tableOf(st).fields.find((f) => f.key === 'amount_new').required, undefined, 'a derive target carries no rules');
    assert.equal(st.draft.screens[0].sections[0].children[0].props.columns[0].field, 'amount_new');
});

test('the switch needs the last finished job to have run the rules the table has now, and no stale write', async () => {
    const { st, deps } = harness();
    const { change } = await route.startFieldChange(APP, input(), deps);
    // An older finished job of the table (the fill job never started): its rules were not these.
    st.job = { jobId: 'job_old', status: 'done' };
    st.pending = { rulesChanged: true, stale: false };
    await assert.rejects(route.switchFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_not_filled' });
    st.pending = { rulesChanged: false, stale: true };
    await assert.rejects(route.switchFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_not_filled' }, 'a write waits for the stale pass');
    st.pending = { rulesChanged: false, stale: false };
    assert.equal((await route.switchFieldChange(APP, change.id, 'u_owner', deps)).change.step, 'switched');
});

test('with the watch switched off (STUDIO_APP_WATCH_HOURS=0) the finish waits only for the publication', async () => {
    const { st, deps } = harness();
    const { change } = await route.startFieldChange(APP, input(), deps);
    st.job.status = 'done';
    await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    st.watchHours = 0;
    st.live = { isPublished: true, publishedDefinition: DRAFT, publishedVersion: 4 };
    await assert.rejects(route.finishFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_not_published' });
    st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: 5 };
    assert.equal((await route.finishFieldChange(APP, change.id, 'u_owner', deps)).change.step, 'done', 'no watch to wait for');
});

test('finish needs the publication and a green watch after it, then the old field and rule go and the rules come', async () => {
    const { st, deps } = harness();
    const { change } = await route.startFieldChange(APP, input({ type: 'number', unique: true }), deps);
    st.job.status = 'done';
    await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    st.live = { isPublished: true, publishedDefinition: DRAFT, publishedVersion: 4 };
    await assert.rejects(route.finishFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_not_published' });
    st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: 5 };
    st.watch = { status: 'running', version: 5, startedAt: new Date().toISOString() };
    await assert.rejects(route.finishFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_watch_pending' });
    st.watch = { status: 'green', version: 5, startedAt: new Date().toISOString() };
    const out = await route.finishFieldChange(APP, change.id, 'u_owner', deps);
    assert.equal(out.change.step, 'done');
    assert.deepEqual(tableOf(st).fields.map((f) => f.key), ['status', 'amount_new']);
    assert.deepEqual(tableOf(st).derive, []);
    assert.equal(tableOf(st).fields[1].unique, true);
    const [reason] = st.saves.at(-1).opts.goLive.reasons;
    assert.equal(reason.name, 'orders.amount', 'the removal carries its reason for the gate');
    assert.deepEqual([reason.reasonMsg, reason.reason], [{ key: 'studio_removed_names.field_replaced', values: { to: 'amount_new' } }, 'Replaced by "amount_new" through its change route.'],
        'kept by key and values, to read in the reader\'s language; the English next to it');
});

test('cancel before the switch takes the new field and its rule out again', async () => {
    const { st, deps } = harness();
    const { change } = await route.startFieldChange(APP, input(), deps);
    await assert.rejects(route.cancelFieldChange(APP, change.id, 'u_owner', deps), { code: 'table_busy' });
    st.job.status = 'done';
    await route.cancelFieldChange(APP, change.id, 'u_owner', deps);
    assert.deepEqual(tableOf(st).fields.map((f) => f.key), ['amount', 'status']);
    assert.equal(st.rows.get(change.id).step, 'cancelled');
    assert.equal(st.saves.at(-1).opts.goLive.reasons[0].name, 'orders.amount_new', 'the removed new field carries its reason for the gate');
    assert.deepEqual(st.saves.at(-1).opts.goLive.reasons[0].reasonMsg, { key: 'studio_removed_names.field_change_stopped', values: { from: 'amount' } });
});

test('the list says where each open change stands: filling, filled, then what the finish waits for and until when', async () => {
    const { st, deps } = harness();
    st.draft.codeComponents = { Timeline: { label: 'Timeline', entry: 'components/Timeline/index.tsx', props: {} } };
    st.draft.screens[0].sections[0].children.push({ id: 'cc', type: 'code_component', props: { component: 'Timeline', values: { rows: { kind: 'records', tableId: 'tbl_o' } } } });
    st.code = { Timeline: 'rows.map((r) => r.amount)' };
    const { change } = await route.startFieldChange(APP, input(), deps);
    const statusNow = async () => (await route.listFieldChanges(APP, deps)).find((c) => c.id === change.id).status;
    assert.deepEqual(await statusNow(), { fill: 'running' });
    st.job.status = 'done';
    assert.deepEqual(await statusNow(), { fill: 'filled' });

    const sw = await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    assert.deepEqual(sw.unmoved.map((p) => p.kind), ['code'], 'the code reads the field by name: the switch cannot move it');
    assert.deepEqual(sw.moved.map((p) => p.kind), ['component'], 'the list column moved');
    st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: 5 };
    await assert.rejects(route.finishFieldChange(APP, change.id, 'u_owner', deps), (err) => err.code === 'change_places_left' && err.details.wait.places.length === 1);

    st.code = { Timeline: 'rows.map((r) => r.amount_new)' };
    st.watch = { status: 'watching', version: 5, startedAt: new Date(Date.now() + 1000).toISOString(), endsAt: '2030-01-01T12:00:00.000Z' };
    await assert.rejects(route.finishFieldChange(APP, change.id, 'u_owner', deps), (err) => err.code === 'change_watch_pending'
        && err.details.wait.until === '2030-01-01T12:05:00.000Z' && /until about/.test(err.message));
    const waits = (await statusNow()).waits;
    assert.equal(waits.kind, 'watch', 'the panel shows what the finish waits for before anyone presses it');
    assert.equal(waits.until, '2030-01-01T12:05:00.000Z', 'the end of the watch plus at most one pass of its job');
    assert.deepEqual((await statusNow()).moved.map((p) => p.kind).sort(), ['code', 'component'], 'after the switch the panel names the places that read the new field');

    st.watch.status = 'green';
    assert.equal((await statusNow()).waits, null, 'nothing left to wait for');
    assert.equal((await route.finishFieldChange(APP, change.id, 'u_owner', deps)).change.step, 'done');
});

test('a switch that changes no draft (only a measure reads the field) waits for no publication and no watch', async () => {
    const { st, deps } = harness();
    st.draft = { screens: [], actions: {} };
    st.model.measures = [{ id: 'msr_1', key: 'total', table: 'tbl_o', agg: { fn: 'sum', field: 'amount' } }];
    st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: 3 };
    const { change } = await route.startFieldChange(APP, input(), deps);
    st.job.status = 'done';
    const sw = await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    assert.equal(sw.change.switchedVersion, 0, 'the draft did not change');
    assert.equal(st.model.measures[0].agg.field, 'amount_new', 'the measure moved');
    // Publishing an unchanged draft starts no watch: there is none to wait for.
    assert.equal((await route.finishFieldChange(APP, change.id, 'u_owner', deps)).change.step, 'done');
});

test('a code component the owner says they changed no longer holds the finish', async () => {
    const { st, deps } = harness();
    st.draft.codeComponents = { Timeline: { label: 'Timeline', entry: 'components/Timeline/index.tsx', props: {} } };
    st.draft.screens[0].sections[0].children.push({ id: 'cc', type: 'code_component', props: { component: 'Timeline', values: { rows: { kind: 'records', tableId: 'tbl_o' } } } });
    st.code = { Timeline: '<Cell title="amount" />' };
    st.watchHours = 0;
    const { change } = await route.startFieldChange(APP, input(), deps);
    st.job.status = 'done';
    await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: 9 };
    await assert.rejects(route.finishFieldChange(APP, change.id, 'u_owner', deps), { code: 'change_places_left' });
    assert.equal((await route.finishFieldChange(APP, change.id, 'u_owner', deps, ['code:Timeline'])).change.step, 'done');
});

test('a measure that compares the field with a value the new type cannot hold is named, not a general refusal', async () => {
    const { st, deps } = harness();
    st.model.measures = [{ id: 'msr_1', key: 'open_total', name: 'Open total', table: 'tbl_o', agg: { fn: 'count' }, where: [{ field: 'amount', op: 'eq', value: 'open' }] }];
    const { change } = await route.startFieldChange(APP, input(), deps);
    st.job.status = 'done';
    await assert.rejects(route.switchFieldChange(APP, change.id, 'u_owner', deps), (err) => err.code === 'measure_value_misfit'
        && err.details.msg.key === 'studio_tests.fc_err_measure_value' && /Open total/.test(err.message));
    assert.equal(st.rows.get(change.id).step, 'filling', 'nothing switched');
});

test('one poll of the list reads the draft, the live version, the code and the tests once', async () => {
    const { st, deps } = harness();
    st.draft.codeComponents = { Timeline: { label: 'Timeline', entry: 'components/Timeline/index.tsx', props: {} } };
    st.draft.screens[0].sections[0].children.push({ id: 'cc', type: 'code_component', props: { component: 'Timeline', values: { rows: { kind: 'records', tableId: 'tbl_o' } } } });
    st.code = { Timeline: 'rows.map((r) => r.amount)' };
    const { change } = await route.startFieldChange(APP, input(), deps);
    st.job.status = 'done';
    await route.switchFieldChange(APP, change.id, 'u_owner', deps);
    const reads = { getDraft: 0, live: 0, codeTexts: 0, tests: 0 };
    const counted = { ...deps };
    for (const name of Object.keys(reads)) counted[name] = (...a) => { reads[name] += 1; return deps[name](...a); };
    await route.listFieldChanges(APP, counted);
    assert.deepEqual(reads, { getDraft: 1, live: 1, codeTexts: 1, tests: 1 });
});

test('a publication nobody used yet turns green once its watch time is over, so the finish can go on', async () => {
    const { watchPass } = require('./watch.mts');
    const T0 = Date.parse('2030-01-01T10:00:00.000Z');
    const open = { id: 'w1', appId: 'app_1', version: 5, previousVersion: 4, previousLiveAt: null, startedAt: new Date(T0).toISOString(), endsAt: new Date(T0 + 24 * 3600_000).toISOString(), status: 'watching', findings: [], isPublished: true, liveVersion: 5, ownerId: 'u', appName: 'A', publishedDefinition: {} };
    const closed = [];
    let now = T0 + 3600_000;
    const none = async () => [];
    const deps = {
        store: () => ({ openWatches: async () => (closed.length ? [] : [open]), closeWatch: async (id, status) => { closed.push(status); return true; }, actionStats: none, errorCodes: none, triggerRuns: none }),
        limits: () => ({ hours: 24, minRuns: 20 }), signals: [], notify: async () => {}, now: () => now, log: { warn() {} },
    };
    assert.deepEqual(await watchPass(deps), { watching: 1 }, 'no runs at all: nothing got worse, and the time is not over');
    now = T0 + 24 * 3600_000 + 1;
    assert.deepEqual(await watchPass(deps), { green: 1 });
    assert.deepEqual(closed, ['green']);
});
