'use strict';
/**
 * The code tree in use: the AI tools (./codeTools.mts) that write a component of three files and
 * fix its type errors, the switch that turns them off, turning a react_block into a code
 * component, the byte budget, the part that travels with a template or a Solution, a version
 * restore that draws without a build, the prune that keeps what a saved version pins, and the
 * publish gate under both kinds of publish. The store on PGlite.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/codeTree.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const tools = require('./codeTools.mts');
const { _setCodeStore } = require('../../stores/studioAppCode/index.mts');
const { _setOrgStore } = require('../featureSwitch.mts');
const { frameCodeRefusal } = require('../codePolicy.mts');
const { buildAppCode, expectedBuildId, pinOf, trialTypecheck } = require('./buildWorker.mts');
const { writeCodeFile, restorePinnedTree, pruneAppCode, sanitizeCodePart, installCodePart } = require('./codeTree.mts');
const { codeBuildRefusal } = require('./publishGate.mts');
const { setAppAudience } = require('../appAudience');
const { toolchain } = require('./typecheck.mts');
const { timelineApp, ORDERS_MODEL, TIMELINE_FILES, pgliteCodeStore } = require('./code.testkit.mts');

const haveTsc = !('error' in toolchain());
const needsTsc = { skip: !haveTsc && 'TypeScript 7 is not installed' };
const ENTRY = 'components/OrderTimeline/index.tsx';
const ENV = { STUDIO_APP_CODE_ENABLED: '1', STUDIO_APP_CODE_COMPONENTS_ENABLED: '1' };
const saved = {};
let kit;

before(async () => {
    kit = await pgliteCodeStore();
    _setCodeStore(kit.store);
    _setOrgStore({ read: async () => ({}), write: async () => {} });
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
});
after(async () => {
    _setCodeStore(null);
    _setOrgStore();
    for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    await kit.close();
});

const wrapFor = (appId, def) => ({ def, appId, orgId: 'org_a', userId: 'u_owner', dataModel: ORDERS_MODEL });
const english = async () => 'en';
const gate = (appId, def, extra = {}) => codeBuildRefusal({ appId, ownerId: 'u_owner', def, dataModel: ORDERS_MODEL, store: kit.store, localeOf: english, ...extra });

test('the AI builds a component of three files and fixes its type errors through the tools', needsTsc, async () => {
    const wrap = wrapFor('app_a', timelineApp());
    for (const path of ['components/OrderTimeline/Row.tsx', 'lib/sum.ts']) {
        assert.equal((await tools.writeCode(wrap, { path, text: TIMELINE_FILES[path] })).error, undefined);
    }
    const broken = TIMELINE_FILES[ENTRY].replace('r.amount ?? 0', 'r.amonut ?? 0');
    const red = await tools.writeCode(wrap, { path: ENTRY, text: broken });
    assert.equal(red.build.status, 'failed');
    const first = red.build.diagnostics[0];
    assert.deepEqual([first.file, first.code], [ENTRY, 'TS2551'], JSON.stringify(red.build.diagnostics));
    assert.ok(red._fixHint, 'a red build says what to do next');
    assert.equal(wrap.def.code.build, red.build.buildId, 'the red build is pinned, so the gate sees it');
    assert.equal((await gate('app_a', wrap.def)).body.code, 'code.build_failed');

    const read = await tools.readCode(wrap, { path: ENTRY });
    assert.match(read.text, /^1\| import \{ Row \}/);
    const green = await tools.editCode(wrap, { path: ENTRY, version: read.version, edits: [{ find: 'r.amonut', replace: 'r.amount' }] });
    assert.equal(green.build.status, 'ok', JSON.stringify(green.build.diagnostics));
    assert.equal(await gate('app_a', wrap.def), null, 'a green, current build goes live');
    const listed = await tools.listCode(wrap, {});
    assert.deepEqual(listed.files.map((f) => f.path), ['components/OrderTimeline/Row.tsx', ENTRY, 'lib/sum.ts']);
    assert.equal(listed.build.status, 'ok');
    assert.match((await tools.componentTypes(wrap, { component: 'OrderTimeline' })).types, /interface OrderTimelineProps/);
    // An edit on a version that is not there any more changes nothing.
    assert.match((await tools.editCode(wrap, { path: ENTRY, version: read.version, edits: [{ find: 'Row', replace: 'Row' }] })).error, /version/);
});

test('a data-model save that renames a used field shows the type error first; one that leaves the types alone checks nothing', needsTsc, async () => {
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_m', 'u_owner')");
    await kit.writeAll('app_m', TIMELINE_FILES);
    const def = timelineApp();
    def.codeComponents.OrderTimeline.props.orders.shape = { table: 'tbl_orders' };
    def.code = pinOf(await buildAppCode({ appId: 'app_m', orgId: 'org_a', def, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store }));
    assert.ok(def.code.bundle, 'the code builds green against the table');
    assert.deepEqual(await trialTypecheck({ appId: 'app_m', def, dataModel: ORDERS_MODEL, store: kit.store }), { changed: false, ok: true, diagnostics: [] });
    const renamed = structuredClone(ORDERS_MODEL);
    renamed.tables[0].fields[2].key = 'total';
    const trial = await trialTypecheck({ appId: 'app_m', def, dataModel: renamed, store: kit.store });
    assert.equal(trial.changed, true);
    assert.equal(trial.ok, false);
    assert.ok(trial.diagnostics.some((d) => d.file.startsWith('components/OrderTimeline/') && d.code.startsWith('TS') && /amount/.test(d.message)), JSON.stringify(trial.diagnostics));
});

test('with code components off the code tools refuse with a sentence and the react_block keeps working', async () => {
    process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '0';
    try {
        const out = await tools.writeCode(wrapFor('app_a', timelineApp()), { path: ENTRY, text: 'x' });
        assert.match(out.error, /STUDIO_APP_CODE_COMPONENTS_ENABLED/);
        assert.equal(await frameCodeRefusal('org_a'), null, 'code in the frame (the react_block) stays on');
    } finally {
        process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
    }
    assert.match((await tools.listCode({ def: timelineApp(), orgId: 'org_a', userId: 'u_owner' }, {})).error, /not saved yet/);
});

test('app_code_promote_block turns a react_block into a code component with the same values and wiring', needsTsc, async () => {
    const def = timelineApp();
    def.screens[0].sections[0].children.push({
        id: 'cmp_block1', type: 'react_block', style: { span: 12 }, visible: true,
        props: { block: { source: 'export default function Block({ title }: { title?: string }) { return <h2>{title}</h2>; }\n', inputs: { title: { kind: 'static', value: 'Hello' } }, events: { approve: 'act_approve1' } } },
    });
    const wrap = wrapFor('app_b', def);
    const out = await tools.promoteBlock(wrap, { nodeId: 'cmp_block1', name: 'Greeting' });
    assert.equal(out.error, undefined, JSON.stringify(out));
    const node = wrap.def.screens[0].sections[0].children.find((n) => n.id === 'cmp_block1');
    assert.equal(node.type, 'code_component');
    assert.deepEqual([node.props.component, node.props.events], ['Greeting', { approve: 'act_approve1' }]);
    assert.deepEqual(wrap.def.codeComponents.Greeting.props.title, { type: 'string' });
    assert.ok(await kit.store.readFile('app_b', 'components/Greeting/index.tsx'));
});

test('STUDIO_APP_CODE_BYTES holds the tree of one app, 0 = unlimited', async () => {
    const ctx = { appId: 'app_b', orgId: 'org_a', userId: 'u_owner', def: {}, store: kit.store };
    process.env.STUDIO_APP_CODE_BYTES = '10';
    try {
        const out = await writeCodeFile(ctx, 'lib/big.ts', 'x'.repeat(11), { origin: 'ai' });
        assert.match(out.error, /STUDIO_APP_CODE_BYTES/);
        process.env.STUDIO_APP_CODE_BYTES = '0';
        assert.equal((await writeCodeFile(ctx, 'lib/big.ts', 'x'.repeat(11), { origin: 'ai' })).ok, true);
        await kit.store.deleteFile('app_b', 'lib/big.ts');
    } finally {
        delete process.env.STUDIO_APP_CODE_BYTES;
    }
});

test('a restored version draws without a rebuild; a build a saved version pins survives the prune', needsTsc, async () => {
    const wrap = wrapFor('app_a', timelineApp());
    await tools.buildCode(wrap, {});
    const v1 = structuredClone(wrap.def);
    assert.equal(await gate('app_a', v1), null);
    await kit.query("INSERT INTO studio_app_versions (id, app_id, definition) VALUES ('ver_1', 'app_a', $1::jsonb)", [JSON.stringify(v1)]);

    const changed = await tools.writeCode(wrap, { path: 'lib/sum.ts', text: `${TIMELINE_FILES['lib/sum.ts']}export const one = 1;\n` });
    assert.equal(changed.build.status, 'ok');
    await kit.query("UPDATE studio_apps SET definition = $1::jsonb WHERE id = 'app_a'", [JSON.stringify(wrap.def)]);
    // A build nothing pins any more: gone after the prune; the version's build stays.
    const orphan = await buildAppCode({ appId: 'app_a', orgId: 'org_a', def: { ...wrap.def, codeComponents: {} }, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store });
    await pruneAppCode('app_a', undefined, kit.store);
    assert.equal(await kit.store.getBuild('app_a', orphan.buildId), null);
    assert.ok(await kit.store.getBuild('app_a', v1.code.build), 'the build of the saved version is kept');

    assert.equal(await restorePinnedTree('app_a', v1, 'u_owner', kit.store), true);
    assert.equal((await kit.store.readFile('app_a', 'lib/sum.ts')).text, TIMELINE_FILES['lib/sum.ts'], 'the working tree is the version\'s');
    assert.equal(expectedBuildId(v1, ORDERS_MODEL), v1.code.build);
    assert.equal(await gate('app_a', v1), null, 'the restored version is green and current');
    const again = await buildAppCode({ appId: 'app_a', orgId: 'org_a', def: v1, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store });
    assert.deepEqual([again.buildId, again.cached], [v1.code.build, true], 'nothing is built again');
});

test('a red, stale or missing build blocks publishing under every policy', needsTsc, async () => {
    const def = timelineApp();
    assert.equal((await gate('app_a', def)).body.code, 'code.not_built');
    const wrap = wrapFor('app_a', timelineApp());
    await tools.buildCode(wrap, {});
    const stale = { ...wrap.def, codeComponents: { OrderTimeline: { ...wrap.def.codeComponents.OrderTimeline, label: 'Renamed' } } };
    assert.equal((await gate('app_a', stale)).body.code, 'code.build_stale');

    const calls = [];
    const deps = (managed) => ({
        store: { managedInfoOfApp: async () => (managed ? { projectId: 'p1' } : null), setStudioAppPublished: async () => { calls.push('published'); return true; }, setStudioAppAudience: async () => { calls.push('audience'); return true; } },
        userStore: { getUser: async () => ({ organizationId: 'org_a' }), getAllGroups: async () => [] },
        validateSharedGroupsForOrg: async () => [],
        audit: { auditPublishChange: async () => {} },
        codeGate: (input) => codeBuildRefusal({ ...input, dataModel: ORDERS_MODEL, store: kit.store, localeOf: english }),
    });
    const app = { id: 'app_a', userId: 'u_owner', organizationId: 'org_a', definitionVersion: 3, publishedDefinition: stale };
    const ordinary = await setAppAudience({ app, publishing: true, actorId: 'u_owner', validateDraft: async () => ({ ok: true, def: stale }), deps: deps(false) });
    const stage = await setAppAudience({ app, publishing: true, actorId: 'u_owner', deps: deps(true) });
    assert.deepEqual([ordinary.status, ordinary.body.code, stage.status, stage.body.code], [409, 'code.build_stale', 409, 'code.build_stale']);
    assert.deepEqual(calls, [], 'nothing was published');
    const ok = await setAppAudience({ app, publishing: true, actorId: 'u_owner', validateDraft: async () => ({ ok: true, def: wrap.def }), deps: deps(false) });
    assert.equal(ok.ok, true);
});

test('the code part: a file is a claim, and an install writes the tree, builds it and pins the build', needsTsc, async () => {
    const files = Object.entries(TIMELINE_FILES).map(([path, text]) => ({ path, text }));
    const { items, warnings } = sanitizeCodePart([...files, { path: '../x.ts', text: '' }, { path: 'a.sh', text: '' }, 'no']);
    assert.deepEqual(items, files);
    assert.equal(warnings.length, 3);
    await kit.store.writeFile({ orgId: 'org_a', appId: 'app_b', path: 'lib/stale.ts', text: 'export {};\n', userId: 'u_owner', origin: 'ai' });
    let stored = null;
    const apps = {
        getStudioApp: async () => ({ id: 'app_b', userId: 'u_owner', organizationId: 'org_a', definitionVersion: 1, definition: timelineApp() }),
        saveDefinition: async (_id, _owner, def) => { stored = def; return { ok: true }; },
    };
    const out = await installCodePart('app_b', items, 'u_owner', { store: kit.store, apps, data: { getDataModel: async () => ({ model: ORDERS_MODEL }) }, gate: async () => null });
    assert.deepEqual(out, { added: 3, warnings: [] });
    assert.equal(await kit.store.readFile('app_b', 'lib/stale.ts'), null, 'the incoming tree replaces the working tree');
    assert.ok(stored && stored.code.build, 'the new build is pinned in the app');
    assert.equal(await gate('app_b', stored), null);
});

test('an install keeps the files but builds nothing while code components are off or the build budget is spent', async () => {
    const files = Object.entries(TIMELINE_FILES).map(([path, text]) => ({ path, text }));
    let saved = 0;
    const apps = {
        getStudioApp: async () => ({ id: 'app_b', userId: 'u_owner', organizationId: 'org_a', definitionVersion: 1, definition: timelineApp() }),
        saveDefinition: async () => { saved += 1; return { ok: true }; },
    };
    const asked = [];
    for (const why of ['Code components are off here.', 'You built a lot just now; try again in a minute.']) {
        const builds = kit.store.getBuild;
        let built = 0;
        kit.store.getBuild = async (...a) => { built += 1; return builds.apply(kit.store, a); };
        try {
            const out = await installCodePart('app_b', files, 'u_owner', { store: kit.store, apps, data: { getDataModel: async () => ({ model: ORDERS_MODEL }) }, gate: async (orgId, userId) => { asked.push([orgId, userId]); return why; } });
            assert.deepEqual(out, { added: files.length, warnings: [`The code was installed but not built: ${why}`] });
        } finally {
            kit.store.getBuild = builds;
        }
        assert.equal(built, 0, 'no build was looked up or made');
        assert.ok(await kit.store.readFile('app_b', files[0].path), 'the files are kept');
    }
    assert.equal(saved, 0, 'nothing pinned');
    assert.deepEqual(asked, [['org_a', 'u_owner'], ['org_a', 'u_owner']], 'the switch of the app\'s organisation and the budget of the person who installs');
});

test('a definition save keeps only the bundle of the build it pins, and a refusal to publish carries its sentence as a key', needsTsc, async () => {
    const { buildDefinitionCode } = require('./definitionBuild.mts');
    const wrap = wrapFor('app_b', timelineApp());
    await tools.buildCode(wrap, {});
    const green = wrap.def.code.bundle;
    assert.ok(green, 'a green build pins its bundle');
    await kit.store.writeFile({ orgId: 'org_a', appId: 'app_b', path: 'lib/sum.ts', text: 'export const total: number = "x";\n', userId: 'u', origin: 'person' });
    const red = await buildAppCode({ appId: 'app_b', orgId: 'org_a', def: wrap.def, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store });
    assert.equal(red.status, 'failed');
    // A draft that names the red build but still carries the bundle of the green one before it.
    const def = { ...wrap.def, code: { ...pinOf(red), bundle: green } };
    await buildDefinitionCode(def, { appId: 'app_b', userId: 'u_owner', dataModel: ORDERS_MODEL });
    assert.equal(def.code.build, red.buildId);
    assert.equal(def.code.bundle, undefined, 'a red build has no artifact to draw');

    const refused = await gate('app_b', def);
    assert.deepEqual([refused.body.code, refused.body.msgs], ['code.build_failed', [{ key: 'studio_code.publish_build_failed' }]]);
    assert.deepEqual((await gate('app_b', timelineApp())).body.msgs, [{ key: 'studio_code.publish_not_built' }]);
});

test('a refusal to publish says its sentence in the owner\'s language; English when that is unknown or the lookup fails', async () => {
    const dutch = { localeOf: async () => 'nl', translate: async (locale, key) => (locale === 'nl' && key === 'studio_code.publish_not_built' ? 'De code is nog niet gebouwd.' : key) };
    const said = await gate('app_c', timelineApp(), dutch);
    assert.deepEqual([said.body.error, said.body.msgs], ['De code is nog niet gebouwd.', [{ key: 'studio_code.publish_not_built' }]]);
    const failing = await gate('app_c', timelineApp(), { localeOf: async () => { throw new Error('no store'); } });
    assert.match(failing.body.error, /has not been built yet/);
    const unknown = await gate('app_c', timelineApp(), { localeOf: async () => 'nl', translate: async (_l, key) => key });
    assert.match(unknown.body.error, /has not been built yet/, 'a key without a sentence is never shown');
});

test('a code path with a space is refused with a sentence that says so', () => {
    const { codeFileProblem } = require('./codeTree.mts');
    assert.match(codeFileProblem('Mijn Component.tsx', ''), /no spaces/);
    assert.match(codeFileProblem('components/A b/index.tsx', ''), /no spaces/);
    assert.equal(codeFileProblem('components/MyComponent/index.tsx', ''), null);
});

test('a refused code file names the rule it broke, so the screen can say which', () => {
    const { codeFileRefusal } = require('./codeTree.mts');
    assert.deepEqual(['../x.ts', 'notes.txt', 'Mijn Component.tsx', 'components/__check.ts', 'components/A/index.tsx'].map((p) => codeFileRefusal(p, '')?.reason ?? null),
        ['path', 'extension', 'spaces', 'reserved', null]);
});

test('library pins that arrive with an import name this organisation\'s own releases only: a missing one is said and nothing is built', async () => {
    const hash = `sha256:${'7'.repeat(64)}`;
    await kit.libraries.create({ orgId: 'org_other', name: 'finance', title: '', userId: 'u' });
    const lib = await kit.libraries.getByName('org_other', 'finance');
    await kit.libraries.saveFiles({ orgId: 'org_other', id: lib.id, files: { 'index.ts': 'export const a = 1;\n' }, userId: 'u' });
    const foreign = (await kit.libraries.publish({ orgId: 'org_other', id: lib.id, note: '', userId: 'u' })).release.releaseHash;
    const files = Object.entries(TIMELINE_FILES).map(([path, text]) => ({ path, text }));
    for (const pin of [hash, foreign]) {
        const def = timelineApp();
        def.code = { libraries: { finance: pin } };
        let saved = 0;
        const apps = { getStudioApp: async () => ({ id: 'app_b', userId: 'u_owner', organizationId: 'org_a', definitionVersion: 1, definition: def }), saveDefinition: async () => { saved += 1; return { ok: true }; } };
        const builds = kit.store.getBuild;
        let looked = 0;
        kit.store.getBuild = async (...a) => { looked += 1; return builds.apply(kit.store, a); };
        try {
            const out = await installCodePart('app_b', files, 'u_owner', { store: kit.store, libraryStore: kit.libraries, apps, data: { getDataModel: async () => ({ model: ORDERS_MODEL }) }, gate: async () => null });
            assert.equal(out.added, files.length);
            assert.match(out.warnings[0], /not built: it uses the libraries finance, and this organisation has no such release/);
        } finally { kit.store.getBuild = builds; }
        assert.equal(looked, 0, 'no build was made, and no library of another organisation was read for one');
        assert.equal(saved, 0);
    }
});

test('from blank to a custom data-backed screen through the builder, in a single build', needsTsc, async () => {
    const { applyToolCall } = require('../builderTools');
    const { emptyDefinition } = require('../componentSpecs');
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_first', 'u_owner')");
    const wrap = wrapFor('app_first', emptyDefinition('Orders'));
    const call = (name, args) => applyToolCall(name, args, wrap);
    const component = 'OrderDesk';
    const setup = {
        name: component, label: 'Order desk',
        props: { orders: { type: 'binding', shape: { table: 'tbl_orders' } } },
        events: { open: {} },
        queries: { find: { params: { q: 'string' }, shape: { table: 'tbl_orders' } } },
        source: [
            'export default function OrderDesk({orders, emit}: OrderDeskProps) {',
            '    return <main><h1>Review</h1>{orders?.map(o =>',
            '        <button key={o.id} onClick={() => void emit("open", {id:o.id})}>{o.name}</button>)}</main>;',
            '}',
        ].join('\n'),
    };
    const made = await call('app_code_component', setup);
    assert.equal(made.error, undefined);
    assert.equal(made.build.status, 'ok', JSON.stringify(made.build.diagnostics));
    assert.deepEqual(made.schema.queries, setup.queries);
    const home = wrap.def.homeScreenId;
    const screen = { screenId: home, component, name: 'Orders', values: { orders: { kind: 'records', tableId: 'tbl_orders' } } };
    const unwired = await call('app_code_screen', { ...screen, events: { open: 'act_missing' } });
    assert.match(unwired.error, /act_missing/);
    const toast = await call('app_set_action', { action: { kind: 'sequence', steps: [{ kind: 'toast', message: 'Selected' }] } });
    assert.ok(toast.actionId, toast.error);
    const wired = await call('app_code_screen', { ...screen, events: { open: toast.actionId } });
    assert.equal(wired.screenId, home, wired.error);
    assert.equal(wrap.def.screens.length, 1);
    assert.equal(wrap.def.code.build, made.build.buildId);
    assert.deepEqual(require('../validate').validateAppDefinition(wrap.def, { dataModel: ORDERS_MODEL }).errors, []);
    assert.equal(await gate('app_first', wrap.def), null);
    assert.equal(await kit.store.readFile('app_first', made.path), null, 'the tool only staged the revision');
    const { syncVisualFiles } = require('../../stores/studioAppCode/visualRevision.mts');
    const revision = { appId: 'app_first', userId: 'u_owner', origin: 'ai' };
    assert.equal(await kit.transact(db => syncVisualFiles(db, revision, {}, wrap.def)), true);
    const saved = (await kit.store.readFile('app_first', made.path)).text;
    assert.equal(made.schema.visual, true);
    assert.match(saved, /data-bf-part=/);
    const changed = await call('app_code_component', { ...setup, source: 'export default function X() { return null; }' });
    assert.match(changed.error, /already declared/);
    assert.equal((await kit.store.readFile('app_first', made.path)).text, saved);
    const broken = await call('app_code_component', { name: 'Broken', props: { bad: { type: 'other' } }, source: setup.source });
    assert.match(broken.error, /schema/);
    assert.equal((await kit.store.listFiles('app_first')).length, 1);
});

test('before placement, assistant writes stay modular and manual files can be maintained incrementally', async () => {
    const ctx = { appId: 'app_b', orgId: 'org_a', userId: 'u_owner', def: {}, store: kit.store };
    const path = 'lib/validation.ts';
    const long = '// step\n'.repeat(240) + 'export const check = () => true';
    const write = (text, origin) => writeCodeFile(ctx, path, text, { origin });
    assert.equal((await write(long, 'ai')).reason, 'structure');
    assert.equal(await kit.store.readFile('app_b', path), null);
    try {
        assert.equal((await write(long, 'person')).ok, true);
        const smaller = long.slice(16);
        assert.equal((await write(smaller, 'ai')).ok, true);
        const changed = await kit.store.readFile('app_b', path);
        assert.equal(changed.text, smaller);
        assert.equal((await write(long, 'ai')).reason, 'structure');
        assert.deepEqual(await kit.store.readFile('app_b', path), changed);
    } finally {
        await kit.store.deleteFile('app_b', path);
    }
});
