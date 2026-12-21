'use strict';
/**
 * The server's check on every tool call of an agent in a team run (./agentGate.mts), the menus per
 * kind of agent (./agentTools.mts) and what an agent is told (./teamNotes.mts). The builder's
 * dispatcher is a stand-in here; the real one runs in routes/ai/appStudioBuilder/teamStream.test.js.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/appStudioBuilder/team/agentGate.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeAgentGate } = require('./agentGate.mts');
const { Ownership, MODEL_CLAIM, TESTS_CLAIM, CODE_CLAIM } = require('./ownership.mts');
const { makeActorView } = require('./actorView.mts');
const { readerOf } = require('../../../../appStudio/builderTools/builderTurnRights.mts');
const { teamRunBusy } = require('./runLock.mts');
const tools = require('./agentTools.mts');
const { agentNote, coordinatorNote, fixNote, TEAM_NOTE_PREFIX } = require('./teamNotes.mts');

const start = () => ({ meta: { name: 'Shop' }, screens: [{ id: 'scr_a', name: 'A', sections: [] }, { id: 'scr_b', name: 'B', sections: [] }], actions: {} });

/** A dispatcher that adds a section to the screen the call names, and logs the call as the builder does. */
const apply = async (name, args, draft) => {
    if (name === 'fails') return { error: 'no' };
    if (name === 'app_add_section') {
        draft.def = { ...draft.def, screens: draft.def.screens.map((s) => (s.id === args.screenId ? { ...s, sections: [...s.sections, { id: 'sec_1', name: args.name }] } : s)) };
        draft._unsavedOps = [...(draft._unsavedOps || []), { name, args, minted: ['sec_1'] }];
        draft._lastTouchedScreenId = args.screenId;
    }
    return { ok: true };
};

function host() {
    const ownership = new Ownership(start());
    ownership.assign('a', 'the agent "A"', ['screen:scr_a']);
    ownership.assign('b', 'the agent "B"', ['screen:scr_b']);
    const requests = [];
    const forPerson = [];
    return { ownership, requests, forPerson, request: (r) => requests.push(r), needsPerson: (from, prompt) => forPerson.push([from, prompt]), apply };
}

test('a change of the agent\'s own screen is kept; one of another agent\'s screen is undone to the last detail and kept as a request for its owner', async () => {
    const h = host();
    const gate = makeAgentGate(h, { id: 'a', kind: 'build' });
    const draft = { def: start(), _unsavedOps: [{ name: 'earlier', args: {}, minted: [] }], _lastTouchedScreenId: 'scr_a' };
    assert.deepEqual(await gate.applyCall('app_add_section', { screenId: 'scr_a', name: 'mine' }, draft), { ok: true });
    assert.equal(draft.def.screens[0].sections.length, 1);
    assert.equal(draft._unsavedOps.length, 2);

    const before = draft.def;
    const refused = await gate.applyCall('app_add_section', { screenId: 'scr_b', name: 'theirs' }, draft);
    assert.equal(refused.code, 'not_your_part');
    assert.match(refused.error, /belongs to the agent "B", not to you/);
    assert.equal(draft.def, before, 'the definition is the one from before the call');
    assert.equal(draft._unsavedOps.length, 2, 'the refused call is not in the log a landing replays');
    assert.equal(draft._lastTouchedScreenId, 'scr_a', 'nor in the state a later call reads');
    assert.deepEqual(h.requests, [{ from: 'a', need: 'wanted to change screen:scr_b with app_add_section', part: 'screen:scr_b', claim: 'screen:scr_b' }]);
    assert.deepEqual(await gate.applyCall('fails', {}, draft), { error: 'no' }, 'a call the builder refused is passed on as it is');
});

test('before a call runs: a tool that is not the agent\'s, a part that needs a claim, and the request to the coordinator', async () => {
    const h = host();
    const gate = makeAgentGate(h, { id: 'a', kind: 'build' });
    const draft = { def: start() };
    assert.equal(await gate.beforeCall('app_add_section', {}, draft), null, 'its own tool goes on to the builder');
    for (const name of ['app_finalize', 'app_set_theme', 'app_upsert_table', 'app_code_write', 'app_run_tests', 'app_plan_team', 'app_set_trigger', 'a_tool_added_later']) {
        assert.equal((await gate.beforeCall(name, {}, draft)).code, 'not_your_tool', name);
    }
    const asked = await gate.beforeCall('app_ask_coordinator', { need: 'A field due_date on orders.', part: 'orders' }, draft);
    assert.equal(asked.recorded, true);
    assert.deepEqual(h.requests, [{ from: 'a', need: 'A field due_date on orders.', part: 'orders' }]);
    assert.match((await gate.beforeCall('app_ask_coordinator', {}, draft)).error, /Say in `need`/);

    // A tool of its kind, but the part is held by another agent (two agents of one kind).
    h.ownership.assign('data', 'the agent "Data model"', [MODEL_CLAIM]);
    const second = makeAgentGate(h, { id: 'data2', kind: 'data' });
    assert.match((await second.beforeCall('app_upsert_table', {}, draft)).error, /the data model \(tables, fields, rows, datasets\) belongs to the agent "Data model"/);
    assert.equal(await makeAgentGate(h, { id: 'data', kind: 'data' }).beforeCall('app_upsert_table', { key: 'x', fields: [] }, draft), null);
});

test('a change only the person can confirm is not made in a run: the agent is told to leave it, and the person hears of it', async () => {
    const h = host();
    h.ownership.assign('data', 'the agent "Data model"', [MODEL_CLAIM]);
    const gate = makeAgentGate(h, { id: 'data', kind: 'data' });
    const out = await gate.beforeCall('app_update_records', { tableId: 'tbl_x', updates: [{ id: 1, values: { a: 1 } }] }, { def: start(), dataModel: { tables: [{ id: 'tbl_x', key: 'x', name: 'X', fields: [] }] }, rowCounts: { tbl_x: 3 } });
    assert.equal(out.code, 'needs_person');
    assert.equal(h.forPerson.length, 1);
    assert.equal(h.forPerson[0][0], 'data');
    // A builder's run asks nobody: the save itself holds for the owner what the owner must confirm.
    const builder = await gate.beforeCall('app_update_records', { tableId: 'tbl_x', updates: [{ id: 1, values: { a: 1 } }] }, { def: start(), buildRole: 'builder', dataModel: { tables: [] } });
    assert.equal(builder, null);
});

test('a code tool that changes a screen is checked before it writes: turning a block of another agent\'s screen into a component is refused, and nothing ran', async () => {
    const h = host();
    h.ownership.assign('code', 'the agent "Code components"', [CODE_CLAIM]);
    const ran = [];
    const gate = makeAgentGate({ ...h, apply: async (name) => { ran.push(name); return { ok: true }; } }, { id: 'code', kind: 'code' });
    const def = start();
    def.screens[1].sections = [{ id: 'sec_b', children: [{ id: 'cmp_block', type: 'react_block', props: {} }] }];
    const refused = await gate.beforeCall('app_code_promote_block', { name: 'Chart', nodeId: 'cmp_block' }, { def });
    assert.equal(refused.code, 'not_your_part');
    assert.match(refused.error, /belongs to the agent "B", not to you/);
    assert.match(refused._fixHint, /ask the coordinator/);
    assert.deepEqual(ran, [], 'the builder\'s tool never ran: no file was written');
    assert.deepEqual(h.requests.map((r) => [r.from, r.claim]), [['code', 'screen:scr_b']], 'the owner of the screen hears of it');
    // Its own files need no screen.
    assert.equal(await gate.beforeCall('app_code_write', { path: 'lib/a.ts', text: 'export {}' }, { def }), null);
});

// A team run a builder of the app started reads as that builder. The linked tables are described by the
// real rule of who may open a table (appStudio/linkedTables.js); only its stores are stand-ins.
const LINKED_MODEL = { tables: [
    { id: 'tbl_own', key: 'tasks', name: 'Tasks', fields: [] },
    { id: 'tbl_pay', key: 'salaries', name: 'Salaries', source: { kind: 'datatable', datatableId: 'dt_salaries', mode: 'read' }, fields: [] },
    { id: 'tbl_price', key: 'prices', name: 'Prices', source: { kind: 'datatable', datatableId: 'dt_prices', mode: 'read' }, fields: [] },
] };

function describeAs(principals) {
    const access = require('../../../../auth/datatableAccess');
    const { describeLinkedTables } = require('../../../../appStudio/linkedTables');
    const table = (id, name, over) => ({ id, key: name.toLowerCase(), name, rowCount: 12, scope_kind: 'org', organization_id: 'orgA', owner_user_id: 'u_owner', is_published: false, ...over });
    const rows = [table('dt_salaries', 'Salaries'), table('dt_prices', 'Prices', { is_published: true })];
    return (model, userId) => describeLinkedTables(model, userId, {
        datatableStore: { listDatatablesForScope: async (scope) => (scope.kind === 'org' ? rows : []), listGrantsForTables: async (ids) => new Map(ids.map((id) => [id, []])) },
        access: { ...access, resolveDatatablePrincipalForUser: async (id) => principals[id] },
    });
}

test('a builder\'s run cannot read rows of a linked table the builder holds no grade on, and is told nothing the owner\'s grade shows', async () => {
    const describe = describeAs({
        u_owner: { userId: 'u_owner', orgId: 'orgA', organizationId: 'orgA', orgRole: 'member', groupIds: [] },
        u_builder: { userId: 'u_builder', orgId: 'orgA', organizationId: 'orgA', orgRole: 'member', groupIds: [] },
    });
    // What the owner sees is the starting point of every draft: both linked tables, with their live row counts.
    const ownersView = await describe(LINKED_MODEL, 'u_owner');
    assert.deepEqual([...ownersView.values()].map((info) => [info.name, info.missing, info.rowCount]), [['Salaries', false, 12], ['Prices', false, 12]]);
    const draft = { def: start(), userId: 'u_owner', buildRole: 'builder', actorId: 'u_builder', dataModel: LINKED_MODEL, linkedTables: ownersView, rowCounts: { tbl_own: 3, tbl_pay: 12, tbl_price: 12 } };

    const h = host();
    const calls = [];
    const view = makeActorView('u_builder', describe);
    const gate = makeAgentGate({ ...h, view, apply: async (name, args, d) => { calls.push([name, readerOf(d), d.userId, d.appId]); d.linkedTables = ownersView; d.rowCounts = { tbl_own: 3, tbl_pay: 12, tbl_price: 12 }; return { rows: [] }; } }, { id: 'a', kind: 'build' });
    await view.attach(draft);

    // The table the builder holds no grade on reads as a missing link: no kind, no count. The published one is theirs to see.
    assert.deepEqual([draft.linkedTables.get('tbl_pay').missing, draft.linkedTables.get('tbl_pay').rowCount, draft.rowCounts.tbl_pay], [true, null, undefined]);
    assert.deepEqual([draft.linkedTables.get('tbl_price').missing, draft.rowCounts.tbl_price, draft.rowCounts.tbl_own], [false, 12, 3]);

    // Its rows are never asked for: by id or by key, the builder's tool does not run.
    for (const tableId of ['tbl_pay', 'salaries']) {
        const refused = await gate.beforeCall('app_query_data', { tableId }, draft);
        assert.equal(refused.code, 'no_grade', tableId);
        assert.match(refused.error, /The table "Salaries" is not shown in your run/);
    }
    // Nor what puts the app's tables together under the owner's name.
    for (const [name, args] of [['app_query_data', { datasetId: 'ds_1' }], ['app_query_measures', { measures: ['total'] }], ['app_dry_run', {}]]) {
        assert.equal((await gate.beforeCall(name, args, draft)).code, 'no_grade', name);
    }
    assert.deepEqual(calls, []);

    // A table the builder may read is read with the builder as the viewer, so the read path's own grade check decides.
    assert.equal(await gate.beforeCall('app_query_data', { tableId: 'tbl_price' }, draft), null);
    await gate.applyCall('app_query_data', { tableId: 'tbl_price' }, { ...draft, appId: 'app_1' });
    await gate.applyCall('app_get_data_model', {}, draft);
    // One rule for every read of the run: the builder reads (readerOf), the stores stay the owner's app (userId).
    assert.deepEqual(calls, [['app_query_data', 'u_builder', 'u_owner', 'app_1'], ['app_get_data_model', 'u_builder', 'u_owner', undefined]]);
    // A tool that loaded the data model again (as the owner) does not bring the owner's view back.
    assert.deepEqual([draft.linkedTables.get('tbl_pay').missing, draft.rowCounts.tbl_pay], [true, undefined]);

    // The data check of the whole run is the owner's there too; an owner's run has no view and reads as it did.
    const { runChecks } = require('./checks.mts');
    const checked = await runChecks({ draft, builderRun: true, apply: async (name) => { calls.push([name]); return { bindings: [], actions: [] }; } });
    assert.deepEqual(checked.checks.find((c) => c.id === 'dry_run'), { id: 'dry_run', status: 'skipped', count: 0, reason: 'owner' });
    assert.ok(!calls.some(([name]) => name === 'app_dry_run'));
    const owners = makeAgentGate({ ...h, apply: async () => ({}) }, { id: 'a', kind: 'build' });
    assert.equal(await owners.beforeCall('app_query_data', { tableId: 'tbl_pay' }, { ...draft, _hiddenTables: [] }), null);
});

test('a builder whose identity cannot be read sees no linked table at all', async () => {
    const view = makeActorView('u_gone', async () => { throw new Error('no identity'); });
    const draft = { def: start(), dataModel: LINKED_MODEL, rowCounts: { tbl_pay: 12, tbl_price: 12 } };
    await view.attach(draft);
    assert.deepEqual(draft._hiddenTables.map(({ name }) => name), ['Salaries', 'Prices']);
    assert.deepEqual(draft.rowCounts, {});
    // An app without linked tables has nothing to hide: every read runs.
    const plain = { def: start(), dataModel: { tables: [LINKED_MODEL.tables[0]] }, rowCounts: { tbl_own: 3 } };
    await view.attach(plain);
    assert.equal(view.refusal('app_dry_run', {}, plain), null);
});

test('while a team run holds an app the assistant\'s own turn is refused with a sentence; with team builds off nothing is asked', async () => {
    const before = process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
    const asked = [];
    const holder = (held) => async (appId) => { asked.push(appId); return held; };
    try {
        delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED;
        assert.deepEqual(await teamRunBusy('app_1', holder('team_9')), { error: 'Several agents are building this app right now. Wait until that run has ended, or stop it.', code: 'team_run_active' });
        assert.equal(await teamRunBusy('app_1', holder(null)), null);
        assert.equal(await teamRunBusy(null, holder('team_9')), null, 'a new app has no run');
        assert.equal(await teamRunBusy('app_1', async () => { throw new Error('no database'); }), null, 'a lease that cannot be read refuses nothing');
        asked.length = 0;
        process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '0';
        assert.equal(await teamRunBusy('app_1', holder('team_9')), null);
        assert.deepEqual(asked, [], 'off: the assistant\'s turn asks the database nothing');
    } finally {
        if (before === undefined) delete process.env.STUDIO_APP_TEAM_BUILD_ENABLED; else process.env.STUDIO_APP_TEAM_BUILD_ENABLED = before;
    }
});

test('the coordinator plans through its own tool; no other agent can, and the coordinator asks nobody', async () => {
    const h = host();
    const planned = [];
    const coordinator = makeAgentGate({ ...h, plan: async (args) => { planned.push(args); return { ok: true, planned: true }; } }, { id: 'coordinator', kind: 'coordinator' });
    assert.deepEqual(await coordinator.beforeCall('app_plan_team', { summary: 'x' }, { def: start() }), { ok: true, planned: true });
    assert.deepEqual(planned, [{ summary: 'x' }]);
    assert.equal((await coordinator.beforeCall('app_ask_coordinator', { need: 'x' }, { def: start() })).code, 'not_your_tool');
});

test('every tool a team run can call is a real builder tool, and none of them finalizes, publishes or arms something', () => {
    const real = new Set(require('../../../../appStudio/builderTools').TOOL_SCHEMAS.map((t) => t.function.name));
    for (const name of tools.TEAM_TOOL_NAMES) assert.ok(real.has(name), `${name} is on a team menu but is no builder tool`);
    for (const name of ['app_finalize', 'app_propose_plan', 'app_mark_phase', 'app_screenshot', 'app_apply_template', 'app_set_trigger', 'app_set_record_trigger', 'app_set_mailbox_hook', 'app_upsert_source', 'app_run_data_job']) {
        assert.ok(!tools.TEAM_TOOL_NAMES.has(name), `${name} stays with the single assistant`);
    }
    assert.equal(tools.claimNeeded('app_upsert_table'), MODEL_CLAIM);
    assert.equal(tools.claimNeeded('app_run_tests'), TESTS_CLAIM);
    assert.equal(tools.claimNeeded('app_add_section'), null);
});

test('an agent\'s menu holds the tools of its kind and the team\'s own tool, the same array for every agent of that kind', () => {
    const menu = ['app_get_draft', 'app_add_section', 'app_set_theme', 'app_upsert_table', 'app_code_write', 'app_run_tests', 'app_finalize'].map((name) => ({ function: { name } }));
    const names = (kind) => tools.agentMenu(menu, kind).map((t) => t.function.name);
    assert.deepEqual(names('build'), ['app_get_draft', 'app_add_section', 'app_ask_coordinator']);
    assert.deepEqual(names('data'), ['app_get_draft', 'app_upsert_table', 'app_ask_coordinator']);
    assert.deepEqual(names('code'), ['app_get_draft', 'app_code_write', 'app_ask_coordinator']);
    assert.deepEqual(names('tests'), ['app_get_draft', 'app_run_tests', 'app_ask_coordinator']);
    assert.deepEqual(names('coordinator'), ['app_get_draft', 'app_add_section', 'app_set_theme', 'app_plan_team']);
    assert.equal(tools.agentMenu(menu, 'build'), tools.agentMenu(menu, 'build'), 'one array per kind: agents of a kind share a provider\'s prefix cache');
});

test('an agent is told its part, what it may change, the contract and the other parts; a fix round names the failures in its part', () => {
    const plan = {
        summary: 's', contract: 'Orders are in the table orders.', leftOut: [],
        agents: [
            { id: 'build_a', kind: 'build', title: 'Orders', brief: 'The list of orders.', screens: [{ name: 'A', id: 'scr_a' }], after: [] },
            { id: 'build_b', kind: 'build', title: 'Stock', brief: 'Stock levels.', screens: [{ name: 'B', id: 'scr_b' }], after: [] },
        ],
    };
    const note = agentNote(plan.agents[0], plan, ['screen:scr_a'], start());
    assert.ok(note.startsWith(TEAM_NOTE_PREFIX));
    assert.match(note, /YOUR PART: Orders\nThe list of orders\.\nYOU MAY CHANGE ONLY:\n- the screen "A" \(scr_a\)\n- actions you make for your own screens/);
    assert.match(note, /THE CONTRACT every agent follows:\nOrders are in the table orders\./);
    assert.match(note, /THE OTHER PARTS of this run[^\n]*\n- Stock: screens "B" \(scr_b\)/);
    assert.doesNotMatch(note, /- Orders: screens/);
    assert.match(note, /Do not call app_finalize/);

    const fix = fixNote(plan.agents[0], plan, ['screen:scr_a'], start(), {
        round: 2, findings: [{ check: 'dry_run', claim: 'screen:scr_a', text: 'The records binding of cmp_1.source failed.' }],
        requests: [{ from: 'build_b', need: 'A link to the stock screen.', part: 'A' }],
    });
    assert.match(fix, /This is round 2 of the checks of the whole app\.\nTHE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART:\n- \[dry_run\] The records binding of cmp_1\.source failed\./);
    assert.match(fix, /OTHER AGENTS ASKED THIS ABOUT YOUR PART:\n- A link to the stock screen\. \(A\)/);

    const coordinator = coordinatorNote({ maxAgents: 5, builderRun: true });
    assert.match(coordinator, /call app_plan_team ONCE, before you build anything\. A run has at most 5 agents\./);
    assert.match(coordinator, /The person is a builder of this app, not its owner/);
    assert.doesNotMatch(coordinatorNote({ maxAgents: 0, builderRun: false }), /at most|not its owner/);
});
