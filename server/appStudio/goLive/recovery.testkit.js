// @typecheck
/** A synthetic editable project, its retained source checks and a local runtime probe. */
const assert = require('node:assert/strict');
const { canonicalizeAppDefinition } = require('../canonicalize');

const PANEL = 'src/Panel.tsx';
const STYLE = 'src/panel.module.css';
const DATA = 'src/label.json';
const SOURCE = `import { tag } from '@org/display';
import label from './label.json';
import css from '@/src/panel.module.css';
import icon from './logo.svg';
export default function Panel() {
    return <article data-bf-part="box" className={css.wrap}><h2 data-bf-part="heading">Inbox</h2><img data-bf-part="icon" src={icon} alt=""/><span data-bf-part="tag">{tag(label.title)}</span></article>;
}`;

function headingIn(raw) {
    const { readVisualBundle, visualParts } = require('../../shared/appDefinition/visualBundle.mts');
    const { catalog } = readVisualBundle(raw.toString('utf8'));
    return visualParts(catalog, 'Panel').find(p => p.tag === 'h2').id;
}

async function newProject(app) {
    const { userId: OWNER, organizationId: ORG } = app;
    const { emptyDefinition } = require('../componentSpecs');
    const { codeStore, orgLibraryStore } = require('../../stores/studioAppCode/index.mts');
    const table = { id: 'tbl_notes', key: 'notes', name: 'Notes', fields: [{ id: 'fld_title', key: 'title', type: 'text', name: 'Title' }] };
    const data = require('../../stores/studioAppDataStore');
    const saved = await data.saveDataModel(app.id, OWNER, { modelVersion: 1, tables: [table] });
    assert.ok(saved.ok, JSON.stringify(saved));
    const { model } = await data.getDataModel(app.id, OWNER);
    const libs = orgLibraryStore();
    const owner = { orgId: ORG, userId: OWNER };
    const { id } = await libs.create({ ...owner, name: 'display', title: 'Display' });
    const files = { 'index.ts': 'export const tag = (s: string) => "Ready " + s;' };
    await libs.saveFiles({ ...owner, id, files });
    const { release } = await libs.publish({ ...owner, id, note: 'First' });
    const def = emptyDefinition('Mailbox');
    def.codeComponents = { Panel: { entry: PANEL, visual: true, label: 'Inbox' } };
    const props = { component: 'Panel' };
    def.screens[0].sections[0].children = [{ id: 'cmp_panel', type: 'code_component', props }];
    const project = canonicalizeAppDefinition(def).def;
    project.code = { libraries: { display: release.releaseHash } };
    return { ...owner, def: project, dataModel: model, appId: app.id, store: codeStore(), library: id };
}

async function checkProject(ctx, expected, current) {
    const { appId, store } = ctx;
    const { treeHashOf } = require('../../stores/studioAppCode/codeStore.mts');
    const { readVisualBundle } = require('../../shared/appDefinition/visualBundle.mts');
    assert.deepEqual(current.definition, expected.definition);
    const pin = expected.definition.code;
    assert.equal(treeHashOf(await store.listFiles(appId)), pin.tree);
    assert.equal((await store.readFile(appId, PANEL)).text, SOURCE);
    const raw = await store.getBlob(appId, pin.bundle);
    const { js, css } = readVisualBundle(raw.toString('utf8'));
    const id = headingIn(raw);
    assert.match(css, /teal/);
    const frame = { module: { exports: {} }, require: id => { assert.equal(id, 'react/jsx-runtime'); return require(id); } };
    require('node:vm').runInNewContext(js, frame, { timeout: 1000 });
    const html = require('react-dom/server').renderToStaticMarkup(require('react').createElement(frame.module.exports.Panel));
    assert.match(html, /Ready One/);
    assert.match(html, /data:image\/svg/);
    assert.equal(expected.definition.codeComponents.Panel.design[id].text, 'First');
    assert.equal(expected.definition.screens[0].sections[0].children[0].props.design[id].text, 'My First');
}


function headlessAvailable() {
    const { existsSync } = require('node:fs');
    const { join } = require('node:path');
    return existsSync(join(__dirname, '../../vendor/app-runtime/app-runtime.mjs'))
        && existsSync(require('playwright').chromium.executablePath());
}

/** The same nested frames as the published runtime, with the local browser and no sidecar. */
async function drawRecovered(app, def) {
    const { renderCodeComponent } = require('../code/codeRender.mts');
    const browser = require('../../services/browserProvider');
    browser.__setDepsForTests({ pwtRunner: { ...require('../../services/pwtRunner'), getBrowserEndpoint: async () => null } });
    try {
        const nodeId = def.screens[0].sections[0].children[0].id;
        for (const viewport of ['desktop', 'mobile']) {
            const shot = await renderCodeComponent({ app, def, component: 'Panel', nodeId, viewport });
            if (shot.ok === false) assert.fail(shot.reason);
            assert.deepEqual(shot.errors, []);
            assert.match(shot.text, /My First/);
            assert.match(shot.text, /Ready One/);
            assert.ok(shot.png.length > 100);
        }
    } finally {
        await browser.close();
        browser.__setDepsForTests();
    }
}

module.exports = { PANEL, STYLE, DATA, SOURCE, headingIn, newProject, checkProject, headlessAvailable, drawRecovered };
