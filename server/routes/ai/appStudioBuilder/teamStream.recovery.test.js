'use strict';

// Real team scheduling, gates, isolated app store and checks. Only the model
// is scripted. No shared Redis or provider is involved.
delete process.env.REDIS_URL;
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, say, part, screenOf, lastToolResult, gate, COORDINATOR } = require('./teamStream.testkit');

const kit = useTeamKit();
let appId;
before(async () => { appId = await kit.setup(); }, { timeout: 120_000 });
beforeEach(() => {
    kit.reset();
    process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '1';
});
after(() => kit.close());

const busy = async () => { throw new Error('Subscription API error 429: private provider detail'); };
const section = name => call('app_add_section', ctx => ({ screenId: ctx.screen(name), name }));
const parts = [
    ['Overview', ['Dashboard']],
    ['Customer records', ['Customers']],
    ['Sales pipeline', ['Leads', 'Pipeline']],
    ['Customer service', ['Calendar', 'Tickets']],
    ['Sales reports', ['Quotes', 'Reports']],
];

function emptyScreens(ctx) {
    const text = JSON.parse(ctx.text).at(-1).content;
    assert.match(text, /\[STUDIO SCREENS\]/);
    return JSON.parse(text.split('\n').find(line => line.startsWith('[{"screenId":')));
}

function populate(name, tableId) {
    return call('app_add_components', ctx => {
        const screenId = ctx.screen(name);
        const target = emptyScreens(ctx).find(item => item.screenId === screenId);
        assert.ok(target?.parentId, 'the current draft names the correct section for ' + name);
        const components = [{ type: 'text', props: { text: 'Records for ' + name } }];
        if (tableId) {
            assert.ok(ctx.text.includes(tableId), 'the new table is part of the screen builder’s actual context');
            components.push({ type: 'table', props: { source: { kind: 'records', tableId }, columns: [{ key: 'name' }, { key: 'status' }] } });
        }
        return { parentId: target.parentId, components };
    });
}

test('seven parts deliver eight CRM screens despite a busy provider and repeated optional read refusals', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'CRM with eight screens.',
        data: { brief: 'Create a customer list and add two sample customers.' },
        parts: parts.map(([title, screens], i) => ({ id: 'group' + i, title, brief: title, screens: screens.map(name => ({ name })) })),
        tests: { brief: 'Review the saved checks.' },
    }), say('Building the CRM.'));
    let tableId;
    kit.play(part('Data model'), call('app_upsert_table', {
        key: 'customers', name: 'Customers', fields: [{ key: 'name', type: 'text' }, { key: 'status', type: 'text' }],
    }), call('app_seed_records', ctx => {
        tableId = lastToolResult(ctx).tableId;
        assert.match(tableId, /^tbl_/);
        return { tableId, records: [{ name: 'Example A', status: 'Active' }, { name: 'Example B', status: 'New' }] };
    }), say('Created customers.'));
    for (const [title, screens] of parts) {
        const steps = [];
        if (title === 'Customer service') steps.push(busy);
        for (const name of screens) {
            steps.push(section(name), (send, ctx) => populate(name, name === 'Customers' ? tableId : undefined)(send, ctx));
            if (name === 'Leads') {
                // Multiple calls in one response can arrive even after the
                // model menu changes. Never mark a refused read as a pass.
                steps.push(async send => {
                    for (let i = 0; i < 4; i++) send('tool_use', { id: 'bad-' + i, name: 'app_dry_run', input: { screenId: 'stale-' + i } });
                    send('done', { prompt_tokens: 10, completion_tokens: 5 });
                });
            }
        }
        kit.play(part(title), ...steps, say('Built.'));
    }
    kit.play(part('Tests'), call('app_list_tests', {}), say('Reviewed.'));
    const result = await kit.run(appId, 'Build an eight-screen CRM.');
    assert.equal(result.status, 200);
    const summary = result.events.find(e => e.event === 'team_summary').data;
    const app = await kit.app(appId);
    assert.equal(lastToolResult(kit.seen.filter(r => r.who === part('Data model')).at(-1)).inserted, 2);
    const table = screenOf(app, 'Customers').sections.flatMap(s => s.children).find(c => c.type === 'table');
    assert.equal(table?.props.source.tableId, tableId);
    for (const name of parts.flatMap(([, names]) => names)) {
        const nodes = screenOf(app, name)?.sections.flatMap(s => s.children);
        assert.ok(nodes?.some(c => c.props.text === 'Records for ' + name), name);
    }
    assert.deepEqual([summary.agents, summary.finished, summary.failed], [7, 7, 0]);
    assert.equal(summary.checks.find(c => c.id === 'planned_screens').status, 'ok');
    assert.equal(summary.checks.find(c => c.id === 'dry_run').status, 'ok');
    assert.equal(result.events.find(e => e.event === 'done').data.finalized, true);
    const retry = kit.seen.find(r => r.who === part('Sales pipeline') && r.text.includes('[STUDIO CHECK]'));
    assert.ok(retry);
    assert.ok(!retry.tools.includes('app_dry_run'));
    assert.equal(emptyScreens(retry).length, 1, 'the next request only points to the remaining empty screen');
    assert.match(retry.text, /check_deferred/);
    assert.ok(kit.seen.some(r => r.who === part('Tests')));
});

test('a busy part reports its wait, resumes automatically and lands without duplicating any operation', { timeout: 30_000 }, async t => {
    const { TeamRun } = require('../../../usecases/ai/appStudioBuilder/team/teamRun.mts');
    const started = gate(), queued = gate();
    // Keep the accepted call open until the waiting event reaches the real
    // stream. No timing assumption about the provider retry delay.
    const emit = TeamRun.prototype.emit;
    t.mock.method(TeamRun.prototype, 'emit', function (row, patch, step) {
        emit.call(this, row, patch, step);
        if (row.id === 'build_tasks' && patch?.waitingForModel) queued.open();
    });
    t.signal.addEventListener('abort', () => { started.open(); queued.open(); }, { once: true });
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A work calendar.',
        parts: ['Events', 'Tasks'].map(name => ({ id: name.toLowerCase(), title: name, brief: name, screens: [{ name }] })),
    }), say('Building.'));
    kit.play(part('Events'), async (send, ctx) => {
        started.open();
        await queued.waiting;
        await section('Events')(send, ctx);
    }, populate('Events'), say('Built.'));
    kit.play(part('Tasks'), async () => { await started.waiting; await busy(); }, section('Tasks'), populate('Tasks'), say('Built.'));
    const result = await kit.run(appId, 'Add tasks and events.');
    const rows = result.events.filter(e => e.event === 'team_agent' && e.data.id === 'build_tasks').map(e => e.data);
    const waiting = rows.findIndex(row => row.waitingForModel);
    assert.ok(waiting >= 0);
    assert.equal(rows[waiting].steps, 0);
    assert.equal(rows[waiting + 1].waitingForModel, false);
    assert.equal(rows.at(-1).state, 'done');
    assert.equal(rows.at(-1).steps, 2);
    assert.equal(result.events.find(e => e.event === 'team_summary').data.finished, 2);
    assert.equal(screenOf(await kit.app(appId), 'Tasks').sections.flatMap(s => s.children).length, 1);
});

test('persistent provider limits leave the part untouched and explain why dependent tests could not start', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A new archive and its checks.',
        parts: [{ id: 'archive', title: 'Archive', brief: 'An archive', screens: [{ name: 'Archive' }] }],
        tests: { brief: 'Check the archive.' },
    }), say('Building.'));
    kit.play(part('Archive'), section('Archive'), busy, busy, busy);
    const result = await kit.run(appId, 'Build an archive and check it.');
    assert.equal(result.status, 200);
    const rows = new Map(result.events.filter(e => e.event === 'team_agent').map(e => [e.data.id, e.data]));
    assert.deepEqual(rows.get('build_archive').error, { key: 'studio_team.why_model_busy' });
    assert.equal(rows.get('tests').state, 'skipped');
    assert.ok(!screenOf(await kit.app(appId), 'Archive').sections.some(s => s.name === 'Archive'));
    assert.doesNotMatch(result.text, /private provider detail/);
    assert.match(result.text, /limiting requests|beperkte het aantal verzoeken/);
});

test('a provider limit while completing empty screens keeps the real cause and the gap in the summary', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A new contacts list.',
        parts: [{ id: 'contacts', title: 'Contacts', brief: 'Customer details', screens: [{ name: 'Contacts' }] }],
    }), say('Building.'));
    kit.play(part('Contacts'), section('Contacts'), say('Done.'), busy, busy, busy);
    const result = await kit.run(appId, 'Add a contacts list.');
    const row = result.events.filter(e => e.event === 'team_agent' && e.data.id === 'build_contacts').at(-1).data;
    assert.equal(row.state, 'failed');
    assert.deepEqual(row.error, { key: 'studio_team.why_model_busy' });
    const summary = result.events.find(e => e.event === 'team_summary').data;
    assert.equal(summary.finished, 0);
    assert.ok(summary.left.some(note => note.key === 'studio_team.left_screen_empty' && note.vars.screen === 'Contacts'));
    assert.doesNotMatch(result.text, /private provider detail/);
});

test('a provider error after emitting a proposed write cannot execute or replay the interrupted response', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A new price list.',
        parts: [{ id: 'prices', title: 'Prices', brief: 'Prices', screens: [{ name: 'Prices' }] }],
    }), say('Building.'));
    kit.play(part('Prices'), (send, ctx) => {
        send('tool_use', { id: 'partial', name: 'app_add_section', input: { screenId: ctx.screen('Prices'), name: 'Incomplete response' } });
        send('error', { status: 429, message: 'private provider detail' });
    });
    const result = await kit.run(appId, 'Add a price list.');
    const row = result.events.filter(e => e.event === 'team_agent' && e.data.id === 'build_prices').at(-1).data;
    assert.equal(row.state, 'failed');
    assert.equal(row.steps, 0);
    assert.deepEqual(row.error, { key: 'studio_team.why_model_busy' });
    assert.equal(kit.seen.filter(r => r.who === part('Prices')).length, 1);
    assert.ok(!screenOf(await kit.app(appId), 'Prices').sections.some(s => s.name === 'Incomplete response'));
    assert.doesNotMatch(result.text, /private provider detail/);
});

test('a corrected data check clears the warning and keeps the read available', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A new deals list.',
        parts: [{ id: 'deals', title: 'Deals', brief: 'Deals', screens: [{ name: 'Deals' }] }],
    }), say('Building.'));
    kit.play(part('Deals'), call('app_dry_run', { screenId: 'stale' }),
        call('app_dry_run', ctx => ({ screenId: ctx.screen('Deals') })), section('Deals'), populate('Deals'), say('Built.'));
    const result = await kit.run(appId, 'Show deals.');
    const rounds = kit.seen.filter(r => r.who === part('Deals'));
    assert.match(rounds[1].text, /\[STUDIO CHECK\] The data check failed/);
    assert.doesNotMatch(rounds[2].text, /\[STUDIO CHECK\]/);
    assert.ok(rounds.every(r => r.tools.includes('app_dry_run')));
    assert.equal(result.events.find(e => e.event === 'team_summary').data.finished, 1);
});

test('repeated refused writes still end the part, discard its changes and identify the failed step', async () => {
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A list of renewals.',
        parts: [{ id: 'renewals', title: 'Renewals', brief: 'Renewals', screens: [{ name: 'Renewals' }] }],
    }), say('Building.'));
    kit.play(part('Renewals'), section('Renewals'), ...Array.from({ length: 4 }, (_, i) =>
        call('app_add_components', { parentId: 'private-invalid-' + i, components: [{ type: 'text', props: { text: 'Not applied' } }] })));
    const result = await kit.run(appId, 'Add a renewals list.');
    const row = result.events.filter(e => e.event === 'team_agent' && e.data.id === 'build_renewals').at(-1).data;
    assert.equal(row.state, 'failed');
    assert.deepEqual(row.error, { key: 'studio_team.why_placement' });
    assert.ok(!screenOf(await kit.app(appId), 'Renewals').sections.some(s => s.name === 'Renewals'));
    assert.doesNotMatch(result.text, /private-invalid-/);
});

test('a React menu is built by the code part and placed on the assigned page by the screen part', { timeout: 90_000 }, async () => {
    const { appSource } = require('../../../appStudio/code/code.testkit.mts');
    const source = appSource({ '{ useState }': 'react' }, `export default function AccountMenu() {
    const [page, select] = useState("Dashboard");
    return <main><nav aria-label="Account">
        {["Dashboard", "Customers", "Reports"].map(name =>
            <button type="button" key={name} onClick={() => select(name)}>{name}</button>)}
    </nav><h1>{page}</h1></main>;
}`);
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'A React account menu.',
        code: { brief: 'Create AccountMenu for local navigation.' },
        parts: [{ id: 'desk', title: 'Account desk', brief: 'Place AccountMenu.', usesCode: true, screens: [{ name: 'Accounts' }] }],
    }), say('Building the menu.'));
    kit.play(part('Code components'), call('app_code_component', { name: 'AccountMenu', source }), say('Built AccountMenu.'));
    kit.play(part('Account desk'), call('app_code_screen', ctx => ({
        screenId: ctx.screen('Accounts'), name: 'Accounts', component: 'AccountMenu',
    })), say('Placed the menu.'));
    const result = await kit.run(appId, 'Add a React navigation menu to Accounts.');
    const writer = kit.seen.find(r => r.who === part('Code components'));
    assert.ok(writer?.tools.includes('app_code_component'));
    assert.match(writer.text, /app_code_edit/);
    assert.doesNotMatch(writer.text, /app_code_screen|app_code_render|app_set_shell|app_run_tests|app_bind_action/);
    const summary = result.events.find(e => e.event === 'team_summary').data;
    assert.equal(summary.finished, 2);
    assert.equal(summary.checks.find(c => c.id === 'code_build').status, 'ok');
    assert.equal(summary.checks.find(c => c.id === 'planned_screens').status, 'ok');
    const app = await kit.app(appId);
    const screen = screenOf(app, 'Accounts');
    assert.equal(screen.kind, 'code');
    assert.equal(screen.sections[0].children[0].props.component, 'AccountMenu');
    assert.equal(app.definition.codeComponents.AccountMenu.entry, 'components/AccountMenu/index.tsx');
});

test('three failing CRM checks go to the action owner once, then the original tests pass', async () => {
    const title = 'Customer scoring';
    const score = value => ({ kind: 'static', value });
    kit.play(COORDINATOR, call('app_plan_team', {
        summary: 'Calculate and check customer scores.',
        parts: [{ id: 'score', title, brief: title, screens: [{ name: 'Scores' }] }],
        tests: { brief: 'Check the customer score.' },
    }), say('Building.'));
    let actionId;
    kit.play(part(title), section('Scores'), populate('Scores'), call('app_set_action', {
        action: { kind: 'sequence', steps: [{ kind: 'set_variable', name: 'score', value: score(0) }] },
    }), say('Built.'), call('app_update_step', ctx => {
        const note = JSON.parse(ctx.text).find(message => message.content?.includes('THE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART'));
        const checks = [...note.content.matchAll(/<app-data source="app_run_tests">\n(.+)\n<\/app-data>/g)].map(m => JSON.parse(m[1]));
        const exact = checks.find(c => c.expect?.op === 'is');
        assert.ok(exact, 'the owner needs the expected value to repair the action');
        return { actionId: exact.target.slice('action:'.length), path: 'steps[0]', patch: { value: score(exact.expect.value) } };
    }), say('Corrected the score.'));
    kit.play(part('Tests'), async send => {
        const actions = (await kit.app(appId)).definition.actions;
        actionId = Object.keys(actions).find(id => actions[id].steps?.[0]?.name === 'score');
        assert.ok(actionId);
        for (const [op, value] of [['is', 8], ['gt', 7], ['gte', 8]]) {
            send('tool_use', { id: 'test_' + op, name: 'app_upsert_test', input: {
                kind: 'action', target: { actionId }, name: 'Expected score ' + op,
                spec: { expect: [{ path: 'vars.score', op, value }] },
            } });
        }
        send('done', { prompt_tokens: 10, completion_tokens: 5 });
    }, say('Saved the checks.'));
    const result = await kit.run(appId, 'Add a scoring screen and three checks.');
    const savedAction = lastToolResult(kit.seen.filter(r => r.who === part(title))[3]);
    assert.ok(actionId, JSON.stringify(savedAction));
    const checks = result.events.filter(e => e.event === 'team_checks').map(e => e.data.checks.find(c => c.id === 'tests'));
    assert.deepEqual(checks.map(c => [c.status, c.count]), [['failed', 3], ['ok', 0]]);
    const repairs = kit.seen.filter(r => r.text.includes('THE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART'));
    assert.deepEqual([...new Set(repairs.map(r => r.who))], [part(title)]);
    assert.ok(repairs[0].text.includes('action:' + actionId));
    const note = JSON.parse(repairs[0].text).find(message => message.content?.includes('THE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART'));
    assert.match(note.content, /<app-data source="app_run_tests">/);
    assert.match(note.content, /"expect":\{"op":"is","value":8\}/);
    assert.doesNotMatch(result.text, /"expect":|"actual":/);
    const summary = result.events.find(e => e.event === 'team_summary').data;
    assert.deepEqual([summary.rounds, summary.finished, summary.failed], [1, 2, 0]);
    assert.deepEqual(summary.left, []);
});
