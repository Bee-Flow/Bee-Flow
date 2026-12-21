'use strict';

/** A real Studio publication on an isolated Postgres database (PGlite). */
process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { close, query } = require('../../testUtils/pglitePool').usePglitePool();

const OWNER = 'release-builder';
const ORG = 'release-team';
const gate = require('./gate.mts');
const { setAppAudience } = require('../appAudience');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { goLiveReportStore } = require('../../stores/studioApp/goLiveReports.mts');
const { saveOrgMinimum } = require('./policy.mts');
const { codeComponentsSwitch } = require('../codePolicy.mts');

let apps;
let writers;
let reports;
before(async () => {
    await require('../../stores/userStore').initDB();
    apps = require('../../stores/studioAppStore');
    await apps.initDB();
    await require('../../stores/studioAppDataStore').initDB();
    writers = require('../../stores/studioApp/writers').writers;
    reports = goLiveReportStore();
}, { timeout: 120_000 });
after(close);

const fresh = () => apps.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Release checks' });
const deps = () => ({ ...gate.defaultGateDeps(), audit: async () => {}, secondAcks: async () => [] });
const candidate = app => ({ app, def: canonicalizeAppDefinition(app.definition).def, actorId: OWNER });

/** The mutation happens after the caller was cleared, before the writer locks the app. */
async function publish(app, between = async () => {}, changeGuard = () => {}) {
    const input = candidate(app);
    const preview = await gate.previewGoLive(input, deps());
    let committed = false;
    const answer = await setAppAudience({
        app, actorId: OWNER, publishing: true,
        validateDraft: async () => ({ ok: true, def: input.def }),
        goLiveGate: async (def, audience) => {
            const verdict = await gate.goLiveGate({ ...input, ...audience, def, acks: preview.missingAcks }, deps());
            assert.equal(verdict.ok, true, JSON.stringify(verdict));
            changeGuard(verdict.guard);
            await between();
            return verdict;
        },
        deps: {
            store: writers,
            validateSharedGroupsForOrg: async () => [],
            audit: { auditPublishChange: async () => { committed = true; } },
        },
    });
    assert.equal(committed, answer.ok, 'only a committed publication is audited');
    return answer;
}

async function refused(app, between) {
    const before = await reports.lastPublication(app.id);
    const out = await publish(app, between);
    assert.deepEqual([out.ok, out.status, out.body?.code], [false, 409, 'golive.release_changed'], JSON.stringify(out));
    assert.deepEqual(await reports.lastPublication(app.id), before, 'earlier publication and report remain together');
}

test('the first publication of an app without code or tests stamps its own snapshot atomically', async () => {
    const app = await fresh();
    const out = await publish(app);
    assert.equal(out.ok, true, JSON.stringify(out));
    const snapshot = await reports.lastPublication(app.id);
    assert.equal(snapshot.publishedVersion, app.definitionVersion);
    assert.deepEqual(snapshot.definition, candidate(app).def);
    assert.deepEqual(snapshot.tests, []);
    const report = await reports.getReport(app.id, snapshot.reportId);
    assert.equal(report.tier, 'full');
    assert.equal(report.verdict, 'passed');
    assert.equal(report.fingerprint, (await gate.gather(candidate(app), deps())).fingerprint);
    const saved = await apps.getStudioApp(app.id);
    await refused(saved, () => writers.saveDefinition(app.id, OWNER, { ...app.definition, meta: { name: 'Edited during publication' } }));
    assert.deepEqual((await apps.getStudioApp(app.id)).publishedDefinition, snapshot.definition);
});

test('the freeze rolls back if the evidence cannot be saved', async () => {
    const app = await fresh();
    await assert.rejects(publish(app, undefined, guard => {
        guard.stamp = async () => { throw Error('Could not write evidence'); };
    }), /Could not write evidence/);
    assert.equal((await apps.getStudioApp(app.id)).isPublished, false);
    assert.equal(await reports.lastPublication(app.id), null);
});

test('a concurrent test, fixture, model, organisation minimum or app policy change needs a fresh verdict', async () => {
    const app = await fresh();
    await refused(app, () => reports.setPolicy(app.id, 'warn'));
    await refused(app, () => saveOrgMinimum(ORG, 'warn', OWNER));
    await refused(app, () => query(
        `INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ($1,$2,$3,1)`,
        [app.id, OWNER, JSON.stringify({ tables: [], roles: [] })],
    ));
    const changeRules = rules => query(
        `UPDATE studio_app_data_meta SET model = jsonb_set(model, '{businessRules}', $2::jsonb) WHERE app_id = $1`,
        [app.id, JSON.stringify(rules)],
    );
    await refused(app, () => changeRules({ activeVersion: 2, active: [{ id: 'check' }] }));
    await refused(app, () => changeRules({ activeVersion: 3, active: [] }));
    const saved = await publish(app, () => changeRules({ activeVersion: 3, active: [], draft: [{ id: 'future' }] }));
    assert.equal(saved.ok, true, 'an inactive draft cannot change a release');
    const live = await apps.getStudioApp(app.id);
    await refused(live, () => query(
        `INSERT INTO studio_app_test_fixtures (app_id,part,data) VALUES ($1,'personas',$2::jsonb)`,
        [app.id, JSON.stringify([{ key: 'other' }])],
    ));
    await refused(live, () => query(
        `INSERT INTO studio_app_tests (id, app_id, kind, target_key, name) VALUES ('new-test',$1,'action','some-action','A new test')`,
        [app.id],
    ));
    await saveOrgMinimum(ORG, null, OWNER);
});

test('a pre-existing app keeps its one-time baseline, with the exemption consumed in the publication transaction', async () => {
    const app = await fresh();
    await query('UPDATE studio_apps SET golive_preexisting = true WHERE id = $1', [app.id]);
    assert.equal((await publish(app)).ok, true);
    const snapshot = await reports.lastPublication(app.id);
    const baseline = await reports.getReport(app.id, snapshot.reportId);
    assert.equal(baseline.tier, 'baseline');
    assert.ok((await reports.appState(app.id)).baselineAt);
    const view = await gate.previewGoLive(candidate(await apps.getStudioApp(app.id)), deps());
    assert.equal(view.round.reportId, null, 'the baseline cannot count as a full round');
});

async function builtApp() {
    const app = await fresh();
    const store = require('../../stores/studioAppCode/index.mts').codeStore();
    const { buildAppCode, pinOf } = require('../code/buildWorker.mts');
    const input = { appId: app.id, userId: OWNER, orgId: ORG, origin: 'person' };
    const source = `import './card.css'; export default function Card() { return <article>Ready</article>; }`;
    await store.writeFile({ ...input, path: 'Card.tsx', text: source });
    await store.writeFile({ ...input, path: 'card.css', text: 'article { color: teal; }' });
    const withCode = { ...app.definition, codeComponents: { Card: { entry: 'Card.tsx', label: 'Card' } } };
    const def = canonicalizeAppDefinition(withCode).def;
    const build = await buildAppCode({ ...input, def, store, dataModel: {} });
    assert.equal(build.status, 'ok', JSON.stringify(build.diagnostics));
    const saved = await writers.saveDefinition(app.id, OWNER, { ...def, code: pinOf(build) });
    assert.ok(saved.ok, JSON.stringify(saved));
    return { app: await apps.getStudioApp(app.id), build, input, store };
}

test('a real project pins the exact build, sources and tools, and rechecks access and files under lock', async () => {
    const { app, store, build, input } = await builtApp();
    const out = await publish(app);
    assert.equal(out.ok, true, JSON.stringify(out));
    const snapshot = await reports.lastPublication(app.id);
    const { report } = await reports.getReport(app.id, snapshot.reportId);
    assert.equal(report.parts.build, build.buildId);
    assert.equal(report.parts.tree, build.treeHash);
    assert.equal(report.parts.bundle, build.bundle);
    assert.equal(report.parts.toolchain, (await store.getBuild(app.id, build.buildId)).toolchain);
    const live = await apps.getStudioApp(app.id);
    await refused(live, () => codeComponentsSwitch.setForOrganization(ORG, false));
    const disabled = await gate.previewGoLive(candidate(live), deps());
    assert.ok(disabled.lines.some(line => line.code === 'build_disabled'));
    await codeComponentsSwitch.setForOrganization(ORG, null);
    await refused(live, () => store.writeFile({ ...input, path: 'card.css', text: 'article { color: gold; }' }));
    assert.equal((await apps.getStudioApp(app.id)).publishedDefinition.code.build, build.buildId);
}, { timeout: 90_000 });

async function appWithTest() {
    const app = await fresh();
    const actions = { calculate: { kind: 'sequence', name: 'Calculate', steps: [
        { kind: 'set_variable', name: 'total', value: { kind: 'static', value: 12 } },
    ] } };
    const definition = canonicalizeAppDefinition({ ...app.definition, actions }).def;
    assert.ok((await writers.saveDefinition(app.id, OWNER, definition)).ok);
    const actionId = Object.keys(definition.actions)[0];
    const runner = require('../appTests/runTests.mts');
    const saved = await runner.upsertTest({
        appId: app.id, kind: 'action', target: { actionId }, name: 'The result is twelve',
        spec: { expect: [{ path: 'vars.total', op: 'eq', value: 12 }] },
    }, OWNER, runner.defaultTestDeps(), 'person');
    assert.ok(saved.ok, JSON.stringify(saved));
    return { app: await apps.getStudioApp(app.id), runner, testId: saved.test.id };
}

test('a saved full round is attached to the exact release and a later red round supersedes it before commit', async () => {
    const { app, runner, testId } = await appWithTest();
    const { runAsRound } = require('./runAsRound.mts');
    const run = () => runner.runTests({ appId: app.id, tier: 'full' }, OWNER);
    const result = await runAsRound(candidate(app), run, deps());
    assert.equal(result.verdict, 'passed', JSON.stringify(result));
    const read = () => runner.readTest(app.id, testId, OWNER);
    const summary = await read();
    assert.equal(summary.test.status, 'passed');
    const context = await gate.gather(candidate(app), deps());
    assert.equal(result.releaseId, context.releaseId);
    const green = await reports.latestFullReport(app.id, context.fingerprint);
    assert.equal(green.verdict, 'passed');
    assert.equal((await publish(app)).ok, true);
    const snapshot = await reports.lastPublication(app.id);
    assert.equal(snapshot.reportId, green.id);
    assert.deepEqual(snapshot.tests.map(x => x.revision), [1]);

    const live = await apps.getStudioApp(app.id);
    await refused(live, () => reports.saveReport(app.id, { fingerprint: context.fingerprint, tier: 'full', verdict: 'failed', report: {} }));
    await reports.setPolicy(app.id, 'block');
    assert.equal((await read()).test.stale, true);
    const list = await runner.listTests({ appId: app.id, status: 'not_run' }, OWNER);
    assert.equal(list.tests[0].previousStatus, 'passed');
    assert.equal((await runner.listTests({ appId: app.id, status: 'passed' }, OWNER)).tests.length, 0);
    assert.equal((await gate.previewGoLive(candidate(live), deps())).round.verdict, 'not_run');
    await reports.setPolicy(app.id, null);
    assert.equal((await read()).test.status, 'passed', 'returning to the same inputs makes the individual result current');

    const store = runner.defaultStore();
    const changed = await store.confirmTest(app.id, testId, OWNER, 'The total stays twelve.');
    assert.equal(changed.revision, 2);
    assert.equal(await store.recordTestStatuses(app.id, [{ id: testId, status: 'failed', revision: 1, release: result.releaseId }]), 0);
    assert.equal((await read()).test.status, 'not_run');
    assert.equal((await run()).verdict, 'passed');
    assert.equal((await read()).test.status, 'passed');
    await writers.saveDefinition(app.id, OWNER, { ...app.definition, meta: { name: 'Changed design' } });
    assert.equal((await read()).test.stale, true);
});

/** Side effects unrelated to the publication pointer are suppressed in this isolated store. */
async function makeLive(appId, versionId, between = async () => {}) {
    const { defaultRollbackDeps, republish } = require('./rollback.mts');
    const real = defaultRollbackDeps();
    const app = await apps.getStudioApp(appId);
    const skip = async () => {};
    return republish({ app, versionId, actorId: OWNER }, {
        ...real, audit: skip, startWatch: skip, syncTriggers: skip, syncWebhooks: skip,
        runSmoke: () => ({ tests: Promise.resolve(0), done: Promise.resolve(null) }),
        republish: async (...args) => { await between(); return real.republish(...args); },
    });
}

const { PANEL, STYLE, DATA, SOURCE, headingIn, newProject, checkProject, headlessAvailable, drawRecovered } = require('./recovery.testkit');

async function visualRelease(ctx, title, edits) {
    const { proposeProject } = require('../code/visualProject.mts');
    const def = structuredClone(ctx.def);
    const out = await proposeProject({ ...ctx, def }, edits, 'person');
    assert.ok(out.ok, JSON.stringify(out));
    def.code = out.pin;
    const id = headingIn(await ctx.store.getBlob(ctx.appId, out.pin.bundle));
    def.codeComponents.Panel.design = { [id]: { color: '#113355', text: title } };
    def.screens[0].sections[0].children[0].props.design = { [id]: { text: 'My ' + title } };
    const saved = await writers.saveDefinition(ctx.appId, OWNER, def);
    assert.ok(saved.ok, JSON.stringify(saved));
    const app = await apps.getStudioApp(ctx.appId);
    assert.equal((await publish(app)).ok, true);
    ctx.def = app.definition;
    return reports.lastPublication(ctx.appId);
}

test('a stopped compiler, broken edit, retention and rollback preserve one working release and recent data', { timeout: 90_000 }, async t => {
    const ctx = await newProject(await fresh());
    const { appId, store } = ctx;
    const first = await visualRelease(ctx, 'First', [
        { path: PANEL, text: SOURCE }, { path: STYLE, text: '.wrap { color: teal; }' },
        { path: DATA, text: '{"title":"One"}' }, { path: 'src/logo.svg', text: '<svg xmlns="http://www.w3.org/2000/svg"><circle r="3"/></svg>' },
    ]);
    const { proposeProject } = require('../code/visualProject.mts');
    const update = text => proposeProject(ctx, [{ path: DATA, text, version: 1 }], 'ai');
    const old = process.env.STUDIO_APP_CODE_BUILD_MS;
    try {
        process.env.STUDIO_APP_CODE_BUILD_MS = '1';
        const stopped = await update('{"title":"Interrupted"}');
        assert.equal(stopped.build.diagnostics[0].code, 'BF2003', JSON.stringify(stopped));
    } finally {
        if (old === undefined) delete process.env.STUDIO_APP_CODE_BUILD_MS;
        else process.env.STUDIO_APP_CODE_BUILD_MS = old;
    }
    const broken = await update('{"title":5}');
    assert.equal(broken.build.status, 'failed');
    assert.equal((await reports.lastPublication(appId)).id, first.id);
    await checkProject(ctx, first, await apps.getStudioApp(appId));
    const second = await visualRelease(ctx, 'Second', [
        { path: DATA, text: '{"title":"Two"}', version: 1 }, { path: STYLE, text: '.wrap { color: orange; }', version: 1 },
    ]);
    const db = require('../../stores/studioAppDbStore');
    const row = require('../queryCompiler').compileInsert(ctx.dataModel.tables[0], { title: 'After publishing' }, { createdBy: OWNER, orgId: ORG });
    await db.batch(OWNER, appId, [row]);
    const pruned = await store.prune(appId, { builds: [], trees: [] });
    assert.ok(pruned.builds >= 2, 'the two abandoned proposals can go');
    const spawn = t.mock.method(require('node:child_process'), 'spawn', () => { throw Error('Compiler offline'); });
    const { syncBuiltinESMExports } = require('node:module');
    syncBuiltinESMExports();
    const restoreSpawn = () => { spawn.mock.restore(); syncBuiltinESMExports(); };
    t.after(restoreSpawn);
    const restore = expectedVersion => writers.restoreVersion(appId, first.id, OWNER, { expectedVersion });
    assert.equal((await restore(first.publishedVersion)).refused, 'definition_changed');
    assert.equal((await restore(second.publishedVersion)).definitionVersion, second.publishedVersion + 1);
    await checkProject(ctx, first, await apps.getStudioApp(appId));
    assert.equal((await apps.getStudioApp(appId)).publishedVersion, second.publishedVersion);
    const race = await makeLive(appId, first.id, () => saveOrgMinimum(ORG, 'warn', OWNER));
    assert.equal(race.code, 'golive.release_changed', JSON.stringify(race));
    await saveOrgMinimum(ORG, null, OWNER);
    await codeComponentsSwitch.setForOrganization(ORG, false);
    assert.equal((await makeLive(appId, first.id)).code, 'golive.code_disabled');
    await codeComponentsSwitch.setForOrganization(ORG, null);
    const restored = await makeLive(appId, first.id);
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.deepEqual((await apps.getStudioApp(appId)).publishedDefinition, first.definition);
    assert.equal(spawn.mock.callCount(), 0, 'restoring and republishing only read stored bytes');
    restoreSpawn();
    await t.test('the restored placement renders in desktop and mobile frames', { skip: !headlessAvailable() }, async () => {
        await drawRecovered(await apps.getStudioApp(appId), first.definition);
    });
    assert.deepEqual((await db.query(OWNER, appId, 'SELECT title FROM "notes"')).rows, [{ title: 'After publishing' }]);
    await store.prune(appId, { builds: [], trees: [] });
    assert.ok(await store.getBlob(appId, second.definition.code.bundle), 'the next release remains reachable');
    await query('UPDATE studio_app_data_meta SET model = $1 WHERE app_id = $2', [
        { ...ctx.dataModel, businessRules: { active: [], activeVersion: 5 } }, appId,
    ]);
    assert.equal((await makeLive(appId, second.id)).code, 'golive.incompatible_build');
    await query('UPDATE studio_app_data_meta SET model = $1 WHERE app_id = $2', [ctx.dataModel, appId]);
    await query("UPDATE studio_app_code_blobs SET content = $1 WHERE app_id = $2 AND sha256 = $3", [Buffer.from('damaged'), appId, second.definition.code.bundle]);
    assert.equal((await makeLive(appId, second.id)).code, 'golive.incompatible_build');
    assert.equal((await writers.restoreVersion(appId, second.id, OWNER)).refused, 'project_changed');
    await checkProject(ctx, first, await apps.getStudioApp(appId));
    await require('../../stores/studioAppCode/index.mts').orgLibraryStore().remove(ORG, ctx.library);
    assert.equal((await makeLive(appId, first.id)).code, 'golive.incompatible_build');
    await checkProject(ctx, first, await apps.getStudioApp(appId));
});

test('pre-manifest component snapshots restore their source and stored bundle without a new build', async () => {
    const { app, store, input } = await builtApp();
    assert.equal((await publish(app)).ok, true);
    const first = await reports.lastPublication(app.id);
    await query("UPDATE studio_app_code_builds SET artifacts = artifacts - 'manifest', toolchain = 'legacy' WHERE app_id = $1", [app.id]);
    await store.writeFile({ ...input, path: 'card.css', text: 'article { color: gold; }' });
    const def = structuredClone(app.definition);
    const second = await require('../code/codeTree.mts').buildAndPin({ ...input, store, def, dataModel: {} });
    assert.equal(second.status, 'ok', JSON.stringify(second.diagnostics));
    const next = await writers.saveDefinition(app.id, OWNER, def);
    assert.equal((await publish(await apps.getStudioApp(app.id))).ok, true);
    const draft = await writers.restoreVersion(app.id, first.id, OWNER, { expectedVersion: next.version });
    assert.deepEqual(draft.definition, first.definition);
    assert.match((await store.readFile(app.id, 'card.css')).text, /teal/);
    const back = await makeLive(app.id, first.id);
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.deepEqual((await apps.getStudioApp(app.id)).publishedDefinition.code, first.definition.code);
});

test('an existing app can publish its public form again while its React block stays private and usable', async () => {
    const { emptyDefinition } = require('../componentSpecs');
    const { buildReactBlocks } = require('../code/reactBlockBuild.mts');
    const { resolvePublicSurface, buildPublicDefinition } = require('../publicAccess');
    const app = await fresh();
    const draft = emptyDefinition('Requests');
    const intake = draft.screens[0];
    const review = emptyDefinition('Review').screens[0];
    review.name = 'Review';
    draft.screens.push(review);
    draft.publicAccess = { entryScreenId: intake.id, screenIds: [intake.id], roleKey: 'public' };
    draft.actions.act_submit = { kind: 'sequence', name: 'Submit', steps: [{ kind: 'toast', message: 'Received' }] };
    intake.sections[0].children.push({
        id: 'cmp_form', type: 'form', props: { name: 'request' }, onSubmit: 'act_submit',
        children: [{ id: 'cmp_title', type: 'input_text', props: { name: 'title', label: 'Subject' } }],
    });
    const source = 'export default function Notes() { return <article>Private workspace</article> }';
    review.sections[0].children.push({ id: 'cmp_info', type: 'react_block', props: { block: { source } } });
    const def = canonicalizeAppDefinition(draft).def;
    await buildReactBlocks(def);
    assert.deepEqual(require('../validate').validateAppDefinition(def).errors, []);
    assert.ok((await writers.saveDefinition(app.id, OWNER, def)).ok);
    for (let attempt = 0; attempt < 2; attempt++) {
        const reopened = await apps.getStudioApp(app.id);
        const result = await publish(reopened);
        assert.equal(result.ok, true, JSON.stringify(result));
        const live = (await apps.getStudioApp(app.id)).publishedDefinition;
        const { block } = live.screens[1].sections[0].children[0].props;
        assert.equal(block.source, source);
        assert.ok(block.compiled && block.compiledFor);
        const form = buildPublicDefinition(live, resolvePublicSurface(live));
        assert.deepEqual(form.screens.map(s => s.id), [intake.id]);
        const node = form.screens[0].sections[0].children[0];
        assert.equal(node.type, 'form');
        assert.equal(node.children[0].props.name, 'title');
        assert.ok(form.actions[node.onSubmit]);
        assert.equal(JSON.stringify(form).includes('Private workspace'), false);
    }
});
