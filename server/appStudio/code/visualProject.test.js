'use strict';
/** Real compiler, real database and the assistant's actual edits. No outside service. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { emptyDefinition } = require('../componentSpecs');
const { canonicalizeAppDefinition } = require('../canonicalize');
const { validateAppDefinition } = require('../validate');
const { pgliteCodeStore } = require('./code.testkit.mts');
const { createVisualComponent, proposeProject, designRefusal } = require('./visualProject.mts');
const { inspectPlacement, changePlacement } = require('./visualAssistant.mts');
const { stampVisualSource, prepareVisualFiles } = require('./visualSource.mts');
const { visualParts, readVisualBundle } = require('../../shared/appDefinition/visualBundle.mts');
const { _setCodeStore } = require('../../stores/studioAppCode/index.mts');
const { codeBuildRefusal } = require('./publishGate.mts');
const { actionAccepts, acceptsShape, projectRouteParams } = require('../../shared/appDefinition/valueShape.mts');
const { syncVisualFiles } = require('../../stores/studioAppCode/visualRevision.mts');
const { treeHashOf } = require('../../stores/studioAppCode/codeStore.mts');
const { codeComponentEnvTypes } = require('./envTypes.mts');
const { canonCodeComponents } = require('./codeComponents.mts');

let kit;
before(async () => { kit = await pgliteCodeStore(); _setCodeStore(kit.store); });
after(async () => { _setCodeStore(null); await kit.close(); });

const context = (appId, def) => ({ appId, def, orgId: 'org_a', userId: 'u_owner', store: kit.store, dataModel: null });

async function adopt(ctx, previous, next = ctx.def) {
    return kit.transact(db => syncVisualFiles(db, { appId: ctx.appId, userId: ctx.userId, origin: 'ai' }, previous, next));
}

test('stamping keeps authored identities stable through a move, alias, barrel and optional list', () => {
    const file = 'components/Tag.tsx';
    const raw = 'export const Tag = () => <div>{values?.map(item => <button key={item.id}>Select</button>)}</div>';
    const marked = stampVisualSource(file, raw);
    assert.equal(stampVisualSource(file, marked), marked);
    const prepare = code => {
        const input = {
            'index.tsx': 'export { Tag as default } from "@/components";',
            'components/index.ts': 'export { Tag } from "./Tag";', [file]: code,
        };
        return prepareVisualFiles(input, { Tag: { entry: 'index.tsx', visual: true } });
    };
    const out = prepare(marked);
    assert.deepEqual(out.diagnostics, []);
    assert.match(out.files[file], /data-bf-row=\{item\}/);
    const describe = ({ catalog }) => visualParts(readVisualBundle(catalog).catalog, 'Tag');
    const [container, button] = describe(out);
    assert.equal(button.parent, container.id);
    assert.equal(button.repeated, true);
    assert.equal(describe(prepare(marked.replace('<div ', '<div className="next" ')))[1].id, button.id);
    assert.equal(prepare('export const Tag=()=> <div data-bf-part="part"><button data-bf-part="part"/></div>').diagnostics[0].code, 'BF3102');
});

test('repeated elements preserve the full record after sorting, destructuring or spreading results', async () => {
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_list','u_owner')");
    const ctx = context('app_list', emptyDefinition('List'));
    const created = await createVisualComponent(ctx, 'Intro', 'New area');
    ctx.def.code = created.pin;
    ctx.def.codeComponents = { Intro: created.declaration };
    await adopt(ctx, {});
    const text = `export default function Intro() {
        const rows = [{id:'b', name:'Beta', count:1}, {id:'a', name:'Alpha', count:3}];
        const byName = rows.slice().sort((a,b) => a.name.localeCompare(b.name));
        return <>
            {byName.map(({name: title}, index) => <button>{index + title}</button>)}
            {byName.flatMap(function (this: {prefix: string}, {name}) {
                return [<i>{this.prefix + name}</i>];
            }, {prefix:'@'})}
            {Array.from(byName, ({id}) => <strong>{id}</strong>)}
            {rows.map(item => <span>{item.name}</span>, <em>Outside</em>)}
        </>;
    }`;
    const valid = await proposeProject(ctx, [{ path: created.path, text, version: 1 }], 'ai');
    assert.equal(valid.ok, true, JSON.stringify(valid.build.diagnostics));
    const blob = await kit.store.getBlob(ctx.appId, valid.pin.bundle);
    const code = blob.toString('utf8');
    const parts = visualParts(readVisualBundle(code).catalog, 'Intro');
    assert.deepEqual(parts.filter(p => p.repeated).map(p => p.tag), ['button', 'i', 'strong', 'span']);
    const frame = { module: { exports: {} }, require: id => {
        assert.equal(id, 'react/jsx-runtime');
        return require('react/jsx-runtime');
    } };
    require('node:vm').runInNewContext(code, frame, { timeout: 1000 });
    const [buttons, labels, names, original] = frame.module.exports.Intro().props.children;
    assert.equal(buttons[0].props.children, '0Alpha');
    assert.equal(labels[1].props.children, '@Beta');
    for (const list of [buttons, labels, names]) {
        assert.equal(list[0].props['data-bf-row'].id, 'a');
        assert.equal(list[0].props['data-bf-row'].count, 3);
        assert.equal(list[0].props['data-bf-row'], original[1].props['data-bf-row']);
    }
    const persisted = stampVisualSource(created.path, text);
    assert.ok(!persisted.includes('data-bf-row'));
    assert.equal(stampVisualSource(created.path, persisted), persisted);
});

test('SDK fields through named, generic and namespace imports keep their part identifiers and pass Vite', async () => {
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_sdk','u_owner')");
    const ctx = context('app_sdk', emptyDefinition('SDK'));
    const created = await createVisualComponent(ctx, 'Intro', 'New area');
    ctx.def.code = created.pin;
    ctx.def.codeComponents = { Intro: created.declaration };
    await adopt(ctx, {});
    const text = `import {Button as Submit, VirtualTable} from '@beeflow/ui';
        import * as UI from '@beeflow/ui';
        export default function Intro() {
            return <>
                <UI.TextField label="Name" value="" onChange={() => {}}/>
                <Submit>Continue</Submit>
                <VirtualTable<{id:string}> rows={[]} columns={[]} />
            </>;
        }`;
    const valid = await proposeProject(ctx, [{ path: created.path, text, version: 1 }], 'ai');
    assert.equal(valid.ok, true, JSON.stringify(valid.build.diagnostics));
    const blob = await kit.store.getBlob(ctx.appId, valid.pin.bundle);
    const parts = visualParts(readVisualBundle(blob.toString('utf8')).catalog, 'Intro');
    assert.deepEqual(parts.map(p => p.tag), ['TextField', 'Button', 'VirtualTable']);
    assert.deepEqual(parts.map(p => p.text), ['Name', 'Continue', undefined]);
});

test('a shared layout is typechecked and its editable parts belong only to full project screens', async () => {
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_root','u_owner')");
    const ctx = context('app_root', emptyDefinition('Project'));
    const created = await createVisualComponent(ctx, 'Intro', 'New area');
    ctx.def.code = created.pin;
    ctx.def.codeComponents = { Intro: created.declaration };
    await adopt(ctx, {});
    const layout = text => proposeProject(ctx, [{ path: 'app/Root.tsx', text }], 'ai');
    const invalid = await layout('export default function Root({ screen }: { screen: number }) { return <aside>{screen}</aside> }');
    assert.equal(invalid.ok, false);
    assert.ok(invalid.build.diagnostics.some(d => d.file === 'app/Root.tsx'));
    const valid = await layout('export default function Root({ children }: { children: import("react").ReactNode }) { return <aside>{children}</aside> }');
    assert.equal(valid.ok, true, JSON.stringify(valid.build.diagnostics));
    const blob = await kit.store.getBlob(ctx.appId, valid.pin.bundle);
    const { catalog } = readVisualBundle(blob.toString('utf8'));
    assert.equal(catalog.entries.__bfRoot, 'app/Root.tsx');
    assert.ok(visualParts(catalog, 'Intro').some(p => p.tag === 'aside'));
    assert.ok(visualParts(catalog, 'Intro', false).every(p => p.tag !== 'aside'));
});

test('from blank, two placements keep local changes after a shared assistant edit and reject a broken replacement', async () => {
    const ctx = context('app_a', emptyDefinition('Untitled'));
    const created = await createVisualComponent(ctx, 'Intro', 'New area');
    assert.equal(created.ok, true, JSON.stringify(created));
    ctx.def.code = created.pin;
    ctx.def.codeComponents = { Intro: created.declaration };
    assert.deepEqual(await ctx.store.listFiles(ctx.appId), [], 'creation is staged until the editor saves');
    assert.equal(await adopt(ctx, {}), true);
    ctx.def.screens[0].sections[0].children = ['cmp_first', 'cmp_second'].map(id => ({
        id, type: 'code_component', props: { component: 'Intro', enabled: true },
    }));
    const first = await inspectPlacement(ctx, { nodeId: 'cmp_first' });
    const heading = first.parts.find(p => p.tag === 'h2');
    assert.equal(heading.text, 'New area');
    const { renderEditorContextNote, sanitizeEditorContext } = require('../../usecases/ai/appStudioBuilder/turnNotes');
    const focus = sanitizeEditorContext({ selectedNodeIds: ['cmp_first'], selectedPartId: heading.id });
    const hints = renderEditorContextNote(focus, { editableDef: ctx.def });
    assert.ok(hints.includes(JSON.stringify({ name: 'Intro', editPart: { nodeId: 'cmp_first', id: heading.id, scope: 'instance', op: 'patch' } })));
    assert.doesNotMatch(renderEditorContextNote(focus, {}), /app_code_component/);
    const edit = changes => changePlacement(ctx, 'Intro', { nodeId: 'cmp_first', id: heading.id, op: 'patch', ...changes });
    assert.equal((await edit({ patch: { text: 'Personal', color: '#110099' } })).error, undefined);
    assert.equal((await edit({ scope: 'shared', patch: { text: 'Common', fontSize: 24 } })).error, undefined);
    const check = async nodeId => (await inspectPlacement(ctx, { nodeId, partId: heading.id })).parts[0];
    assert.equal((await check('cmp_first')).local.text, 'Personal');
    assert.equal((await check('cmp_second')).shared.text, 'Common');
    assert.equal((await check('cmp_second')).local, undefined);
    assert.equal(ctx.def.code.build, created.pin.build);
    const added = await edit({ id: first.parts[0].id, op: 'add', tag: 'button', text: 'Run' });
    assert.ok(added.partId, added.error);
    assert.equal((await edit({ id: added.partId, op: 'patch', patch: { event: 'activate' } })).error, undefined);
    const saved = canonicalizeAppDefinition(ctx.def).def;
    assert.equal(saved.schemaVersion, 9);
    const verdict = validateAppDefinition(saved);
    assert.deepEqual(verdict.errors, []);
    const reopened = canonicalizeAppDefinition(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(reopened.def, saved);
    assert.equal(reopened.def.screens[0].sections[0].children[0].props.design[heading.id].text, 'Personal');
    assert.equal(reopened.def.codeComponents.Intro.design[heading.id].text, 'Common');
    const before = structuredClone(ctx.def);
    assert.ok((await edit({ id: added.partId, op: 'patch', patch: { event: 'unknown' } })).error);
    assert.deepEqual(ctx.def, before);
    const gate = () => codeBuildRefusal({ ...ctx, ownerId: 'u_owner', localeOf: async () => 'en' });
    assert.equal(await gate(), null);
    const previous = await kit.store.readFile('app_a', created.path);
    const replace = text => proposeProject(ctx, [{ path: created.path, text, version: 1 }], 'ai');
    const invalid = await replace(previous.text.replace('data-bf-part="heading"', 'data-bf-part="other"'));
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /lose edits/);
    const broken = await replace(previous.text.replace('return <', 'const bad: string = 1; return <'));
    assert.equal(broken.ok, false);
    assert.equal(broken.build.status, 'failed');
    assert.equal((await kit.store.readFile('app_a', created.path)).text, previous.text);
    assert.deepEqual(ctx.def, before);
    const valid = await replace(previous.text.replace('gap:12', 'gap:20'));
    assert.equal(valid.ok, true, JSON.stringify(valid.build.diagnostics));
    ctx.def.code = valid.pin;
    assert.equal(await adopt(ctx, before), true);
    assert.equal(await adopt(ctx, ctx.def, before), true);
    assert.equal((await kit.store.readFile('app_a', created.path)).text, previous.text);
    assert.equal(await adopt(ctx, before), true);
    assert.equal((await kit.store.readFile('app_a', created.path)).text, previous.text.replace('gap:12', 'gap:20'));
    assert.equal((await check('cmp_first')).local.text, 'Personal');
    assert.equal((await check('cmp_second')).shared.text, 'Common');
    assert.equal(await gate(), null);
    ctx.def.codeComponents.Intro.design.unknown = { text: 'lost' };
    assert.equal((await gate()).body.code, 'code.design_changed');
});

async function checkBoundButton(ctx) {
    const { def, dataModel, store, appId } = ctx;
    const blob = await store.getBlob(appId, def.code.bundle);
    const parts = visualParts(readVisualBundle(blob.toString('utf8')).catalog, 'Picker');
    const button = parts.find(p => p.tag === 'button').id;
    const edited = structuredClone(def);
    const binding = { field: 'item.owner', when: 'item.cost', event: 'choose', inputs: { id: { field: 'item.owner' } } };
    edited.codeComponents.Picker.design = { [button]: binding };
    const check = () => designRefusal(edited, appId, store, def.code.bundle, dataModel);
    assert.equal(await check(), null);
    binding.inputs.id.field = 'item.tags';
    assert.match(await check(), /Picker/);
    binding.inputs.id.field = 'props.term';
    assert.equal(await check(), null);
    binding.when = 'item.retired';
    assert.match(await check(), /item\.retired/);
    binding.when = 'item.id';
    const renamed = structuredClone(dataModel);
    renamed.tables[0].fields[0].key = 'new_owner';
    assert.match(await designRefusal(edited, appId, store, def.code.bundle, renamed), /item\.owner/);
    binding.field = 'props.term.name';
    assert.match(await check(), /props\.term\.name/);
}

test('only the winning multi-file tree is adopted. Failed and stale proposals do not write files', async () => {
    const def = emptyDefinition('New app');
    const ctx = context('app_b', def);
    const errors = [];
    def.codeComponents = canonCodeComponents({
        Picker: {
            visual: true, props: { term: { type: 'string' } },
            events: { choose: { inputShape: { fields: { id: 'string' } }, resultShape: { type: 'number' } } },
            queries: { list: { params: { count: 'number' }, shape: { table: 'tbl_items' } } },
            vars: { filter: { type: 'string', write: true }, total: { type: 'number' } },
            routeParams: { page: 'number' }, targets: { detail: { params: { id: 'string' } } },
        },
    }, (...args) => errors.push(args));
    assert.deepEqual(errors, []);
    ctx.dataModel = { tables: [{ id: 'tbl_items', key: 'items', fields: [
        { key: 'owner', type: 'relation', relation: { many: false } },
        { key: 'tags', type: 'relation', relation: { many: true } },
        { key: 'cost', type: 'number', access: { read: ['finance'] } },
    ] }] };
    const entry = 'components/Picker/index.tsx';
    const source = [
        "import { useStudio } from '@beeflow/app'",
        "import { label } from '@/lib/label'",
        "import './theme.css'",
        'export default function Picker({term}: PickerProps) {',
        '    const app = useStudio("Picker");',
        '    const [filter, setFilter] = app.useVariable("filter");',
        '    const route = app.useRoute();',
        '    const result = app.useQuery("list", {count:route.page ?? 2})',
        '    const pick = async (id: string) => {',
        '        const reply = await app.emit("choose", {id});',
        '        if (reply.ok) setFilter(reply.result?.toFixed() ?? "");',
        '        app.navigate("detail", {id});',
        '    };',
        '    return <section>{result.rows.map(row => <button key={row.id} type="button" onClick={()=>void pick(row.id)}>',
        '        {label(row.owner?.toUpperCase(), row.tags?.join(", "), row.cost?.toFixed(), filter ?? term)}',
        '    </button>)}</section>;',
        '}',
    ].join('\n');
    const helpers = [
        { path: 'lib/label.ts', text: 'export const label = (...values:(string|undefined)[]) => values.join(" ")' },
        { path: 'components/Picker/theme.css', text: 'section { display:grid; }' },
    ];
    const proposal = text => proposeProject(ctx, [{ path: entry, text }, ...helpers], 'ai');
    const wrong = await proposal(source.replace('count:route.page ?? 2', 'count:"2"').replace('app.navigate("detail", {id})', 'app.navigate("detail", {id: 20})')
        .replace('app.emit("choose", {id})', 'app.emit("choose", {id: false})').replace('useVariable("filter")', 'useVariable("total")'));
    assert.equal(wrong.ok, false);
    assert.ok(wrong.build.diagnostics.length >= 4, JSON.stringify(wrong.build));
    assert.equal((await ctx.store.listFiles(ctx.appId)).length, 0);
    const okay = await proposal(source);
    assert.equal(okay.ok, true, JSON.stringify(okay));
    assert.equal(okay.files.length, 3);
    def.code = okay.pin;
    await checkBoundButton(ctx);
    assert.equal(await adopt(ctx, {}), true);
    const before = treeHashOf(okay.files);
    const race = await Promise.all(['one', 'two'].map(value => {
        const changed = helpers.map(file => ({ ...file, version: 1, text: file.text + ' /*' + value + '*/' }));
        return proposeProject(ctx, changed, 'ai');
    }));
    assert.equal(race.filter(r => r.ok).length, 2, JSON.stringify(race));
    assert.equal(treeHashOf(await ctx.store.listFiles('app_b')), before, 'neither proposal overwrites editable files');
    const winners = await Promise.all(race.map(r => adopt(ctx, def, { ...def, code: r.pin })));
    assert.equal(winners.filter(Boolean).length, 1);
    const adopted = await ctx.store.listFiles('app_b');
    assert.notEqual(treeHashOf(adopted), before);
    const texts = await Promise.all(helpers.map(file => ctx.store.readFile('app_b', file.path)));
    assert.equal(texts[0].text.endsWith('one*/'), texts[1].text.endsWith('one*/'));
    const winner = { ...def, code: race[winners.indexOf(true)].pin };
    assert.equal(await adopt(ctx, winner, {}), true, 'undo to blank');
    assert.deepEqual(await ctx.store.listFiles('app_b'), []);
    assert.equal(await adopt(ctx, {}, winner), true, 'redo the same source revision');
    assert.deepEqual(treeHashOf(await ctx.store.listFiles('app_b')), treeHashOf(adopted));
    await assert.rejects(kit.transact(async db => {
        assert.equal(await syncVisualFiles(db, { appId: ctx.appId, userId: ctx.userId, origin:'person' }, winner, def), true);
        throw new Error('definition save failed');
    }), /definition save failed/);
    assert.equal(treeHashOf(await ctx.store.listFiles('app_b')), treeHashOf(adopted));
    assert.ok(await designRefusal(def, 'app_a', ctx.store, okay.pin.bundle));
    assert.match(codeComponentEnvTypes({ components: def.codeComponents, dataModel: ctx.dataModel }), /cost\?: number \| null/);
});

test('an automatic rebuild can fail without losing the last drawable revision or publishing it as current', async () => {
    const { buildAndPin, pruneAppCode } = require('./codeTree.mts');
    const ctx = context('app_recover', emptyDefinition('New app'));
    await kit.query('INSERT INTO studio_apps (id, user_id) VALUES ($1, $2)', [ctx.appId, ctx.userId]);
    const created = await createVisualComponent(ctx, 'Intro', 'Current');
    assert.ok(created.ok);
    ctx.def.code = created.pin;
    ctx.def.codeComponents = { Intro: created.declaration };
    ctx.def.screens[0].sections[0].children = [{ id: 'cmp_a', type: 'code_component', props: { component: 'Intro' } }];
    assert.equal(await adopt(ctx, {}), true);
    const original = structuredClone(ctx.def);
    const gate = () => codeBuildRefusal({ ...ctx, ownerId: ctx.userId, localeOf: async () => 'en' });
    ctx.def.codeComponents.Intro.entry = 'components/missing.tsx';
    const failure = await buildAndPin(ctx);
    assert.equal(failure.status, 'failed');
    assert.deepEqual(ctx.def.code, original.code);
    assert.equal((await ctx.store.getBuild(ctx.appId, failure.buildId)).status, 'failed');
    assert.equal((await gate()).body.code, 'code.build_stale');
    await kit.query("UPDATE studio_app_code_builds SET created_at=NOW()-INTERVAL '1 day' WHERE app_id=$1", [ctx.appId]);
    await pruneAppCode(ctx.appId, { builds: [], trees: [], history: true }, ctx.store);
    assert.ok(await ctx.store.getBlob(ctx.appId, original.code.bundle));
    ctx.def = original;
    const recovery = await buildAndPin(ctx);
    assert.equal(recovery.cached, true);
    assert.equal(await gate(), null);
});

test('typed actions and routes accept only declared fields, including direct submissions', () => {
    const def = { actions: { apply: { inputShape: { fields: { id: 'string', amount: 'number' } } } } };
    assert.equal(actionAccepts(def, 'apply', { id: 'x', amount: 10 }), true);
    assert.equal(actionAccepts(def, 'apply', { id: 'x', amount: '10' }), false);
    assert.equal(actionAccepts(def, 'apply', { id: 'x', amount: 10, extra: true }), false);
    assert.equal(acceptsShape({ type: 'number' }, Infinity), false);
    assert.deepEqual(projectRouteParams({ id: 'string' }, { id: 'a', other: 'b' }), { id: 'a' });
});

test('visual action arguments support typed constants and current fields only, including after a schema change', () => {
    const { inputContract, mappedInput, inputsMatch, validInputs } = require('../../shared/appDefinition/visualInputs.mts');
    const decl = { events: { choose: { inputShape: { type: 'number' } } }, targets: { detail: { params: { key: 'string' } } } };
    const click = { event: 'choose', inputs: { value: { fixed: 0 } } };
    assert.equal(validInputs(click.inputs), true);
    assert.equal(inputsMatch(decl, click), true);
    assert.equal(mappedInput(inputContract(decl, click), click.inputs, {}, {}), 0);
    assert.equal(inputsMatch(decl, { ...click, inputs: { value: { fixed: false } } }), false);
    assert.equal(inputsMatch(decl, { target: 'detail', inputs: { key: { field: 'item.key' } } }), true);
    assert.equal(inputsMatch(decl, { target: 'detail', inputs: { key: { field: 'props.removed' } } }), false);
    assert.equal(inputsMatch(decl, { target: 'detail', inputs: { gone: { field: 'item.key' } } }), false);
    const broken = [{ field: 'item.toString' }, { field: 'scope.viewer.id' }, { field: 'props' }, { fixed: {} }, { fixed: null }, { fixed: 'a', field: 'item.key' }];
    for (const value of broken) assert.equal(validInputs({ value }), false);
});

test('two nested uses, a hidden branch and a list instance have independent persistent identities across modules', async () => {
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_twins','u_owner')");
    const ctx = context('app_twins', emptyDefinition('Nested'));
    const created = await createVisualComponent(ctx, 'Intro', 'New area');
    ctx.def.code = created.pin;
    ctx.def.codeComponents = { Intro: created.declaration };
    await adopt(ctx, {});
    const entry = stampVisualSource(created.path, `import { Badge as Item } from "@/parts/Badge";
        const Nested = () => <article><Item /></article>;
        export default function Intro() {
            const visible = false;
            return <main><Nested/><Nested/>{visible && <Item/>}{[{id:'abc'}].map(r => <Item key={r.id}/>)}</main>
        }`);
    const leaf = "export function Badge(){ return <button>Review</button> }";
    assert.equal(stampVisualSource(created.path, entry), entry);
    const valid = await proposeProject(ctx, [
        { path: created.path, text: entry, version: 1 }, { path: 'parts/Badge.tsx', text: leaf, version: 0 },
    ], 'ai');
    assert.equal(valid.ok, true, JSON.stringify(valid.build.diagnostics));
    const blob = await kit.store.getBlob(ctx.appId, valid.pin.bundle);
    const { catalog, js } = readVisualBundle(blob.toString('utf8'));
    const parts = visualParts(catalog, 'Intro');
    const buttons = parts.filter(p => p.tag === 'button');
    assert.equal(buttons.length, 4);
    assert.equal(new Set(buttons.map(p => p.id)).size, 4);
    assert.equal(new Set(buttons.map(p => p.source)).size, 1);
    assert.equal(buttons[3].repeated, true);
    assert.equal(buttons[0].parent, parts.find(p => p.tag === 'article').id);
    assert.notEqual(buttons[0].parent, buttons[1].parent);
    assert.ok(js.includes(buttons[0].source));
    assert.deepEqual(require('../../shared/appDefinition/visualDesign.mts').designProblems(parts, { [buttons[1].id]: { text: 'Change one' } }), []);
});
