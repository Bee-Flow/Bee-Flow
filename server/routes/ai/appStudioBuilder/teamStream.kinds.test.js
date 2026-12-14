'use strict';
/**
 * A team run over the real route (./teamStream.testkit.js): the agents that write beside the
 * definition (the data model, code files, saved tests), and where a team may build at all.
 *
 *   - in a round of fixes the data model agent works alone and first, and what it renamed reaches
 *     the agents after it in the contract they read;
 *   - a data model agent that did not finish: its tables stay and are named, and the agents that
 *     waited for it say so in a sentence the reader's language has;
 *   - a code agent that did not finish: its files are put back; a tests agent that did not
 *     finish: the tests it saved are named;
 *   - what the saved session offers is what the route starts: one rule for the switch.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/teamStream.kinds.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { useTeamKit, call, fill, say, untilStopped, gate, part, screenOf, sectionNames, COORDINATOR, OWNER } = require('./teamStream.testkit');
const { ORG } = require('../../../testUtils/studioAppBuilders');

const kit = useTeamKit();
let appId = '';

before(async () => { appId = await kit.setup(); }, { timeout: 120_000 });
after(() => kit.close());
beforeEach(() => {
    kit.reset();
    process.env.STUDIO_APP_TEAM_BUILD_ENABLED = '1';
    delete process.env.STUDIO_APP_TEAM_FIX_ROUNDS;
    delete process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED;
});

const onePart = (title) => ({ id: title.toLowerCase(), title, brief: `The ${title} screen.`, screens: [{ name: title }] });
const mark = (title) => call('app_add_section', (ctx) => ({ screenId: ctx.screen(title), name: `${title} by its agent` }));
const summaryOf = (res) => res.events.find((e) => e.event === 'team_summary').data;
const rowsOf = (res) => new Map(res.events.filter((e) => e.event === 'team_agent').map((e) => [e.data.id, e.data]));
const dataModel = async () => (await require('../../../stores/studioAppDataStore').getDataModel(appId, OWNER.id)).model;
const tableOf = async (name) => (await dataModel()).tables.find((t) => t.name === name);
const FIX = 'THE CHECKS OF THE WHOLE APP FOUND THIS IN YOUR PART';
const keptRun = async () => (await kit.session(appId)).messages.at(-1).teamRun;

/** Stop the run once `atWork` says an agent waits for its model, and wait until the server has ended it. */
async function stopWhen(atWork, message) {
    const ended = kit.untilReleased();
    const stop = new AbortController();
    const running = kit.run(appId, message, { signal: stop.signal }).catch((e) => e);
    await Promise.race([atWork.waiting, running.then((r) => { throw new Error(`the run ended before the agent was at work: ${r.text ?? r}`); })]);
    stop.abort();
    await running;
    await ended;
}

test('in a round of fixes the data model agent works alone and first, and the field it renamed reaches the next agent in its contract', async () => {
    const tools = require('../../../appStudio/builderTools');
    const real = tools.applyToolCall;
    let failing = true;
    // The data check of the whole app reports the board's action as failing, until its agent looked at it.
    tools.applyToolCall = async (name, args, draft) => (name !== 'app_dry_run' ? real(name, args, draft) : {
        ok: !failing, bindings: [],
        actions: failing ? Object.entries(draft.def.actions || {}).filter(([, a]) => /^Card moved/.test(a.message || '')).map(([actionId]) => ({ actionId, step: 'create_record', ok: false, errors: ['writes a field that does not exist'] })) : [],
    });
    const seenWhileDataFixed = { board: null, inFlight: null };
    const boardFixes = () => kit.seen.filter((s) => s.who === part('Board') && s.text.includes(FIX));
    try {
        kit.play(COORDINATOR, call('app_plan_team', {
            summary: 'Cards.', contract: 'Cards live in the table cards with the field title.',
            data: { brief: 'A table cards with a text field title.' }, parts: [onePart('Board')],
        }), say('Two agents.'));
        kit.play(part('Data model'),
            call('app_upsert_table', { key: 'cards', name: 'Cards', fields: [{ key: 'title', type: 'text' }] }),
            say('Made the table.'),
            // The round of fixes: the board's agent asked for another name of the field.
            async (onEvent) => {
                seenWhileDataFixed.board = boardFixes().length;
                seenWhileDataFixed.inFlight = kit.flight.now;
                const cards = await tableOf('Cards');
                await call('app_upsert_table', { tableId: cards.id, fields: [{ fieldId: cards.fields.find((f) => f.key === 'title').id, key: 'subject', type: 'text' }] })(onEvent);
            },
            say('Renamed the field.'));
        kit.play(part('Board'),
            mark('Board'), fill(),
            call('app_set_action', { action: { kind: 'toast', message: 'Card moved' } }),
            call('app_ask_coordinator', { need: 'The field title of cards must be called subject.', part: 'cards', about: 'data' }),
            say('Built the board.'),
            async (onEvent) => { failing = false; await say('Looked at the action.')(onEvent); });
        const res = await kit.run(appId, 'Build a board of cards');
        assert.equal(res.status, 200, res.text);

        assert.equal(summaryOf(res).rounds, 1);
        assert.deepEqual([seenWhileDataFixed.board, seenWhileDataFixed.inFlight], [0, 1], 'while the data model agent fixed, no other agent had asked its model: it worked alone');
        const dataFix = kit.seen.find((s) => s.who === part('Data model') && s.text.includes('OTHER AGENTS ASKED THIS ABOUT YOUR PART'));
        assert.match(dataFix.text, /The field title of cards must be called subject\./, 'a need for the data model went to the agent that owns it');
        assert.deepEqual((await tableOf('Cards')).fields.map((f) => f.key).filter((k) => k === 'title' || k === 'subject'), ['subject']);
        // The board's agent started after it, on what it saved, and reads the new name where its plan had the old one.
        assert.equal(boardFixes().length, 1);
        assert.match(boardFixes()[0].text, /Cards live in the table cards with the field title\./);
        assert.match(boardFixes()[0].text, /CHANGED BY THE DATA MODEL AGENT SINCE THIS PLAN WAS WRITTEN[^"]*- The field \\"title\\" of the table \\"cards\\" is now called \\"subject\\"\./);
        assert.match(boardFixes()[0].text, /subject/, 'and its draft state shows the field as it is now');
        assert.deepEqual(sectionNames(screenOf(await kit.app(appId), 'Board')), ['Board by its agent']);
    } finally {
        tools.applyToolCall = real;
    }
});

test('a data model agent that was stopped: the table it made stays and the person is told which; the agents that waited did not start', async () => {
    const dataAtWork = gate();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'A ledger.', data: { brief: 'A table ledger.' }, parts: [onePart('Books')] }), say('Two agents.'));
    kit.play(part('Data model'), call('app_upsert_table', { key: 'ledger', name: 'Ledger', fields: [{ key: 'amount', type: 'number' }] }), untilStopped(dataAtWork.open));
    kit.play(part('Books'), mark('Books'), fill(), say('Built.'));
    await stopWhen(dataAtWork, 'Build a ledger with its books');

    assert.ok(await tableOf('Ledger'), 'a table is made in the database when the agent makes it: it stays');
    const kept = await keptRun();
    assert.deepEqual(kept.agents.map((a) => [a.id, a.state]), [['coordinator', 'done'], ['data', 'stopped'], ['build_books', 'stopped']]);
    const stays = kept.result.left.find((l) => l.key === 'studio_team.left_data_stays');
    assert.deepEqual(stays?.vars, { tables: 'ledger' }, 'the summary names what stays');
    assert.equal(kit.seen.filter((s) => s.who === part('Books')).length, 0);
    assert.deepEqual(sectionNames(screenOf(await kit.app(appId), 'Books')), []);
});

test('a data model agent that failed: the agents that waited for it are skipped, with the reason as a sentence by key', async () => {
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'Stock.', data: { brief: 'A table stock.' }, parts: [onePart('Shelves')] }), say('Two agents.'));
    // Its model keeps failing: every round the builder tries ends in an error.
    const down = async () => { throw new Error('upstream unavailable'); };
    kit.play(part('Data model'), ...Array.from({ length: 30 }, () => down));
    kit.play(part('Shelves'), mark('Shelves'), fill(), say('Built.'));
    const res = await kit.run(appId, 'Build a stock list with shelves');
    assert.equal(res.status, 200, res.text);
    const rows = rowsOf(res);
    assert.equal(rows.get('data').state, 'failed');
    assert.match(rows.get('data').error.key, /^studio_team\.why_/, 'why it failed is a sentence the card can say in the reader\'s language');
    assert.deepEqual([rows.get('build_shelves').state, rows.get('build_shelves').error], ['skipped', { key: 'studio_team.why_waits', vars: { agent: { key: 'studio_team.kind_data' } } }]);
    assert.equal(kit.seen.filter((s) => s.who === part('Shelves')).length, 0);
    const left = summaryOf(res).left.filter((l) => l.key === 'studio_team.left_agent_failed');
    assert.deepEqual(left.map((l) => l.vars.agent), [{ key: 'studio_team.kind_data' }, 'Shelves'], 'the agents are named by key or by the title the person gave');
    assert.ok(left.every((l) => typeof l.vars.reason === 'object' && /^studio_team\./.test(l.vars.reason.key)), 'and the reason inside is a sentence by key too');
});

test('a code agent that was stopped leaves no file behind: the code is put back as it was before the run', async () => {
    process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
    const code = require('../../../appStudio/code/codeTree.mts').defaultCodeStore();
    const paths = async () => (await code.listFiles(appId)).map((f) => f.path).sort();
    await code.writeFile({ orgId: ORG, appId, path: 'lib/kept.ts', text: 'export const kept = 1;\n', userId: OWNER.id, origin: 'person' });
    const codeAtWork = gate();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'A chart.', code: { brief: 'A chart component.' }, parts: [onePart('Charts')] }), say('Two agents.'));
    kit.play(part('Code components'),
        // What its tools do when they run: a file is stored at once, another is changed.
        async (onEvent) => {
            await code.writeFile({ orgId: ORG, appId, path: 'components/Chart/index.tsx', text: 'export default function Chart() { return null; }\n', userId: OWNER.id, origin: 'ai' });
            await code.writeFile({ orgId: ORG, appId, path: 'lib/kept.ts', text: 'export const kept = 2; // half done\n', userId: OWNER.id, origin: 'ai' });
            await call('app_code_list', {})(onEvent);
        },
        untilStopped(codeAtWork.open));
    kit.play(part('Charts'), mark('Charts'), fill(), say('Built.'));
    await stopWhen(codeAtWork, 'Add charts with a chart component');

    assert.deepEqual(await paths(), ['lib/kept.ts'], 'the file the agent added is gone');
    assert.equal((await code.readFile(appId, 'lib/kept.ts')).text, 'export const kept = 1;\n', 'and the one it changed is as it was');
    const kept = await keptRun();
    assert.equal(kept.agents.find((a) => a.id === 'code').state, 'stopped');
    assert.deepEqual(kept.result.left.find((l) => l.key === 'studio_team.left_code_back')?.vars, { count: 2 });
});

test('a tests agent that was stopped: the test it saved stays, and the person is told its name', async () => {
    const testsAtWork = gate();
    kit.play(COORDINATOR, call('app_plan_team', { summary: 'A form.', parts: [onePart('Form')], tests: { brief: 'Test the save action.' } }), say('Two agents.'));
    kit.play(part('Form'), mark('Form'), fill(), call('app_set_action', { action: { kind: 'toast', message: 'Saved the form' } }), say('Built.'));
    kit.play(part('Tests'),
        async (onEvent) => {
            const actions = Object.entries((await kit.app(appId)).definition.actions);
            const [actionId] = actions.find(([, a]) => a.message === 'Saved the form');
            await call('app_save_test', { actionId, name: 'the form saves', expect: [{ path: 'ok', op: 'is', value: true }] })(onEvent);
        },
        untilStopped(testsAtWork.open));
    await stopWhen(testsAtWork, 'Add a form and test its save action');

    const kept = await keptRun();
    assert.equal(kept.agents.find((a) => a.id === 'tests').state, 'stopped');
    assert.deepEqual(kept.result.left.find((l) => l.key === 'studio_team.left_tests_stay')?.vars, { names: 'the form saves' });
    assert.deepEqual(sectionNames(screenOf(await kit.app(appId), 'Form')), ['Form by its agent'], 'the part that had landed stays');
});

test('what the saved session offers is what the route starts: an organisation that turned the team off is offered none and refused in a sentence', async () => {
    const { teamBuildSwitch } = require('../../../appStudio/teamBuildPolicy.mts');
    await teamBuildSwitch.setForOrganization(ORG, false);
    try {
        const session = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
        assert.equal(session.body.team, undefined, 'not offered');
        const res = await kit.run(appId, 'Build a shop');
        assert.equal(res.status, 404, res.text);
        assert.deepEqual(res.body, { error: 'Building with a team is turned off for this app.', code: 'team_build_off' });
        assert.equal(kit.seen.length, 0);
    } finally {
        await teamBuildSwitch.setForOrganization(ORG, null);
    }
    const again = await kit.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: OWNER });
    assert.deepEqual(again.body.team, { enabled: true });
    kit.play(COORDINATOR, say('Nothing to do.'));
    assert.equal((await kit.run(appId, 'What is in this app?')).status, 200, 'offered again, and started');
});
