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
