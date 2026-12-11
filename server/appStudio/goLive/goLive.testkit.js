'use strict';

/**
 * One small app for the go-live tests: two roles (sales, manager), an orders table with
 * row rights per role, a screen with a list and an approve button, a public intake page, and a
 * mail step. Each test changes a copy (`variant`) and compares it with the original.
 */

const clone = (v) => JSON.parse(JSON.stringify(v));

function sampleModel() {
    return {
        modelVersion: 1,
        roles: [{ key: 'sales', label: 'Sales' }, { key: 'manager', label: 'Manager' }],
        roleMapping: { default: 'sales', byGroup: { g_mgr: 'manager' } },
        tables: [{
            id: 'tbl_orders', key: 'orders', name: 'Orders',
            fields: [
                { id: 'fld_status', key: 'status', type: 'text' },
                { id: 'fld_amount', key: 'amount', type: 'number' },
                { id: 'fld_note', key: 'note', type: 'text' },
            ],
            access: {
                default: 'role',
                roles: {
                    sales: { read: 'own', create: true, update: 'own', delete: 'none' },
                    manager: { read: 'all', create: true, update: 'all', delete: 'all' },
                    public: { create: true },
                },
            },
        }],
    };
}

function sampleDef() {
    return {
        schemaVersion: 3,
        meta: { name: 'Orders' },
        roles: [],
        screens: [
            {
                id: 'scr_orders', name: 'Orders',
                sections: [{
                    id: 'sec_main',
                    children: [
                        {
                            id: 'lst_orders', type: 'table',
                            props: {
                                source: { kind: 'records', tableId: 'tbl_orders', filter: [{ field: 'status', op: 'eq', value: { kind: 'static', value: 'open' } }] },
                                columns: [{ field: 'status' }, { field: 'amount' }, { label: 'Double', value: { kind: 'formula', expr: 'item.amount * 2' } }],
                            },
                        },
                        { id: 'btn_approve', type: 'button', props: { label: 'Approve' }, onClick: 'act_approve', visibleToRoles: ['manager', 'sales'] },
                    ],
                }],
            },
            {
                id: 'scr_intake', name: 'Intake',
                sections: [{ id: 'sec_intake', children: [{ id: 'btn_send', type: 'button', props: { label: 'Send' }, onClick: 'act_intake' }] }],
            },
            {
                id: 'scr_admin', name: 'Admin', visibleToRoles: ['manager'],
                sections: [{ id: 'sec_admin', children: [{ id: 'txt_admin', type: 'text', props: { text: { kind: 'formula', expr: '"Total " + item.note' } } }] }],
            },
        ],
        actions: {
            act_approve: {
                kind: 'sequence',
                steps: [{ kind: 'update_record', tableId: 'tbl_orders', recordId: { kind: 'formula', expr: 'item.id' }, values: { status: { kind: 'static', value: 'approved' } } }],
            },
            act_intake: {
                kind: 'sequence',
                steps: [{ kind: 'create_record', tableId: 'tbl_orders', values: { note: { kind: 'formula', expr: 'form.note' } } }],
            },
        },
        publicAccess: { entryScreenId: 'scr_intake', screenIds: ['scr_intake'] },
    };
}

/** A copy of the sample app, changed by `change(def, model)`. */
function variant(change) {
    const def = sampleDef();
    const model = sampleModel();
    if (change) change(def, model);
    return { def, model };
}

/** An in-memory report store with the shape of stores/studioApp/goLiveReports.mts. */
function memoryReports(world) {
    return {
        appState: async () => world.state,
        saveReport: async (appId, r) => {
            const row = { id: `glr_${world.reports.length + 1}`, appId, createdAt: null, ...r };
            world.reports.push(row);
            return row;
        },
        reportFor: async (_appId, fp, verdict = 'passed') => [...world.reports].reverse().find((r) => r.fingerprint === fp && r.verdict === verdict) ?? null,
        getReport: async (_appId, id) => world.reports.find((r) => r.id === id) ?? null,
        markBaseline: async () => {
            if (world.state.baselineAt) return false;
            world.state.baselineAt = '2026-12-10T00:00:00.000Z';
            return true;
        },
        listRemovedNames: async () => [...world.removedNames],
        recordRemovedNames: async (_appId, names) => { world.removedNames.push(...names); return names.length; },
        lastPublication: async () => world.snapshot,
        stampPublication: async (_appId, stamp) => { world.snapshot = { ...(world.snapshot ?? {}), ...stamp }; return true; },
        setPolicy: async (_appId, p) => { world.state.policy = p; return true; },
    };
}

/**
 * A world for the gate: the sample app published once (unless `published: false`), its tests,
 * an in-memory report store, a fake round (the result `world.roundResult` sets) and the
 * second person's acknowledgements (`world.second`).
 */
function gateWorld(o = {}) {
    const world = {
        state: { policy: null, baselineAt: null, preexisting: false, ...(o.state || {}) },
        reports: [], removedNames: [], audits: [], rounds: [], roundRuns: 0, resumed: 0,
        snapshot: null, published: o.published === false ? null : sampleDef(),
        model: sampleModel(), tests: o.tests || [], second: [], build: null, running: false,
        roundResult: o.roundResult || { verdict: 'passed', tests: [], retried: false },
        platform: 'v1', orgMinimum: o.orgMinimum || null, sharedGroups: o.sharedGroups || [],
    };
    if (world.published) world.snapshot = { id: 'v1', definition: world.published, dataModel: sampleModel(), publishedVersion: 1, reportId: null };
    world.deps = {
        reports: () => memoryReports(world),
        listTests: async () => world.tests,
        loadModel: async () => world.model,
        orgMinimum: async () => world.orgMinimum,
        managed: async () => false,
        secondAcks: async () => world.second,
        buildState: () => world.build,
        startRound: async (req) => {
            if (world.running) return { started: false, jobId: null };
            world.running = true;
            world.roundRuns += 1;
            const done = (async () => { await req.onResult(world.roundResult); world.running = false; })();
            world.rounds.push(done);
            return { started: true, jobId: `job_${world.roundRuns}`, done };
        },
        runningRound: async () => ({ running: world.running, jobId: world.running ? 'job_running' : null }),
        audit: async (event, details) => { world.audits.push({ event, details }); },
        platform: () => world.platform,
        waiting: {
            set: (appId, resume) => { world.waiting.set(appId, resume); },
            take: (appId) => {
                const resume = world.waiting.get(appId);
                world.waiting.delete(appId);
                return resume ? { resume, settle: (end) => { world.settled.push({ appId, ...end }); } } : null;
            },
        },
        askSecond: async (_app, actorId, input) => { world.asked.push({ actorId, ...input }); return { ok: true, approvalId: `apr_${world.asked.length}`, approvers: 1 }; },
    };
    world.waiting = new Map();
    world.settled = [];
    world.asked = [];
    return world;
}

/** A saved test of the sample app at `revision`, and the report of a round over `tests` with `verdict`. */
const testRow = (id, name, actionId, revision = 1) => ({ id, name, kind: 'action', target: { actionId }, revision, touch: { writes: ['tbl_orders'] } });
const report = (verdict, tests) => ({ verdict, retried: false, tests: tests.map((t) => ({ id: t.id, name: t.name, kind: 'action', revision: t.revision, status: t.status ?? verdict, part: 'unchanged' })) });

/** One publication through the gate; when it passes, the world publishes and `after()` runs. */
async function publishThrough(gate, world, def, o = {}) {
    const app = { id: 'app_1', userId: 'owner', name: 'Orders', organizationId: 'org_1', sharedGroups: world.sharedGroups, isPublished: !!world.published, publishedDefinition: world.published, definitionVersion: 7 };
    const acks = o.acks || [];
    const answer = await gate({
        app, def, actorId: o.actorId || 'owner', sharedGroups: world.sharedGroups,
        acks, reasons: o.reasons || [], ...(o.request ? { request: o.request } : {}),
        // What a continuation publishes with: the acknowledgements of the request that waited.
        // `world.resumeAnswer`: what publishing again answers (default: published).
        resume: async () => { world.resumed += 1; world.resumedWith = acks; return world.resumeAnswer ?? { ok: true, publishedVersion: 8 }; },
    }, world.deps);
    if (answer.ok) {
        world.published = def;
        world.snapshot = { id: `v${world.reports.length + 2}`, definition: def, dataModel: null, publishedVersion: 2, reportId: null };
        await answer.after();
    }
    return answer;
}

module.exports = { sampleDef, sampleModel, variant, clone, gateWorld, publishThrough, testRow, report };
