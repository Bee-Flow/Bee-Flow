'use strict';

/**
 * An AI builder turn and a person working on the same app at the same time lose no work, on the
 * definition and on the data model. The real stores on a real Postgres (PGlite behind the real
 * db.js, the per-app Postgres engine), the builder's real dispatcher and saves, and the draft
 * loaded as the MCP builder loads it. The person saves the way the editor does: the whole
 * document against the version they loaded.
 *
 * Pinned:
 *   - definition: the turn's call that lands after the person's save is applied again on the
 *     person's version; both are stored, the turn's ids as the model read them (or the answer
 *     says they changed); a call that does not fit any more stops and keeps the person's version;
 *     with nothing of the turn unsaved the person's version is adopted as it is; app_finalize
 *     rebases the same way; the corrected resend of a batch that landed in part is applied again
 *     as that resend (only its new entry), not as a whole new batch;
 *   - data model: the turn's table change that lands after the person's model save is applied
 *     again on the person's model; both tables are stored; a change that does not fit the
 *     person's model stops, saves nothing and leaves the draft on the person's model;
 *   - a data model save that rewrote the definition answers the new definition version and the
 *     definition as stored; the turn's next definition save rebases onto that rewrite. With no
 *     rewrite to run (the list is empty today) a model save leaves the definition alone.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/builderTools/studioAppRebase.pglite.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();

const OWNER = 'u-rebase-owner';
const ORG = 'org-rebase';

let appStore;
let dataStore;
let builder;
let loadDraft;

before(async () => {
    appStore = require('../../stores/studioAppStore');
    dataStore = require('../../stores/studioAppDataStore');
    await appStore.initDB();
    await dataStore.initDB();
    builder = require('../builderTools');
    ({ loadDraft } = require('../mcpBuilder'));
}, { timeout: 120_000 });
after(close);

/**
 * A stored app. Its Home holds a heading (so a new screen is a screen of its own), unless
 * `homeInUse` is false: then the first new screen is the empty default Home renamed.
 */
async function newApp(name, { homeInUse = true } = {}) {
    const { emptyDefinition } = require('../componentSpecs');
    const ops = require('../definitionOps');
    let def = emptyDefinition(name);
    const homeSection = def.screens[0].sections[0].id;
    if (homeInUse) def = ops.insertNode(def, { parentId: homeSection, node: { id: 'cmp_home01', type: 'heading', props: { text: name } } }).def;
    const app = await appStore.createStudioApp({ userId: OWNER, organizationId: ORG, name, definition: def });
    return app.id;
}

const table = (key, name) => ({ key, name, fields: [{ key: 'title', name: 'Title', type: 'text' }] });

/** The AI turn's draft, loaded once at the start of the turn. */
async function turnDraft(appId) {
    const loaded = await loadDraft(appId, OWNER);
    assert.ok(!loaded.error, loaded.error);
    return loaded.draftWrap;
}

/** One builder call and the save after it, as the builder chat runs them. */
async function turnCall(draft, name, args) {
    const result = await builder.applyToolCall(name, args, draft);
    assert.ok(!result.error, `${name}: ${JSON.stringify(result)}`);
    const saved = builder.savesDraftAfter(name) ? await builder.persistDraft(draft) : null;
    assert.ok(!saved || !saved.error, `${name} save: ${JSON.stringify(saved)}`);
    return { result, saved };
}

/** The editor's definition save: the person's change on what they loaded, at that version. */
async function personSavesDefinition(appId, change) {
    const app = await appStore.getStudioApp(appId);
    const res = await appStore.saveDefinition(appId, OWNER, change(app.definition), { expectedVersion: app.definitionVersion });
    assert.ok(res.ok, JSON.stringify(res));
}

/** The editor's data model save, with `save` (the store's, or a seam's) at the version loaded. */
async function personSavesModel(appId, change, save = dataStore.saveDataModel) {
    const { canonicalizeDataModel } = require('../dataModel');
    // An app without a data model yet is at version 0 with no tables.
    const meta = await dataStore.getDataModel(appId, OWNER) ?? { model: { tables: [] }, modelVersion: 0 };
    const res = await save(appId, OWNER, canonicalizeDataModel(change(meta.model)).model, { expectedVersion: meta.modelVersion });
    assert.ok(res.ok, JSON.stringify(res));
    return res;
}


test('definition: the person\'s save and the turn\'s calls around it are both stored', async () => {
    const ops = require('../definitionOps');
    const appId = await newApp('Shared definition');
    const draft = await turnDraft(appId);

    const first = await turnCall(draft, 'app_add_screen', { name: 'Orders' });
    // The person adds a screen and a description in the editor while the turn is thinking.
    await personSavesDefinition(appId, (def) => ops.updateMeta(ops.addScreen(def, { name: 'Their screen' }).def, { description: 'Set by a person' }));
    // The turn goes on from the draft it holds: its next save finds the person's version.
    const text = await turnCall(draft, 'app_add_components', { parentId: first.result.sectionId, components: [{ tempId: 't', type: 'text', props: { text: 'Open orders' } }] });
    assert.equal(text.saved.rebased, true, JSON.stringify(text.saved));
    assert.ok(!text.saved.idsChanged);

    const stored = (await appStore.getStudioApp(appId)).definition;
    assert.deepEqual(stored.screens.map((s) => s.name), ['Home', 'Orders', 'Their screen']);
    assert.equal(stored.meta.description, 'Set by a person');
    const orders = ops.findScreen(stored, first.result.screenId);
    assert.equal(orders.sections[0].children[0].id, text.result.ids.t, 'the turn\'s ids are the ones the model read');
    assert.equal(draft.version, (await appStore.getStudioApp(appId)).definitionVersion);
});

test('definition: a turn call that no longer fits stops; the person\'s version stays, nothing is overwritten', async () => {
    const ops = require('../definitionOps');
    const appId = await newApp('Removed under the turn');
    const draft = await turnDraft(appId);
    const screen = await turnCall(draft, 'app_add_screen', { name: 'Details' });

    await personSavesDefinition(appId, (def) => ops.removeScreen(def, screen.result.screenId));
    await builder.applyToolCall('app_add_components', { parentId: screen.result.sectionId, components: [{ tempId: 't', type: 'text', props: { text: 'Hi' } }] }, draft);
    const saved = await builder.persistDraft(draft);
    assert.equal(saved.stopped, true, JSON.stringify(saved));
    assert.match(saved.error, /newer version is kept and this change is not in it/);
    const stored = await appStore.getStudioApp(appId);
    assert.ok(!ops.findScreen(stored.definition, screen.result.screenId));
    assert.deepEqual([draft.def, draft.version], [stored.definition, stored.definitionVersion], 'the draft holds the newer version');
});

test('definition: a replayed call that makes other ids says so (idsChanged); both sides are still stored', async () => {
    const ops = require('../definitionOps');
    const appId = await newApp('Home renamed', { homeInUse: false });
    const draft = await turnDraft(appId);
    await personSavesDefinition(appId, (def) => ops.addScreen(def, { name: 'Their screen' }).def);
    // On the draft the turn holds, the first new screen is the empty Home renamed (no new ids) …
    const renamed = await builder.applyToolCall('app_add_screen', { name: 'Orders' }, draft);
    assert.equal(renamed.reusedHome, true);
    // … on the person's version Home is not alone any more, so the same call adds a screen of its own.
    const saved = await builder.persistDraft(draft);
    assert.ok(saved.ok && saved.rebased && saved.idsChanged, JSON.stringify(saved));
    const stored = (await appStore.getStudioApp(appId)).definition;
    assert.deepEqual(stored.screens.map((s) => s.name), ['Home', 'Their screen', 'Orders']);
    const { rebaseHints } = require('./definitionRebase.mts');
    assert.match(rebaseHints(saved)[0], /new ids differ .* app_get_draft/);
});

test('definition: nothing of the turn unsaved, a save that finds the person\'s version adopts it as it is', async () => {
    const ops = require('../definitionOps');
    const appId = await newApp('Adopted');
    const draft = await turnDraft(appId);
    await personSavesDefinition(appId, (def) => ops.updateMeta(def, { description: 'Set by a person' }));
    // A data tool leaves the definition as it was; the save after it finds the person's version.
    const call = await turnCall(draft, 'app_upsert_table', table('contacts', 'Contacts'));
    assert.equal(call.saved.adopted, true, JSON.stringify(call.saved));
    const stored = await appStore.getStudioApp(appId);
    assert.deepEqual([draft.def, draft.version], [stored.definition, stored.definitionVersion]);
    assert.equal(stored.definition.meta.description, 'Set by a person');
});

test('app_finalize rebases too: the turn\'s work and the person\'s save in between are both in the finished app', async () => {
    const ops = require('../definitionOps');
    const appId = await newApp('Finished together');
    const draft = await turnDraft(appId);
    draft._ownerDatatables = [];
    await turnCall(draft, 'app_set_meta', { description: 'Written by the turn' });
    await personSavesDefinition(appId, (def) => ops.updateMeta(def, { icon: 'Box' }));
    const done = await builder.applyToolCall('app_finalize', {}, draft);
    assert.ok(done.finalized, JSON.stringify(done));
    assert.ok(done._hints.some((h) => /applied again on that newer version, so both are kept/.test(h)), JSON.stringify(done._hints));
    const stored = await appStore.getStudioApp(appId);
    assert.deepEqual([stored.definition.meta.description, stored.definition.meta.icon], ['Written by the turn', 'Box']);
    assert.equal(done.version, stored.definitionVersion);
});

test('definition: the corrected resend of a batch that landed in part is replayed as the resend it was', async () => {
    const ops = require('../definitionOps');
    const appId = await newApp('Batch resent');
    const draft = await turnDraft(appId);
    const screen = await turnCall(draft, 'app_add_screen', { name: 'Orders' });
    const parentId = screen.result.sectionId;
    const heading = { tempId: 'h', type: 'heading', props: { text: 'Orders' } };
    const text = { tempId: 'x', type: 'text', props: { text: 'Open orders' } };
    // The first send lands in part: its third entry names a type that does not exist.
    const first = await turnCall(draft, 'app_add_components', { parentId, components: [heading, text, { tempId: 'n', type: 'no_such_type', props: {} }] });
    assert.equal(first.result.failed?.length, 1, JSON.stringify(first.result));
    await personSavesDefinition(appId, (def) => ops.updateMeta(def, { description: 'Set by a person' }));
    // The whole batch again with the third entry fixed: on the turn's draft only that entry is new.
    const resend = await turnCall(draft, 'app_add_components', { parentId, components: [heading, text, { tempId: 'n', type: 'text', props: { text: 'Closed orders' } }] });
    assert.equal(resend.saved.rebased, true, JSON.stringify(resend.saved));
    assert.ok(!resend.saved.idsChanged, JSON.stringify(resend.saved));

    const stored = (await appStore.getStudioApp(appId)).definition;
    const children = ops.findScreen(stored, screen.result.screenId).sections[0].children;
    assert.deepEqual(children.map((c) => [c.type, c.props.text]), [['heading', 'Orders'], ['text', 'Open orders'], ['text', 'Closed orders']]);
    assert.equal(children[2].id, resend.result.ids.n, 'the id the model read');
    assert.equal(stored.meta.description, 'Set by a person');
});

test('data model: the person\'s table and the turn\'s tables are all stored', async () => {
    const appId = await newApp('Shared data model');
    const draft = await turnDraft(appId);

    await turnCall(draft, 'app_upsert_table', table('customers', 'Customers'));
    await personSavesModel(appId, (model) => ({ ...model, tables: [...(model.tables || []), table('suppliers', 'Suppliers')] }));
    // The turn's draft still holds the model from before the person's save.
    await turnCall(draft, 'app_upsert_table', table('invoices', 'Invoices'));

    const meta = await dataStore.getDataModel(appId, OWNER);
    assert.deepEqual(meta.model.tables.map((t) => t.key).sort(), ['customers', 'invoices', 'suppliers']);
    assert.equal(draft.dataModelVersion, meta.modelVersion, 'the draft holds the stored model version');
    assert.deepEqual(draft.dataModel.tables.map((t) => t.key).sort(), ['customers', 'invoices', 'suppliers']);
});

test('data model: a turn change that does not fit the person\'s model any more stops; the draft holds the person\'s model', async () => {
    const appId = await newApp('Table removed under the turn');
    const draft = await turnDraft(appId);
    const orders = await turnCall(draft, 'app_upsert_table', table('orders', 'Orders'));
    // The person removes that table and adds another.
    await personSavesModel(appId, (model) => ({ ...model, tables: [table('suppliers', 'Suppliers')] }));
    const res = await builder.applyToolCall('app_upsert_table', { tableId: orders.result.tableId, fields: [{ key: 'title', name: 'Title', type: 'text' }, { key: 'due', name: 'Due', type: 'date' }] }, draft);
    assert.match(res.error || '', /Unknown tableId/, JSON.stringify(res));
    const meta = await dataStore.getDataModel(appId, OWNER);
    assert.deepEqual(meta.model.tables.map((t) => t.key), ['suppliers'], 'nothing of the turn\'s change was saved');
    assert.deepEqual([draft.dataModelVersion, draft.dataModel.tables.map((t) => t.key)], [meta.modelVersion, ['suppliers']], 'the next call works on the person\'s model');
});

test('a model save that rewrote the definition answers its version; the turn\'s next save rebases onto it', async () => {
    const { makeDataModelSaver } = dataStore;
    const { makeDefinitionRewriter } = require('../../stores/studioAppData/definitionRewrite.mts');
    const io = {
        getClient: () => require('../../db').getClient(),
        ready: () => dataStore.initDB(),
        applyMigration: (...a) => require('../../stores/studioAppDbStore').applyMigration(...a),
        isPg: () => true,
        recountRows: (...a) => dataStore.recountRows(...a),
    };
    // A rewrite that names the tables in the description: the seam a model change uses.
    const naming = (def, { model }) => ({ ...def, meta: { ...def.meta, description: `Tables: ${(model.tables || []).map((t) => t.key).join(', ')}` } });
    const rewriting = makeDataModelSaver({ ...io, rewriteDefinition: makeDefinitionRewriter(appStore.rewriteDefinitionWith, [naming]) });

    const appId = await newApp('Rewritten by a model save');
    const draft = await turnDraft(appId);
    const before = (await appStore.getStudioApp(appId)).definitionVersion;

    // Without a rewrite (today's list): the definition is left alone.
    const plain = await personSavesModel(appId, (m) => ({ ...m, tables: [table('notes', 'Notes')] }));
    assert.equal(plain.definitionVersion, undefined);
    assert.equal((await appStore.getStudioApp(appId)).definitionVersion, before);

    const res = await personSavesModel(appId, (m) => ({ ...m, tables: [...m.tables, table('orders', 'Orders')] }), rewriting.saveDataModel);
    assert.equal(res.definitionVersion, before + 1);
    assert.equal(res.definition.meta.description, 'Tables: notes, orders');
    const stored = await appStore.getStudioApp(appId);
    assert.deepEqual([stored.definitionVersion, stored.definition], [res.definitionVersion, res.definition]);

    // The turn loaded the app before the rewrite; its next definition save keeps both.
    const call = await turnCall(draft, 'app_set_meta', { icon: 'Box' });
    assert.equal(call.saved.rebased, true, JSON.stringify(call.saved));
    const after = (await appStore.getStudioApp(appId)).definition;
    assert.equal(after.meta.description, 'Tables: notes, orders');
    assert.equal(after.meta.icon, 'Box');
});
