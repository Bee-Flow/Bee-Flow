/**
 * genui-eval: the scoring, the report and the CLI plan, offline. The recorded model outputs in
 * fixture.replay.json are replayed through the real validators (nothing is called over the network).
 *
 * Run: cd server && node --test scripts/genui-eval/genuiEval.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const FIXTURE = path.join(__dirname, 'fixture.replay.json');
const CHAT_FIXTURE = path.join(__dirname, 'fixture.chat.replay.json');
const load = (/** @type {string} */ name) => import(`./${name}.mts`);

test('there are 24 distinct prompts, with text-only ones among them', async () => {
    const { PROMPTS } = await load('prompts');
    assert.equal(PROMPTS.length, 24);
    assert.equal(new Set(PROMPTS.map((/** @type {{id: string}} */ p) => p.id)).size, 24);
    const text = PROMPTS.filter((/** @type {{expect: string}} */ p) => p.expect === 'text');
    assert.ok(text.length >= 3);
    for (const p of PROMPTS) if (p.expect === 'ui') assert.ok(p.widgets.length > 0, p.id);
});

test('replay scores each recorded run against the real validators', async () => {
    const { replayFile } = await load('run');
    const { runs } = await replayFile(FIXTURE);
    const byId = Object.fromEntries(runs.map((/** @type {any} */ r) => [r.promptId, r]));

    const ok = byId['weather-en'].score;
    assert.deepEqual([ok.calledUi, ok.tool, ok.decisionOk, ok.rightTool, ok.valid, ok.firstTryValid, ok.repairs], [true, 'show_ui', true, true, true, true, 0]);

    const repaired = byId['chart-en'].score;
    assert.deepEqual([repaired.valid, repaired.firstTryValid, repaired.repairs], [true, false, 1]);
    assert.equal(repaired.tokensIn, 300);
    assert.equal(repaired.tokensOut, 110);
    assert.equal(repaired.latencyMs, 1700);
    assert.ok(byId['chart-en'].errors.length > 0, 'the validation error of the first attempt is kept');

    const text = byId['text-fact-nl'].score;
    assert.deepEqual([text.calledUi, text.tool, text.decisionOk, text.rightTool, text.valid], [false, null, true, true, null]);

    const missed = byId['kpi-nl'].score;
    assert.deepEqual([missed.calledUi, missed.decisionOk, missed.rightTool], [false, false, false]);

    const gaveUp = byId['table-en'].score;
    assert.deepEqual([gaveUp.valid, gaveUp.repairs, gaveUp.firstTryValid], [false, 2, false]);
    assert.equal(byId['table-en'].turns.length, 3);

    const overUsed = byId['text-explain-en'].score;
    assert.deepEqual([overUsed.calledUi, overUsed.valid, overUsed.decisionOk, overUsed.rightTool], [true, true, false, false]);

    assert.match(byId['timeline-en'].failure, /no further turn/);
    assert.equal(byId['timeline-en'].score.valid, false);
});

test('the summary and the Markdown table carry the percentages', async () => {
    const { replayFile } = await load('run');
    const { summarize, markdownReport } = await load('score');
    const { runs } = await replayFile(FIXTURE);
    const [row] = summarize(runs);
    assert.equal(row.model, 'fake-model');
    assert.equal(row.format, 'json');
    assert.equal(row.runs, 7);
    // decision ok: weather, chart, text-fact, table (called UI) = 4 of 7 (kpi missed, explain over-used, timeline failed)
    assert.equal(row.decisionPct, 57.1);
    assert.equal(row.rightToolPct, 57.1);
    // called UI: weather, chart, table, explain, timeline = 5; valid after repairs: weather, chart, explain = 3
    assert.equal(row.validPct, 60);
    assert.equal(row.firstTryPct, 40);
    assert.equal(row.failures, 1);
    const md = markdownReport(runs, ['a note']);
    assert.match(md, /\| fake-model \| json \| 7 \| 57\.1% \| 57\.1% \| 60% \| 40% \|/);
    assert.match(md, /a note/);
});

test('the chat format runs on the real prompt: the default system prompt, the shared card rules and the full tool set', async () => {
    const { loadFormat, ALL_FORMATS } = await load('formats');
    assert.ok(ALL_FORMATS.includes('chat'));
    const loaded = await loadFormat('chat');
    assert.ok(loaded.ok, loaded.reason);
    const { setup } = loaded;
    const { SURFACE_GUIDANCE } = require('../../core/conversation/surfaceGuidance.mts');
    const { DEFAULT_SYSTEM_PROMPT } = require('../../usecases/ai/directChat/systemPrompt.js');
    assert.ok(setup.system.includes(DEFAULT_SYSTEM_PROMPT.slice(0, 400)), 'the direct-chat prompt, not a stand-in');
    assert.ok(setup.system.endsWith(SURFACE_GUIDANCE), 'with the block the chat appends');
    const names = setup.tools.map((/** @type {{ function: { name: string } }} */ t) => t.function.name);
    for (const name of ['ask_user', 'show_ui', 'show_chart', 'show_table', 'web_search', 'create_spreadsheet']) assert.ok(names.includes(name), name);
    assert.ok(setup.uiTools.has('ask_user') && setup.uiTools.has('show_chart'));
    assert.ok(!setup.uiTools.has('web_search') && !setup.uiTools.has('create_spreadsheet'), 'the other tools are not interfaces');
});

test('the chat prompts add implicit requests and hard negatives; a question that blocks goes through ask_user', async () => {
    const { PROMPTS, CHAT_PROMPTS, promptsFor, expectedTools } = await load('prompts');
    assert.equal(promptsFor('json').length, 24, 'the other formats keep their 24');
    const chat = promptsFor('chat');
    assert.equal(chat.length, PROMPTS.length + CHAT_PROMPTS.length);
    assert.equal(new Set(chat.map((/** @type {{id: string}} */ p) => p.id)).size, chat.length);
    const positives = CHAT_PROMPTS.filter((/** @type {{expect: string}} */ p) => p.expect === 'ui');
    const negatives = CHAT_PROMPTS.filter((/** @type {{expect: string}} */ p) => p.expect === 'text');
    assert.ok(positives.length >= 6 && negatives.length >= 10, `${positives.length} positives, ${negatives.length} negatives`);
    for (const p of positives) {
        assert.doesNotMatch(p.text, /\b(chart|table|card|grafiek|tabel|kaart|timeline|tijdlijn|dashboard)\b/i, `${p.id} does not name the form`);
        assert.ok(p.widgets.length > 0, p.id);
    }
    const byId = Object.fromEntries(CHAT_PROMPTS.map((/** @type {{id: string}} */ p) => [p.id, p]));
    assert.deepEqual(expectedTools(byId['news-today-nl'], 'chat'), ['show_list'], 'headlines of today are a list card, unasked');
    assert.match(byId['news-today-nl'].text, /https:\/\/example\.org\/nieuws\//, 'with the sources the card has to keep');
    assert.deepEqual(expectedTools(byId['weather-short-nl'], 'chat'), ['show_forecast'], 'a one-line weather question is a forecast card');
    for (const id of ['form-en', 'form-nl']) {
        const form = PROMPTS.find((/** @type {{id: string}} */ p) => p.id === id);
        assert.deepEqual(expectedTools(form, 'chat'), ['ask_user']);
        assert.ok(!expectedTools(form, 'widgets').includes('show_record'), 'a record card is not a form');
    }
});

test('replay of the chat format scores the decision: a card unasked, a form that blocks, text that stays text', async () => {
    const { replayFile } = await load('run');
    const { runs, notes } = await replayFile(CHAT_FIXTURE);
    assert.deepEqual(notes, []);
    const byId = Object.fromEntries(runs.map((/** @type {any} */ r) => [r.promptId, r]));
    const of = (/** @type {string} */ id) => { const s = byId[id].score; return [s.calledUi, s.tool, s.decisionOk, s.rightTool, s.valid]; };

    assert.deepEqual(of('revenue-quarters-en'), [true, 'show_chart', true, true, true], 'an implicit chart');
    assert.deepEqual(of('book-dinner-en'), [true, 'ask_user', true, true, true], 'a blocking question');
    assert.deepEqual(of('form-en'), [true, 'ask_user', true, true, true]);
    assert.deepEqual(of('neg-summarise-en'), [false, null, true, true, null]);
    assert.deepEqual(of('neg-email-nl'), [false, null, true, true, null]);
    assert.deepEqual(of('neg-two-numbers-en'), [false, null, true, true, null]);
    assert.deepEqual(of('neg-copy-list-en'), [true, 'show_list', false, false, true], 'a card for a list to paste is the wrong decision');
    assert.deepEqual(of('neg-file-en'), [false, 'create_spreadsheet', true, true, null], 'a file through its own tool is not a card');
    assert.equal(byId['neg-file-en'].turns.length, 2, 'the run goes on after a tool that is not an interface');
    assert.deepEqual(of('customer-lookup-nl'), [true, 'show_table', true, false, true], 'the right decision with the wrong widget');
});

test('the visual format loads show_visual, and a module\'s other exports are left alone', async () => {
    const { loadFormat } = await load('formats');
    const loaded = await loadFormat('visual');
    assert.ok(loaded.ok, loaded.reason);
    assert.deepEqual([...loaded.setup.uiTools], ['show_visual']);
    // An async export whose name ends in "Tools" used to be called without arguments: its rejection ended the run.
    await new Promise((resolve) => setImmediate(resolve));
});

test('a spent budget stops the run before another call', async () => {
    const { driveRun, newBudget, BudgetStop } = await load('score');
    const { loadFormat } = await load('formats');
    const { PROMPTS } = await load('prompts');
    const loaded = await loadFormat('json');
    assert.ok(loaded.ok);
    let calls = 0;
    const complete = async () => { calls += 1; return { text: 'hi', toolCalls: [], tokensIn: 600, tokensOut: 500 }; };
    const budget = newBudget(1000, 10);
    await driveRun(PROMPTS[0], loaded.setup, 'm', complete, { budget });
    await assert.rejects(driveRun(PROMPTS[1], loaded.setup, 'm', complete, { budget }), BudgetStop);
    assert.equal(calls, 1);
});

test('the CLI parses its flags and the dry run plans without calling anything', async () => {
    const { parseArgs, main } = await load('run');
    const opts = parseArgs(['--models', 'a,b', '--formats', 'json', '--max-tokens', '5000', '--max-calls', '7', '--dry-run']);
    assert.deepEqual([opts.models, opts.formats, opts.maxTokens, opts.maxCalls, opts.dryRun], [['a', 'b'].map(String), ['json'], 5000, 7, true]);
    assert.throws(() => parseArgs(['--formats', 'nope']), /Unknown format/);
    assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);

    const original = console.log;
    const lines = /** @type {string[]} */ ([]);
    console.log = (/** @type {string} */ l) => { lines.push(l); };
    try { assert.equal(await main(['--formats', 'json', '--dry-run']), 0); } finally { console.log = original; }
    assert.match(lines[0], /Plan: 1 model\(s\) x 1 format\(s\) x 24 prompt\(s\) = 24 runs/);
});

test('a model name picks its provider', async () => {
    const { resolveProvider } = await load('providers');
    assert.equal(resolveProvider('claude-haiku-5-5').provider, 'anthropic');
    assert.equal(resolveProvider('gpt-5').provider, 'openai');
    assert.equal(resolveProvider('mistral-large-latest').provider, 'mistral');
    assert.equal(resolveProvider('gemini-3-flash').provider, 'google');
    assert.deepEqual(resolveProvider('compat:llama3.1'), { provider: 'compat', name: 'llama3.1' });
    assert.throws(() => resolveProvider('mystery'), /Cannot tell/);
});
