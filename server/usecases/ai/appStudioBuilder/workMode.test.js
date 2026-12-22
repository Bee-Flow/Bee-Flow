'use strict';
/**
 * The App Studio builder's work modes (workMode.mts) and how the build loop
 * applies them (buildTools.js): the question card, the per-mode caps, discuss
 * refusing everything that is not a read, the note for the next turn, and a
 * request without a workMode changing nothing.
 *
 * Run: cd server && node --test usecases/ai/appStudioBuilder/workMode.test.js
 */
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('./workMode.mts');
const { MUTATING_TOOLS, TOOL_SCHEMAS } = require('../../../appStudio/builderTools');
const { sanitizeHistory, WORK_MODE_PREFIX } = require('./turnLoop');
const { renderWorkModeNote } = require('./turnNotes');
const { runRoundTools } = require('./buildTools');
const { classifyTurnOutcome, persistTurnSnapshot } = require('./turnClosing');

const q = (n, extra = {}) => ({ prompt: `Question ${n}?`, options: ['Yes', 'No', 'Maybe'], ...extra });
const many = (n) => ({ questions: Array.from({ length: n }, (_, i) => q(i + 1)) });
const ask = (args, o = {}) => W.askQuestions(args, { mode: 'plan', approved: false, closed: false, ...o });

test('workMode is one of describe / discuss / plan / build', () => {
    assert.deepEqual([...W.WORK_MODES], ['describe', 'discuss', 'plan', 'build']);
});

test('the question cap per mode: describe 4, plan 6, build 1, discuss and an approved plan 0', () => {
    assert.equal(ask(many(6), { mode: 'describe' }).questions.length, 4);
    assert.equal(ask(many(9), { mode: 'plan' }).questions.length, 6);
    assert.equal(ask(many(3), { mode: 'build' }).questions.length, 1);
    assert.match(ask(many(1), { mode: 'discuss' }).error, /Discuss mode/);
    assert.match(ask(many(1), { mode: 'describe', approved: true }).error, /approved/);
    assert.match(ask(many(1), { mode: 'build', approved: true }).error, /approved/);
});

test('a cut question is reported to the model so it can list it as an assumption', () => {
    const r = ask(many(6), { mode: 'describe' });
    assert.match(r.result._note, /2 question\(s\) were not shown \(limit 4\)/);
});

test('ONE question round per plan: a second call is refused and points at app_propose_plan', () => {
    const plan = ask(many(2), { mode: 'plan', closed: true });
    assert.match(plan.error, /app_propose_plan now/);
    assert.match(plan.error, /assumptions/);
    assert.match(ask(many(1), { mode: 'build', closed: true }).error, /Do not ask again/);
});

test('questions are validated and cut, not rejected: bad ones dropped, markers and (recommended) stripped', () => {
    const r = W.writeQuestions({
        questions: [
            null,
            { prompt: '   ', options: ['a', 'b'] },
            { prompt: 'No options?', options: ['only one'] },
            { prompt: '1. Who uses it?', header: '  The   users  ', options: ['- Staff (recommended)', '2) Customers', 'Everyone', 'Other', 'Fifth is cut'] },
            { prompt: 'who uses it?', options: ['dup', 'dup2'] },
            { prompt: 'Which data?', options: ['Orders', 7, 'Invoices'] },
        ],
    });
    assert.equal(r.questions.length, 2);
    assert.equal(r.questions[0].prompt, 'Who uses it?');
    assert.equal(r.questions[0].header, 'The users');
    assert.deepEqual(r.questions[0].options, ['Staff', 'Customers', 'Everyone', 'Other']);
    assert.deepEqual(r.questions[1].options, ['Orders', 'Invoices']);
    for (const x of r.questions) assert.match(x.id, /^[0-9a-f-]{36}$/);
    assert.equal('header' in r.questions[1], false);
});

test('nothing usable: null from writeQuestions, a clear error from the tool', () => {
    assert.equal(W.writeQuestions({ questions: [{ prompt: 'x', options: ['a'] }] }), null);
    assert.equal(W.writeQuestions({}), null);
    assert.equal(W.writeQuestions(null), null);
    assert.match(ask({ questions: [] }).error, /Provide 1-6 questions/);
    assert.match(ask({ questions: [] }, { mode: 'describe' }).error, /Provide 1-4 questions/);
});

test('the tool schema: questions[ {prompt, options 2..4, header?} ] with maxItems 6', () => {
    const p = W.ASK_QUESTIONS_TOOL.function.parameters;
    assert.equal(W.ASK_QUESTIONS_TOOL.function.name, 'app_ask_questions');
    assert.equal(p.properties.questions.maxItems, 6);
    const item = p.properties.questions.items;
    assert.equal(item.properties.options.minItems, 2);
    assert.equal(item.properties.options.maxItems, 4);
    assert.deepEqual(Object.keys(item.properties), ['prompt', 'options', 'header']);
});

test('discuss fails closed: every mutating tool, plan, finalize and an unknown tool are refused; reads pass', () => {
    for (const name of MUTATING_TOOLS) assert.match(W.gateWorkModeCall(name, 'discuss') || '', /Discuss mode/, name);
    for (const name of ['app_propose_plan', 'app_finalize', 'app_apply_template', 'app_save_as_template', 'app_mark_phase', 'app_set_plan', 'app_ask_questions', 'app_invented_next_year', '']) {
        assert.ok(W.gateWorkModeCall(name, 'discuss'), name);
    }
    for (const name of ['app_get_draft', 'app_query_data', 'app_dry_run', 'app_inspect_catalog', 'app_search_documents']) {
        assert.equal(W.gateWorkModeCall(name, 'discuss'), null, name);
    }
});

test('the discuss allow-list names real tools and none that mutates', () => {
    const real = new Set(TOOL_SCHEMAS.map((t) => t.function.name));
    real.add(require('./imageCropTool.mts').APP_VIEW_IMAGE);
    for (const name of W.DISCUSS_READ_TOOLS) {
        assert.ok(real.has(name) || ['app_search_documents', 'app_read_document'].includes(name), `${name} is not a tool`);
        assert.equal(MUTATING_TOOLS.has(name), false, name);
    }
});

test('planning allows inspection and decisions, and waits for approval before any build tool', () => {
    const writes = [...MUTATING_TOOLS, 'app_mark_phase', 'app_set_plan', 'app_finalize', 'app_save_as_template',
        'app_generate_image', 'app_crop_image', 'app_invented_next_year'];
    for (const mode of ['describe', 'plan']) {
        for (const name of writes) {
            assert.match(W.gateWorkModeCall(name, mode), /approve the plan/, name);
            assert.equal(W.gateWorkModeCall(name, mode, true), null, name);
            assert.equal(W.gateWorkModeCall(name, 'build'), null, name);
        }
        for (const name of [...W.DISCUSS_READ_TOOLS, 'app_ask_questions', 'app_propose_plan', 'app_code_list', 'app_code_read', 'app_code_types']) {
            assert.equal(W.gateWorkModeCall(name, mode), null, name);
        }
    }
    assert.match(W.gateWorkModeCall('app_add_screen', 'discuss', true), /Discuss mode/);
});

test('the directive: describe has the everyday-words rule, plan not; ask-first only on a fresh draft', () => {
    const base = { approved: false, fresh: false, closed: false };
    const d = W.workModeDirective({ ...base, mode: 'describe', fresh: true });
    assert.match(d, /everyday words/);
    assert.match(d, /NEW app/);
    assert.match(d, /at most 4/);
    const p = W.workModeDirective({ ...base, mode: 'plan' });
    assert.doesNotMatch(p, /everyday words/);
    assert.doesNotMatch(p, /NEW app/);
    assert.match(p, /at most 6/);
    assert.match(W.workModeDirective({ ...base, mode: 'plan', closed: true }), /spent.*app_propose_plan now/);
    assert.match(W.workModeDirective({ ...base, mode: 'build' }), /at most ONE question/);
    assert.match(W.workModeDirective({ ...base, mode: 'discuss' }), /app must stay unchanged/);
    const approved = W.workModeDirective({ ...base, mode: 'describe', approved: true });
    assert.match(approved, /approved plan/);
    assert.match(approved, /everyday words/);
    assert.doesNotMatch(W.workModeDirective({ ...base, mode: 'plan', approved: true }), /everyday words/);
});

test('the plan directive on an existing app says to look first and to plan the regrouping as moves; a new app does not get it', () => {
    const base = { approved: false, closed: false };
    for (const mode of ['plan', 'describe']) {
        const existing = W.workModeDirective({ ...base, mode, fresh: false });
        assert.match(existing, /EXISTING app/);
        assert.match(existing, /app_screenshot of the screen concerned plus its tree/);
        assert.match(existing, /`moves`/);
        assert.doesNotMatch(W.workModeDirective({ ...base, mode, fresh: true }), /EXISTING app/);
    }
    assert.doesNotMatch(W.workModeDirective({ ...base, mode: 'build', fresh: false }), /EXISTING app/);
});

const prior = [{ id: '1', prompt: 'Who uses it?', options: ['Staff', 'Customers'] }, { id: '2', prompt: 'Which data?', options: ['Orders', 'Invoices'] }];
const note = (o) => W.questionStatusNote({ prior, answeredText: '', mode: 'plan', approved: false, ...o });

test('next turn, answered on the card: do not ask again, propose the plan now', () => {
    const n = note({ answeredText: 'Q: Who uses it?\nA: Staff\n\nQ: Which data?\nA: Orders' });
    assert.match(n, /answered the 2 questions/);
    assert.match(n, /Do not ask them again/);
    assert.match(n, /app_propose_plan now/);
    assert.doesNotMatch(note({ answeredText: 'Q: Who uses it?\nA: Staff', mode: 'build' }), /app_propose_plan/);
    assert.match(note({ answeredText: 'Q: Who uses it?\nA: Staff', approved: true }), /approved plan/);
});

test('next turn, typed instead: use it, take the suggested answers, do not ask again', () => {
    const n = note({ answeredText: 'just make a simple order list' });
    assert.match(n, /1\) Who uses it\? \(suggested: Staff\)/);
    assert.match(n, /2\) Which data\? \(suggested: Orders\)/);
    assert.match(n, /instead of using the card/);
    assert.match(n, /Do not ask these again/);
});

test('no open questions: no status line', () => {
    assert.equal(note({ prior: null }), '');
    assert.equal(note({ prior: [] }), '');
});

test('the WORK MODE note is a machine note: absent without a mode, stripped from history with one', () => {
    assert.equal(renderWorkModeNote(null), null);
    const n = renderWorkModeNote({ mode: 'plan', approved: false, fresh: true, closed: false }, { priorQuestions: prior, message: 'hi' });
    assert.ok(n.startsWith(WORK_MODE_PREFIX));
    assert.match(n, /Your last turn asked/);
    assert.deepEqual(sanitizeHistory([{ role: 'user', content: n }]), []);
});

// ── The build loop ───────────────────────────────────────────────────

function loop(workMode) {
    const sent = [];
    const messages = [];
    const draftWrap = { def: { screens: [] }, userId: 'u1', appId: null, builderSessionId: 's1', _todos: [] };
    const ctx = {
        send: (name, data) => sent.push({ name, data }), sendError: () => {}, messages, draftWrap,
        modelSupportsVision: false, approvedPlanForTurn: null, writeCheckpoint: async () => {}, workMode,
    };
    const ls = { toolRefusalStreak: new Map(), pendingVisionImages: [], escalateNextRound: false, repeatedStop: null };
    const turn = { toolCallCount: 0, mutatingToolCalls: 0, builtThisTurn: false, proposedPlan: null, reviewQuestions: null, persistBroken: false };
    const call = (name, args) => ({ id: `c_${name}`, function: { name, arguments: JSON.stringify(args) } });
    return { sent, messages, draftWrap, ctx, ls, turn, call };
}
const toolMessage = (messages, i = 0) => JSON.parse(messages.filter((m) => m.role === 'tool')[i].content);
const state = (mode, o = {}) => ({ mode, approved: false, fresh: true, closed: false, ...o });

test('discuss: a mutating call is refused, the draft is untouched and no draft event goes out', async () => {
    const t = loop(state('discuss'));
    const before = JSON.stringify(t.draftWrap.def);
    const mutated = await runRoundTools(t.turn, [t.call('app_add_screen', { name: 'Home' }), t.call('app_finalize', {}), t.call('app_made_up', {})], t.ctx, t.ls);
    assert.equal(mutated, false);
    assert.equal(JSON.stringify(t.draftWrap.def), before);
    for (let i = 0; i < 3; i++) assert.match(toolMessage(t.messages, i).error, /Discuss mode/);
    assert.equal(t.sent.some((e) => e.name === 'draft'), false);
    assert.equal(t.turn.mutatingToolCalls, 0);
});

test('discuss: a read still runs', async () => {
    const t = loop(state('discuss'));
    await runRoundTools(t.turn, [t.call('app_get_draft', {})], t.ctx, t.ls);
    assert.equal(toolMessage(t.messages).error, undefined);
});

test('an accepted card sends review_questions once, records the questions and stops the rest of the round', async () => {
    const t = loop(state('describe'));
    await runRoundTools(t.turn, [t.call('app_ask_questions', many(6)), t.call('app_ask_questions', many(2)), t.call('app_add_screen', { name: 'Home' })], t.ctx, t.ls);
    const events = t.sent.filter((e) => e.name === 'review_questions');
    assert.equal(events.length, 1);
    assert.deepEqual(Object.keys(events[0].data), ['questions']);
    assert.equal(events[0].data.questions.length, 4);
    for (const x of events[0].data.questions) assert.deepEqual(Object.keys(x).sort(), ['id', 'options', 'prompt']);
    assert.deepEqual(t.turn.reviewQuestions, events[0].data.questions);
    assert.equal(toolMessage(t.messages, 0).awaitingAnswers, true);
    assert.match(toolMessage(t.messages, 1).error, /Wait for the user/);
    assert.match(toolMessage(t.messages, 2).error, /Wait for the user/);
    assert.equal(t.sent.some((e) => e.name === 'draft'), false);
});

test('a second round is refused in the loop and sends no card', async () => {
    const t = loop(state('plan', { closed: true }));
    await runRoundTools(t.turn, [t.call('app_ask_questions', many(2))], t.ctx, t.ls);
    assert.match(toolMessage(t.messages).error, /app_propose_plan now/);
    assert.equal(t.sent.some((e) => e.name === 'review_questions'), false);
    assert.equal(t.turn.reviewQuestions, null);
});

test('build caps the card at one question', async () => {
    const t = loop(state('build'));
    await runRoundTools(t.turn, [t.call('app_ask_questions', many(3))], t.ctx, t.ls);
    assert.equal(t.turn.reviewQuestions.length, 1);
});

test('without a workMode nothing changes: the question tool is unknown and a mutating call goes through the normal path', async () => {
    const t = loop(null);
    await runRoundTools(t.turn, [t.call('app_ask_questions', many(2)), t.call('app_get_draft', {})], t.ctx, t.ls);
    assert.match(toolMessage(t.messages, 0).error, /Unknown app builder tool/);
    assert.equal(toolMessage(t.messages, 1).error, undefined);
    assert.equal(t.sent.some((e) => e.name === 'review_questions'), false);
    assert.equal(t.turn.reviewQuestions, null);
});

test('a proposed plan blocks a second card and further writes even in a build or a legacy turn', async () => {
    for (const wm of [state('plan'), state('build'), state('describe', { approved: true }), null]) {
        const t = loop(wm);
        const card = { planId: 'p1', plan: {} };
        t.turn.proposedPlan = card;
        t.ctx.applyCall = () => assert.fail('the call must not reach the builder');
        const calls = [t.call('app_ask_questions', many(2)), t.call('app_add_screen', { name: 'Home' }), t.call('app_propose_plan', { title: 'Second' })];
        assert.equal(await runRoundTools(t.turn, calls, t.ctx, t.ls), false);
        for (const i of calls.keys()) assert.match(toolMessage(t.messages, i).error, /already proposed a plan/);
        assert.equal(t.turn.proposedPlan, card);
        assert.equal(t.sent.some((e) => e.name === 'review_questions'), false);
    }
});

test('Data planning only offers checks or changes held for the user, and a held card ends the round', async () => {
    const t = loop(state('plan'));
    t.ctx.dataView = 'table';
    t.ctx.toolNameSet = new Set(['app_model_shape', 'app_upsert_table', 'app_set_recipe']);
    const reached = [];
    t.ctx.applyCall = async name => { reached.push(name); return { ok: true }; };
    const calls = [
        t.call('app_model_shape', { tableId: 'orders' }),
        t.call('app_set_shell', { style: 'rail' }),
        t.call('app_upsert_table', { key: 'orders', fields: [{ key: 'title', type: 'text' }] }),
        t.call('app_set_recipe', { tableId: 'orders', steps: [] }),
        t.call('app_model_shape', { tableId: 'orders' }),
    ];
    assert.equal(await runRoundTools(t.turn, calls, t.ctx, t.ls), false);
    assert.deepEqual(reached, ['app_model_shape']);
    assert.match(toolMessage(t.messages, 1).error, /this data view/);
    assert.match(toolMessage(t.messages, 2).error, /Build mode/);
    assert.equal(t.turn.heldChange.name, 'app_set_recipe');
    assert.equal(t.sent.filter(e => e.name === 'review_questions').length, 1);
    assert.match(toolMessage(t.messages, 4).error, /confirmation/);
    assert.equal(t.turn.mutatingToolCalls, 0);
});

test('Data previews cannot enqueue a job or trigger the automatic draft save of a source change', () => {
    assert.equal(W.isDataPreview('app_run_data_job', { mode: 'trial' }), true);
    assert.equal(W.isDataPreview('app_run_data_job', { status: true }), true);
    assert.equal(W.isDataPreview('app_run_data_job', { mode: 'run' }), false);
    assert.equal(W.isDataPreview('app_upsert_source', { dryRun: true }), false);
    assert.equal(W.isDataPreview('app_set_shell', {}), false);
});

test('discuss wins over an approved plan in the directive: no "build it" next to a gate that refuses writes', () => {
    const d = W.workModeDirective({ mode: 'discuss', approved: true, fresh: false, closed: false });
    assert.match(d, /app must stay unchanged/);
    assert.doesNotMatch(d, /build it/);
});

test('the auto-finalize net respects read-only modes and open cards even after exhausting the round budget', async () => {
    const { runAutoFinalizeNet } = require('./turnClosing');
    const turn = { iter: 99, lastFinalized: false, persistBroken: false, proposedPlan: null, modelEndedTurn: true, builtThisTurn: true, reviewQuestions: null };
    const draftWrap = { appId: 'app_1', def: {}, dataModel: null, datasetIds: [], _ownerDatatables: [] };
    const sent = [];
    const opts = { draftWrap, iterationBudget: 10, approvedPlanForTurn: null, send: (name, data) => sent.push({ name, data }), sendError: (code) => sent.push({ name: 'error', code }) };
    const untouched = { continuation: null, budgetExhausted: false };
    for (const workMode of ['discuss', 'describe', 'plan']) {
        assert.deepEqual(await runAutoFinalizeNet(turn, { ...opts, workMode }), untouched);
    }
    for (const card of [{ reviewQuestions: [{ id: '1' }] }, { heldChange: {} }, { proposedPlan: {} }]) {
        assert.deepEqual(await runAutoFinalizeNet({ ...turn, ...card }, { ...opts, workMode: 'build' }), untouched);
    }
    assert.equal(sent.length, 0);
});

test('a valid definition cannot turn a failed test run into a saved or checked success at the round limit', async () => {
    const { runAutoFinalizeNet } = require('./turnClosing');
    const { finishAnswer } = require('./buildAnswer.mts');
    const { emptyDefinition } = require('../../../appStudio/componentSpecs');
    const turn = { iter: 20, lastFinalized: false, builtThisTurn: false, modelEndedTurn: false, mutatingToolCalls: 0,
        testRun: { verdict: 'error', summary: { total: 3, error: 3, passed: 0 }, failures: [], mutationsBefore: 0 } };
    const draftWrap = { appId: 'app_1', def: emptyDefinition('CRM'), dataModel: null };
    const sent = [];
    const opts = { draftWrap, workMode: 'build', locale: 'en', compactAnswer: true, iterationBudget: 20, approvedPlanForTurn: null,
        send: (name, data) => sent.push({ name, data }), sendError: code => sent.push({ name: 'error', code }), proseParts: [] };
    await runAutoFinalizeNet(turn, opts);
    await finishAnswer(turn, opts);
    assert.equal(turn.lastFinalized, false);
    assert.equal(sent.length, 1);
    assert.match(opts.proseParts.join(' '), /0 of 3 tests passed/);
    assert.doesNotMatch(opts.proseParts.join(' '), /saved|checked your draft|validates/i);
});

test('a staged change cannot be committed by closing an unapproved turn', async () => {
    const { runAutoFinalizeNet } = require('./turnClosing');
    const { startVisualDraft, visualDraft } = require('../../../appStudio/code/visualDraft.mts');
    const draftWrap = { def: { title: 'Original' }, version: 3 };
    startVisualDraft(draftWrap, draftWrap.def, draftWrap.version, []);
    draftWrap.def.title = 'Pending';
    await runAutoFinalizeNet({ modelEndedTurn: true, builtThisTurn: true }, {
        draftWrap, workMode: 'plan', approvedPlanForTurn: null, iterationBudget: 10,
        send: () => assert.fail('an unapproved edit cannot be published to the editor'),
    });
    assert.equal(visualDraft(draftWrap), undefined);
    assert.equal(draftWrap.def.title, 'Original');
    assert.equal(draftWrap.version, 3);
});

// ── The turn's end ───────────────────────────────────────────────────

const OUTCOME_ARGS = { awaitingPlan: false, continuation: null, budgetExhausted: false };

test('an open card classifies the turn awaiting_questions', () => {
    assert.equal(classifyTurnOutcome({ lastFinalized: false, reviewQuestions: [{}] }, OUTCOME_ARGS), 'awaiting_questions');
    assert.equal(classifyTurnOutcome({ lastFinalized: false, reviewQuestions: null }, OUTCOME_ARGS), 'incomplete');
});

async function snapshotOf(turn, { priorSnapshot = null, isApproval = false, approvedPlanForTurn = null } = {}) {
    const studioAppStore = require('../../../stores/studioAppStore');
    const orig = studioAppStore.setBuilderSession;
    let saved = null;
    studioAppStore.setBuilderSession = async (_a, _u, body) => { saved = body; return { ok: true }; };
    try {
        await persistTurnSnapshot(
            { lastFinalized: false, proposedPlan: null, reviewQuestions: null, lastValidation: null, ...turn },
            {
                draftWrap: { appId: 'app_1', builderSessionId: 's1', def: { screens: [] }, _turnMessage: 'x' }, userId: 'u1', history: [],
                inboundImages: [], effectiveMessage: 'hi', proseParts: [], resolvedTier: 'smart', approvedPlanForTurn,
                isApproval, priorSnapshot, continuation: null,
            },
        );
    } finally { studioAppStore.setBuilderSession = orig; }
    return saved;
}

test('a replacement plan waits for its own approval and an approved plan can continue', async () => {
    const approvedPlanForTurn = { title: 'First' };
    const proposedPlan = { planId: 'p2', plan: { title: 'Replacement' } };
    const pending = await snapshotOf({ proposedPlan }, { approvedPlanForTurn });
    assert.deepEqual(pending.pendingPlan, proposedPlan);
    assert.equal(pending.approvedPlan, undefined);
    const accepted = await snapshotOf({}, { priorSnapshot: pending, isApproval: true, approvedPlanForTurn: proposedPlan.plan });
    assert.equal(accepted.pendingPlan, undefined);
    assert.deepEqual(accepted.approvedPlan, proposedPlan.plan);
});

test('the snapshot keeps the open card and marks the plan\'s question round as spent', async () => {
    const reviewQuestions = [{ id: 'a', prompt: 'Who?', options: ['A', 'B'] }];
    const snap = await snapshotOf({ reviewQuestions });
    assert.deepEqual(snap.reviewQuestions, reviewQuestions);
    assert.deepEqual(snap.questionsMeta, { round: 1 });
});

test('the next turn closes the card but keeps the mark; a proposed plan, an approval or a finalize starts a new cycle', async () => {
    const priorSnapshot = { questionsMeta: { round: 1 }, reviewQuestions: [{ id: 'a' }] };
    const kept = await snapshotOf({}, { priorSnapshot });
    assert.equal('reviewQuestions' in kept, false);
    assert.deepEqual(kept.questionsMeta, { round: 1 });
    assert.equal('questionsMeta' in await snapshotOf({ proposedPlan: { planId: 'p', plan: {} } }, { priorSnapshot }), false);
    assert.equal('questionsMeta' in await snapshotOf({}, { priorSnapshot, isApproval: true }), false);
    assert.equal('questionsMeta' in await snapshotOf({ lastFinalized: true }, { priorSnapshot }), false);
});

test('a session without a work mode leaves both keys out', async () => {
    const snap = await snapshotOf({});
    assert.equal('reviewQuestions' in snap, false);
    assert.equal('questionsMeta' in snap, false);
});

// ── The prompt ───────────────────────────────────────────────────────

test('the tools array: unchanged without a workMode, plus app_ask_questions in EVERY mode (one cached menu)', async () => {
    // No database: the three best-effort lookups the assembly makes are stubbed.
    require('../../../stores/configStore').getConfig = async () => null;
    require('../../../stores/automationStore').getAutomationsForUser = async () => [];
    require('../../../automation/builderDocumentCatalog').buildDocumentCatalogForUser = async () => [];
    const { assembleTurnPrompt } = require('./promptAssembly');
    const { emptyDefinition } = require('../../../appStudio/componentSpecs');
    const run = (workMode, priorSnapshot = null) => assembleTurnPrompt({
        send: () => {}, userId: 'u1', modelId: 'claude-sonnet-5-5', resolvedTier: 'smart',
        draftWrap: { def: emptyDefinition('T'), userId: 'u1' }, priorSnapshot, isApproval: false, planMode: 'always', workMode,
        editorContext: null, inboundImages: [], modelSupportsVision: true, effectiveMessage: 'Build me an order app',
    });
    const names = (r) => r.tools.map((t) => t.function?.name || t.name);
    const base = await run(undefined);
    assert.equal(names(base).includes('app_ask_questions'), false);
    assert.equal(base.workModeState, null);
    assert.equal(JSON.stringify(base.messages).includes(WORK_MODE_PREFIX), false);
    const menus = [];
    for (const mode of W.WORK_MODES) {
        const r = await run(mode);
        menus.push(JSON.stringify(r.tools));
        assert.deepEqual(names(r), [...names(base), 'app_ask_questions']);
        assert.equal(r.workModeState.mode, mode);
        assert.equal(r.workModeState.fresh, true);
        assert.equal(r.workModeState.closed, false);
        // the system prefix is the same text with or without a mode
        assert.equal(r.messages[0].content, base.messages[0].content);
        assert.ok(r.messages.at(-1).content.includes(WORK_MODE_PREFIX));
    }
    assert.equal(new Set(menus).size, 1);
    const spent = await run('plan', { questionsMeta: { round: 1 }, reviewQuestions: [{ prompt: 'Who?', options: ['A', 'B'] }] });
    assert.equal(spent.workModeState.closed, true);
    assert.match(spent.messages.at(-1).content, /Your last turn asked: 1\) Who\?/);
});

test('a small model (core menu) in a plan-first mode can call every app_* tool its turn notes name', async () => {
    require('../../../stores/configStore').getConfig = async () => null;
    require('../../../stores/automationStore').getAutomationsForUser = async () => [];
    require('../../../automation/builderDocumentCatalog').buildDocumentCatalogForUser = async () => [];
    const { assembleTurnPrompt } = require('./promptAssembly');
    const { emptyDefinition } = require('../../../appStudio/componentSpecs');
    // Two screens: an EXISTING app, so the plan-first note carries the redesign rule.
    const existing = () => {
        const def = emptyDefinition('Orders');
        def.screens.push({ ...def.screens[0], id: 'scr_second', name: 'Second' });
        return def;
    };
    const run = ({ workMode, def, priorSnapshot = null, message = 'Make the layout more logical' }) => assembleTurnPrompt({
        send: () => {}, userId: 'u1', modelId: 'claude-haiku-4-5', resolvedTier: 'fast',
        draftWrap: { def, userId: 'u1' }, priorSnapshot, isApproval: false, planMode: W.asksFirst(workMode) ? 'always' : 'never', workMode,
        editorContext: null, inboundImages: [], modelSupportsVision: true, effectiveMessage: message,
    });
    const approvedPlan = { title: 'Regroup', summary: 'Tidy', screens: [{ name: 'Home', purpose: 'p', contents: 'c', moves: [{ what: 'a', from: 'b', to: 'c' }] }] };
    const conflicting = await run({
        workMode: 'plan', def: existing(),
        priorSnapshot: { approvedPlan, pendingPlan: { plan: { ...approvedPlan, title: 'Replacement' } } },
    });
    assert.equal(conflicting.approvedPlanForTurn, null, 'older consent cannot apply to a pending replacement');
    const cases = [
        { workMode: 'plan', def: existing() },
        { workMode: 'describe', def: existing() },
        { workMode: 'plan', def: emptyDefinition('New') },
        { workMode: 'plan', def: existing(), priorSnapshot: { questionsMeta: { round: 1 } } },
        { workMode: 'plan', def: existing(), priorSnapshot: { reviewQuestions: [{ prompt: 'Who?', options: ['A', 'B'] }] }, message: 'Q: Who?\nA: A' },
        { workMode: 'build', def: existing(), priorSnapshot: { approvedPlan } },
        { workMode: 'plan', def: existing(), priorSnapshot: { approvedPlan: { ...approvedPlan, design: { direction: 'calm' } } } },
    ];
    for (const c of cases) {
        const r = await run(c);
        assert.equal(r.profile.toolset, 'core', 'the case exercises the small-model menu');
        const notes = String(r.messages.at(-1).content);
        const named = [...new Set(notes.match(/\bapp_[a-z_]+/g) || [])];
        const missing = named.filter((n) => !r.toolNameSet.has(n));
        assert.deepEqual(missing, [], `${c.workMode}: the notes name tools the menu does not offer`);
    }
    // The plan tools join on EVERY work-mode turn, so switching mode keeps one cached menu.
    const menus = new Set();
    for (const mode of W.WORK_MODES) menus.add(JSON.stringify((await run({ workMode: mode, def: existing() })).tools));
    assert.equal(menus.size, 1);
    // Without a work mode the small model keeps its reduced menu.
    const plain = await run({ workMode: undefined, def: existing() });
    assert.equal(plain.toolNameSet.has('app_propose_plan'), false);
});
