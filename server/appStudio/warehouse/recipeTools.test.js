/**
 * The assistant's tools for a model table's recipe (recipeTools.mts) on the real Postgres app engine
 * (PGlite): what reaches the model (no personal value, a capped number of rows, an audit line without
 * content), what the steps may ask (nothing on a personal column), what is saved (only the owner's
 * confirmed steps, through the data model's own save, never wider access) and who may call them.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/recipeTools.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY ??= 'ci-master-encryption-key-for-tests-only!!';

const { withEnv, SOURCE } = require('./warehouseApp.testkit');
const { PEOPLE, MODEL_TABLE, peopleApp, recipeToolKit } = require('./peopleModel.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { lockedModelAccess } = require('./modelAccess.mts');
const { previewRecipeTool, proposeColumnTool, setRecipeTool } = require('./recipeTools.mts');
const { personalFieldsOf } = require('./personalKeys.mts');
const { BUILDER_TURN_TOOLS, builderTurnRefusal, RECIPE_TOOLS } = require('../builderTools/builderTurnRights.mts');
const { confirmationPrompt, holdCall } = require('../../usecases/ai/appStudioBuilder/heldChanges.mts');
const { mcpConfirmRefusal } = require('./heldSources.mts');
const { APP_DATA_TOOLS } = require('../builderPrompt/appDataFrame.mts');
const { makeAgentGate } = require('../../usecases/ai/appStudioBuilder/team/agentGate.mts');
const { Ownership } = require('../../usecases/ai/appStudioBuilder/team/ownership.mts');
const { TOOL_SCHEMAS, MUTATING_TOOLS, DATA_MODEL_TOOLS } = require('../builderTools');

const OWNER = 'owner-wh';
const MARK = 'zzmark';
const wh = peopleApp(test);
const { log, toolDeps, world, draftOf, call } = recipeToolKit(wh, OWNER);
const ROWS = Array.from({ length: 30 }, (_, i) => ({ ext_id: `k${i + 1}`, full_name: `Person${i + 1} ${MARK}name${i + 1}`, city: i % 2 ? 'Utrecht' : null, amount: i + 1 }));
const STEPS = [{ from: PEOPLE.id }];

test('(setup) a loaded raw table of thirty people', async () => {
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(async () => ({ rows: ROWS, next: null })));
    world.model = { modelVersion: 2, roles: [], tables: [PEOPLE, MODEL_TABLE], connectors: [SOURCE] };
});

test('a preview answers columns, a capped number of rows and a profile: no personal value, and an audit line without content', async () => {
    log.audits.length = 0;
    const out = await call(previewRecipeTool, { tableId: MODEL_TABLE.id });
    assert.equal(out.error, undefined);
    assert.equal(out.rows.length, 20, 'STUDIO_WH_AI_ROWS rows, not every row');
    assert.equal(out.truncated, true);
    assert.ok(out.rows.every((r) => !('full_name' in r)), 'a personal column is not in the rows');
    assert.deepEqual(out.columns.find((col) => col.key === 'full_name'), { key: 'full_name', type: 'text', personal: true });
    const name = out.profile.columns.find((col) => col.key === 'full_name');
    assert.deepEqual([name.min, name.max, name.top, name.withheld], [null, null, [], true]);
    assert.equal(name.filled, 30, 'the counts stay');
    assert.deepEqual(out.personalColumns.map((p) => p.key).sort(), ['city', 'full_name'], 'a column named like an address counts as personal too');
    assert.ok(!JSON.stringify(out).includes(MARK), 'no value of a personal column anywhere in the answer');
    const audit = log.audits.filter((a) => a.event === 'studio_wh_query_ai_rows');
    assert.equal(audit.length, 1);
    assert.deepEqual(audit[0].details, { tool: 'app_preview_recipe', tableId: MODEL_TABLE.id, rows: 20, withheld: 2 });
    const small = await withEnv({ STUDIO_WH_AI_ROWS: '3' }, () => call(previewRecipeTool, { tableId: MODEL_TABLE.id, limit: 50 }));
    assert.equal(small.rows.length, 3, 'the installation\'s cap holds, whatever limit is asked');
});

test('the text values of a profile go through the Privacy Shield like the rows; numbers stay, and what the shield cannot check is left out', async () => {
    const shielding = (detect) => ({ ...toolDeps, payload: { ...toolDeps.payload, shieldCategories: async () => ['PERSON'], detect } });
    const found = await call(previewRecipeTool, { tableId: MODEL_TABLE.id }, draftOf(), shielding(async (text) => ({ entities: text.includes('k1') ? [{ text: 'k1', category: 'PERSON' }] : [] })));
    const ext = found.profile.columns.find((col) => col.key === 'ext_id');
    const values = [ext.min, ext.max, ...ext.top.map((t) => t.value)];
    assert.ok(values.length > 2 && values.every((v) => !v.includes('k1')), JSON.stringify(values));
    assert.ok(values.includes('[PERSON]'), 'what the shield found is replaced by its category');
    const amount = found.profile.columns.find((col) => col.key === 'amount');
    assert.deepEqual([amount.min, amount.max], ['1', '30'], 'numbers go as they are');
    const silent = await call(previewRecipeTool, { tableId: MODEL_TABLE.id }, draftOf(), shielding(async () => null));
    const unchecked = silent.profile.columns.find((col) => col.key === 'ext_id');
    assert.deepEqual([unchecked.min, unchecked.max, unchecked.top], [null, null, []], 'the shield could not answer: no text value goes');
    assert.equal(unchecked.filled, 30, 'the counts stay');
});

test('steps that are not saved yet are looked at too, and what cannot run says why', async () => {
    const out = await call(previewRecipeTool, { steps: [...STEPS, { filter: { filters: [{ field: 'amount', op: 'gte', value: 29 }] } }, { derive: { twice: 'amount * 2' } }] });
    assert.deepEqual(out.rows.map((r) => r.twice).sort(), [58, 60]);
    assert.equal(out.steps, 3);
    const bad = await call(previewRecipeTool, { steps: [...STEPS, { derive: { x: 'nothing_here + 1' } }] });
    assert.match(bad.errors.join(' '), /nothing_here/);
    assert.equal(bad.rows, undefined);
    assert.match((await call(previewRecipeTool, { tableId: 'tbl_nope' })).error, /Unknown tableId/);
});

test('a step that filters or de-duplicates on a personal column is refused, also through a derived one', async () => {
    const filter = (field) => ({ steps: [...STEPS, { filter: { filters: [{ field, op: 'eq', value: 'x' }] } }] });
    const readsBefore = log.reads;
    const direct = await call(previewRecipeTool, filter('full_name'));
    assert.equal(direct.code, 'masked_column');
    assert.match(direct.error, /full_name/);
    const through = await call(previewRecipeTool, { steps: [...STEPS, { derive: { shout: 'upper(full_name)' } }, { filter: { filters: [{ field: 'shout', op: 'eq', value: 'X' }] } }] });
    assert.equal(through.code, 'masked_column', 'a column made from a personal one is personal');
    assert.equal(log.reads, readsBefore, 'a refused step reads nothing');
    assert.equal((await call(previewRecipeTool, filter('ext_id'))).code, undefined, 'a column that is not personal is fine');
    const set = await call(setRecipeTool, { tableId: MODEL_TABLE.id, ...filter('full_name') });
    assert.equal(set.code, 'masked_column', 'a write is held to the same rule');
});

test('a formula the assistant writes over a personal column is refused, also one a later step counts and drops; nothing is read', async () => {
    const readsBefore = log.reads;
    log.persisted.length = 0;
    const probe = "case when lower(full_name) = 'person3 zzmarkname3' then 1 end";
    const counted = [...STEPS, { derive: { hit: probe } }, { group: { by: ['amount'], aggregates: { n: 'count(hit)' } } }];
    for (const out of [await call(previewRecipeTool, { steps: counted }), await call(setRecipeTool, { tableId: MODEL_TABLE.id, steps: counted })]) {
        assert.equal(out.code, 'masked_column', JSON.stringify(out));
        assert.match(out.error, /full_name/);
    }
    const prefix = await call(previewRecipeTool, { steps: [...STEPS, { derive: { start: 'left(full_name, 3)' } }] });
    assert.equal(prefix.code, 'masked_column', 'a derived column alone would tell through its profile');
    const proposal = await call(proposeColumnTool, { steps: [...STEPS, { derive: { start: 'left(full_name, 3)' } }], name: 'big', expr: 'amount * 10' });
    assert.equal(proposal.code, 'masked_column', 'the steps before a proposal are held to it too');
    // A condition, a window or a change of type over the personal column tells as much as a formula.
    for (const step of [
        { conditional: { name: 'hit', cases: [{ when: "full_name = 'Person3 zzmarkname3'", then: "'y'" }] } },
        { window: { fn: 'rank', name: 'hit', order: [{ column: 'full_name' }] } },
        { window: { fn: 'previous', name: 'hit', column: 'full_name', order: [{ column: 'amount' }] } },
        { retype: { full_name: { to: 'number', decimal: '.' } } },
    ]) assert.equal((await call(previewRecipeTool, { steps: [...STEPS, step] })).code, 'masked_column', JSON.stringify(step));
    assert.equal(log.reads, readsBefore, 'a refused step reads nothing');
    assert.equal(log.persisted.length, 0, 'nothing is saved');
    assert.equal((await call(previewRecipeTool, { steps: [...STEPS, { derive: { big: 'amount * 10' } }, { group: { by: ['ext_id'], aggregates: { n: 'count(big)' } } }] })).code, undefined, 'a formula over other columns is fine');
});

test('the owner\'s own formula stays readable: its column is personal by lineage, and so is a count of it', async () => {
    const owned = {
        ...MODEL_TABLE, id: 'tbl_mod009', key: 'people_hits',
        recipe: { steps: [{ from: PEOPLE.id }, { derive: { first: "split_part(full_name, ' ', 1)" } }, { group: { by: ['amount'], aggregates: { n: 'count(first)', rows: 'count()', names: 'count(full_name)' } } }], refresh: 'manual' },
        fields: [{ id: 'fo_amount', key: 'amount', type: 'number' }, { id: 'fo_n', key: 'n', type: 'number' }, { id: 'fo_rows', key: 'rows', type: 'number' }, { id: 'fo_names', key: 'names', type: 'number' }],
    };
    const model = { ...world.model, tables: [...world.model.tables, owned] };
    const kinds = personalFieldsOf(model, owned);
    assert.ok(kinds.n, 'a count of a computed personal column is personal');
    assert.equal(kinds.rows, undefined, 'counting rows is not');
    assert.equal(kinds.names, undefined, 'a count of a person column as it is answers how many');
    const above = { ...MODEL_TABLE, id: 'tbl_mod010', key: 'people_hits_2', recipe: { steps: [{ from: owned.id }, { group: { by: ['amount'], aggregates: { again: 'count(n)' } } }], refresh: 'manual' }, fields: [{ id: 'fa_amount', key: 'amount', type: 'number' }, { id: 'fa_again', key: 'again', type: 'number' }] };
    assert.ok(personalFieldsOf({ ...model, tables: [...model.tables, above] }, above).again, 'through a model table on top, too');
    const steps = owned.recipe.steps.slice(0, 2);
    const plain = { ...MODEL_TABLE, recipe: { steps, refresh: 'manual' }, fields: [...MODEL_TABLE.fields, { id: 'fo_first', key: 'first', type: 'text' }] };
    world.model = { ...world.model, tables: world.model.tables.map((t) => (t.id === MODEL_TABLE.id ? plain : t)) };
    try {
        const out = await call(previewRecipeTool, { tableId: MODEL_TABLE.id });
        assert.equal(out.error, undefined, JSON.stringify(out));
        assert.deepEqual(out.columns.find((col) => col.key === 'first'), { key: 'first', type: 'text', personal: true });
        assert.ok(out.rows.every((r) => !('first' in r)), 'its values stay out');
        assert.ok(!JSON.stringify(out).includes(MARK));
        const changed = await call(previewRecipeTool, { tableId: MODEL_TABLE.id, steps: [STEPS[0], { derive: { first: "split_part(full_name, ' ', 2)" } }] });
        assert.equal(changed.code, 'masked_column', 'a formula changed by the assistant is the assistant\'s');
    } finally { world.model = { ...world.model, tables: world.model.tables.map((t) => (t.id === MODEL_TABLE.id ? MODEL_TABLE : t)) }; }
});

test('a column proposal is checked over the whole column and nothing is saved; its sample is a few rows of the columns it reads', async () => {
    log.audits.length = 0; log.persisted.length = 0;
    const out = await call(proposeColumnTool, { tableId: MODEL_TABLE.id, name: 'big', expr: 'amount * 10', examples: [{ values: { amount: 3 }, output: '30' }] });
    assert.equal(out.error, undefined, JSON.stringify(out));
    assert.deepEqual([out.proposal.rows, out.proposal.filled, out.proposal.type], [30, 30, 'number']);
    assert.deepEqual(out.proposal.step, { derive: { big: 'amount * 10' } });
    assert.deepEqual(out.proposal.examples, { of: 1, confirmed: 1, wrong: 0, unknown: 0 });
    assert.equal(out.sample.length, 5);
    assert.deepEqual(Object.keys(out.sample[0]).sort(), ['amount', 'big']);
    assert.deepEqual(log.audits.map((a) => [a.event, a.details.tool, a.details.rows]), [['studio_wh_query_ai_rows', 'app_propose_column', 5]]);
    assert.equal(log.persisted.length, 0);
    const bad = await call(proposeColumnTool, { tableId: MODEL_TABLE.id, name: 'x', expr: 'reverse(city)' });
    assert.equal(bad.ok, false);
    assert.match(bad.errors.join(' '), /reverse/);
    assert.equal(bad.sample, undefined);
});

test('a proposal reaches the person as a card in the query editor of its table: the answer says so, and asks for the table when it was left out', async () => {
    const out = await call(proposeColumnTool, { tableId: MODEL_TABLE.id, upTo: 0, name: 'big', expr: 'amount * 10' });
    assert.equal(out.proposal.tableId, MODEL_TABLE.id);
    assert.match(out.note, /card in the query editor/);
    assert.match(out.note, /without the formula/);
    assert.doesNotMatch(out.note, /Use this column/, 'no label of a button in another language than the person\'s');
    assert.equal(out._fixHint, undefined);
    const loose = await call(proposeColumnTool, { steps: STEPS, name: 'big', expr: 'amount * 10' });
    assert.equal(loose.proposal.tableId, null);
    assert.match(loose._fixHint, /tableId/);
});

test('a personal column is refused for a proposal, in the formula and in the examples; nothing is read', async () => {
    const before = log.reads;
    const formula = await call(proposeColumnTool, { tableId: MODEL_TABLE.id, name: 'last_name', expr: "split_part(full_name, ' ', 2)" });
    assert.equal(formula.code, 'masked_column');
    assert.match(formula._fixHint, /by hand/);
    const examples = await call(proposeColumnTool, { tableId: MODEL_TABLE.id, name: 'big', expr: 'amount * 10', examples: [{ values: { full_name: `Person1 ${MARK}name1`, amount: 1 }, output: '10' }] });
    assert.equal(examples.code, 'masked_column', 'what a person typed for a personal column is not sent either');
    assert.equal(log.reads, before);
    assert.ok(!JSON.stringify([formula, examples]).includes(MARK));
});

test('with the switch off, or the warehouse off, nothing is read and nothing goes to the model', async () => {
    const before = log.reads;
    world.ai = { ok: false, code: 'query_ai_off', message: 'The assistant in the query editor is turned off on this server (STUDIO_QUERY_AI_ENABLED=0).' };
    try {
        for (const [tool, args] of [[previewRecipeTool, { tableId: MODEL_TABLE.id }], [proposeColumnTool, { tableId: MODEL_TABLE.id, name: 'x', expr: 'amount' }], [setRecipeTool, { tableId: MODEL_TABLE.id, steps: STEPS }]]) {
            const out = await call(tool, args);
            assert.equal(out.code, 'query_ai_off');
            assert.match(out.error, /STUDIO_QUERY_AI_ENABLED/);
        }
    } finally { world.ai = { ok: true }; }
    const off = await call(previewRecipeTool, { tableId: MODEL_TABLE.id }, draftOf(), { ...toolDeps, availability: async () => ({ ok: false, code: 'warehouse_off', message: 'Loading data at scale is off.' }) });
    assert.equal(off.code, 'warehouse_off');
    assert.equal(log.reads, before);
});

test('saving: the steps go through the data model save, validated, audited and queued for a refresh; the access of the table is untouched', async () => {
    log.audits.length = 0; log.persisted.length = 0; log.queued.length = 0;
    const steps = [...STEPS, { derive: { big: 'amount * 10' } }];
    const out = await call(setRecipeTool, { tableId: MODEL_TABLE.id, steps });
    assert.deepEqual([out.ok, out.tableId, out.created, out.jobId], [true, MODEL_TABLE.id, false, 'j9']);
    const saved = log.persisted[0].tables.find((t) => t.id === MODEL_TABLE.id);
    assert.deepEqual(saved.recipe.steps, steps);
    assert.deepEqual(saved.access, MODEL_TABLE.access, 'a tool never widens access');
    assert.ok(saved.fields.some((f) => f.key === 'big'));
    assert.deepEqual(log.audits.map((a) => a.event), ['studio_wh_model_recipe']);
    assert.deepEqual(log.queued.map((q) => [q.tableId, q.kind, q.trigger]), [[MODEL_TABLE.id, 'refresh', 'recipe']]);
    for (const bad of [[{ derive: { x: 'amount' } }], [...STEPS, { derive: { y: 'nothing_here' } }], []]) {
        const refused = await call(setRecipeTool, { tableId: MODEL_TABLE.id, steps: bad });
        assert.ok(refused.error, JSON.stringify(bad));
    }
    assert.equal(log.persisted.length, 1, 'a refused recipe is never saved');
});

test('a new model table starts with the owner alone, whoever asks and whatever the steps say', async () => {
    log.persisted.length = 0; log.audits.length = 0;
    const out = await call(setRecipeTool, { from: PEOPLE.id, name: 'Customers', steps: [...STEPS, { derive: { big: 'amount * 10' } }] });
    assert.deepEqual([out.ok, out.created], [true, true]);
    const made = log.persisted[0].tables.find((t) => t.id === out.tableId);
    assert.equal(made.layer, 'model');
    assert.deepEqual(made.access, lockedModelAccess(), 'no role reads it until the panel says otherwise');
    assert.deepEqual(log.audits.map((a) => a.event), ['studio_wh_model_created']);
    assert.match((await call(setRecipeTool, { from: 'tbl_nope', steps: STEPS })).error, /no raw table/);
});

test('the owner\'s alone: not on a builder\'s list, refused in a builder\'s turn, in a team run a builder started and over MCP', async () => {
    for (const name of RECIPE_TOOLS) {
        assert.equal(BUILDER_TURN_TOOLS.has(name), false, name);
        assert.equal(builderTurnRefusal(name).code, 'owner_only', name);
    }
    const asBuilder = draftOf({ buildRole: 'builder' });
    for (const [tool, args] of [[previewRecipeTool, { tableId: MODEL_TABLE.id }], [proposeColumnTool, { tableId: MODEL_TABLE.id, name: 'x', expr: 'amount' }], [setRecipeTool, { tableId: MODEL_TABLE.id, steps: STEPS }]]) {
        assert.equal((await call(tool, args, asBuilder)).code, 'owner_only');
        assert.equal((await call(tool, args, draftOf({ actorId: 'someone-else' }))).code, 'owner_only', 'a run a builder started reads as that builder');
    }
    const ownership = new Ownership({ meta: {}, screens: [], actions: {} });
    const gate = makeAgentGate({ ownership, request: () => {}, needsPerson: () => {}, view: { attach: async () => {}, refusal: () => null } }, { id: 'a', kind: 'data' });
    for (const name of RECIPE_TOOLS) assert.equal((await gate.beforeCall(name, {}, { def: {} })).code, 'owner_only', name);
    const own = makeAgentGate({ ownership, request: () => {}, needsPerson: () => {} }, { id: 'a', kind: 'data' });
    assert.equal((await own.beforeCall('app_set_recipe', {}, { def: {} })).code, 'not_your_tool', 'an owner\'s team run has them on no menu');
    assert.match(mcpConfirmRefusal('app_set_recipe', { tableId: MODEL_TABLE.id, steps: STEPS }, draftOf()).error, /waits for a person's confirmation/);
});

test('without the person\'s word nothing is saved: a call is held with a card, and the answers are told as data', () => {
    const hold = holdCall('app_set_recipe', { tableId: MODEL_TABLE.id, steps: STEPS }, draftOf());
    assert.ok(hold && hold.held && hold.card, 'the call is held at a card');
    assert.match(hold.card.prompt, /Save the new steps/);
    assert.match(confirmationPrompt('app_set_recipe', { from: PEOPLE.id, name: 'Customers', steps: STEPS }, draftOf()), /Make the model table/);
    assert.equal(confirmationPrompt('app_set_recipe', {}, draftOf()), null);
    for (const name of ['app_preview_recipe', 'app_propose_column']) assert.ok(APP_DATA_TOOLS.has(name), `${name} answers inside the app-data frame`);
});

test('the registry: the three tools are on the full menu after the older ones, and set_recipe is a data write', () => {
    const names = TOOL_SCHEMAS.map((t) => t.function.name);
    for (const name of RECIPE_TOOLS) assert.ok(names.includes(name), name);
    assert.ok(MUTATING_TOOLS.has('app_set_recipe') && DATA_MODEL_TOOLS.has('app_set_recipe'));
    assert.ok(!MUTATING_TOOLS.has('app_preview_recipe') && !MUTATING_TOOLS.has('app_propose_column'));
    assert.ok(names.indexOf('app_preview_recipe') > names.indexOf('app_set_meta'), 'registry tools come after the base menu');
});
