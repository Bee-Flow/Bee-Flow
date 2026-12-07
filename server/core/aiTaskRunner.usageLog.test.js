/**
 * A scheduled cowork run settles its usage via the SAME path as
 * interactive chats: usageStore.logUsage, with the owner and the already
 * resolved effective org as attribution. Before this existed, the non-agent
 * path of executeTask never reached ai_usage_log: zero cost, no PAYG
 * billing, no org dashboard: a silent quota bypass.
 *
 * Three properties are pinned here:
 *   1. the right fields (user/org/model/source/tokens) reach the sink,
 *      exactly once per run;
 *   2. a failing usage log lets the run succeed anyway: bookkeeping is not a gatekeeper;
 *   3. the failure path still bills the tokens already burned, and a run that
 *      stalls before the first model call logs NO empty line.
 *
 * Run: node --test --test-force-exit core/aiTaskRunner.usageLog.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../testUtils/stubRequire');

// ── Muteerbare toestand per scenario ────────────────────
const logged = [];          // entries die de usage-sink bereikten
let usageSinkDown = false;  // true → logUsage reject (zoals bij een kapotte DB)
let modelForTier = 'model-x';
let script = [];            // adapter.chat-antwoorden; een Error-entry gooit

const storeCalls = [];
const fakeStore = {
    markRunning: async () => { storeCalls.push('markRunning'); },
    markCompleted: async () => { storeCalls.push('markCompleted'); },
    markError: async () => { storeCalls.push('markError'); },
    advanceSchedule: async () => { storeCalls.push('advanceSchedule'); },
    updateTask: async () => { storeCalls.push('updateTask'); },
};

function resetScenario() {
    logged.length = 0;
    storeCalls.length = 0;
    usageSinkDown = false;
    modelForTier = 'model-x';
    script = [];
}

/** @type {Record<string, unknown>[]} */
const sentOptions = [];

const restore = installResolveStub({
    '../stores/coworkStore': {
        markRunning: async () => {}, markCompleted: async () => {},
        markError: async () => {}, getDueTasks: async () => [],
        updateTask: async () => {}, advanceSchedule: async () => {},
    },
    '../db': { pool: { query: async () => ({ rows: [] }) } },
    '../stores/terminationStore': { logTermination: async () => {} },
    // Tier resolution is pinned elsewhere (tierContext test); here a
    // fixed outcome suffices so the test is about attribution.
    './llm/modelResolver': {
        resolveModelForTier: async () => modelForTier,
        resolveEffectiveOrgId: async () => 'org-eff',
        // The admin's tier setting, which a scheduled run honours (not the built-in default).
        getTierConfig: async () => ({ maxTokens: 40000, temperature: 0.3 }),
        TIER_DEFAULTS: { fast: {}, thinking: {} },
    },
    './aiAgent': {
        getProviderForModel: async () => ({ providerType: 'stub', url: 'http://stub', apiKey: 'k' }),
    },
    './providers': {
        getAdapter: () => ({
            chat: async (/** @type {unknown} */ _k, /** @type {unknown} */ _u, /** @type {unknown} */ _m, /** @type {unknown} */ _msgs, /** @type {Record<string, unknown>} */ options) => {
                sentOptions.push(options);
                const step = script.shift();
                if (!step) throw new Error('unexpected adapter call');
                if (step instanceof Error) throw step;
                return step;
            },
        }),
    },
    './integrations/integrationTools': {
        getIntegrationTools: async () => ({ tools: [] }),
        buildToolHint: async () => '',
    },
    './tools/toolDispatcher': { executeTool: async () => 'ok' },
    '../integrations/agentSearchTools': { AGENT_SEARCH_TOOLS: [] },
    '../stores/notificationStore': { createNotification: async () => {} },
    '../utils/appPaths': { coworkTaskPath: (id) => `/app/cowork/${id}` },
    // DE sink. Async-body draait synchroon tot de eerste await, dus `logged`
    // is gevuld zodra executeTask resolvet; de flush hieronder is extra marge.
    '../stores/usageStore': {
        logUsage: async (entry) => {
            if (usageSinkDown) throw new Error('usage sink down');
            logged.push(entry);
        },
    },
});

const { executeTask } = require('./aiTaskRunner');

const flush = () => new Promise((r) => setImmediate(r));

test('een cowork-run logt verbruik onder eigenaar en effectieve org, precies één keer', async () => {
    resetScenario();
    script = [{ content: 'Klaar.', usage: { prompt_tokens: 7, completion_tokens: 5 } }];

    await executeTask(
        { id: 'cw1', userId: 'u1', modelTier: 'fast', title: 'Ochtendbriefing', prompt: 'Doe iets.' },
        { store: fakeStore },
    );
    await flush();

    assert.strictEqual(logged.length, 1, 'precies één usage-regel per run');
    const entry = logged[0];
    assert.strictEqual(entry.user_id, 'u1');
    assert.strictEqual(entry.organization_id, 'org-eff', 'de al opgeloste effectieve org, niet iets nieuws');
    assert.strictEqual(entry.model, 'model-x');
    assert.strictEqual(entry.source, 'cowork');
    assert.strictEqual(entry.agent_type, 'cowork');
    assert.strictEqual(entry.conversation_id, 'cw1');
    assert.strictEqual(entry.prompt_tokens, 7);
    assert.strictEqual(entry.completion_tokens, 5);
    assert.strictEqual(entry.total_tokens, 12);
    assert.ok(entry.duration_ms >= 0);
    assert.ok(storeCalls.includes('markCompleted'), 'de run slaagt');
    assert.ok(!storeCalls.includes('markError'));
});

test('a run answers within the cap the admin set on its tier, not the built-in default', async () => {
    resetScenario();
    sentOptions.length = 0;
    script = [{ content: 'Klaar.', usage: { prompt_tokens: 1, completion_tokens: 1 } }];
    await executeTask({ id: 'cw9', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Doe iets.' }, { store: fakeStore });
    await flush();
    assert.strictEqual(sentOptions[0].maxTokens, 40000);
    assert.strictEqual(sentOptions[0].temperature, 0.3);
});

test('elke run logt onder source cowork: de runner kent geen tweede soort meer', async () => {
    resetScenario();
    script = [{ content: 'Klaar.', usage: { prompt_tokens: 2, completion_tokens: 1 } }];

    await executeTask(
        { id: 'rt1', userId: 'u2', modelTier: 'fast', title: 'T', prompt: 'Doe iets.' },
        { store: fakeStore },
    );
    await flush();

    assert.strictEqual(logged.length, 1);
    assert.strictEqual(logged[0].source, 'cowork');
    assert.strictEqual(logged[0].agent_type, 'cowork');
});

test('een falende usage-log laat de run gewoon slagen', async () => {
    resetScenario();
    usageSinkDown = true;
    script = [{ content: 'Klaar.', usage: { prompt_tokens: 3, completion_tokens: 3 } }];

    await executeTask(
        { id: 'cw2', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Doe iets.' },
        { store: fakeStore },
    );
    await flush();

    assert.strictEqual(logged.length, 0, 'de sink lag eruit');
    assert.ok(storeCalls.includes('markCompleted'), 'boekhouding is geen poortwachter: de run slaagt toch');
    assert.ok(!storeCalls.includes('markError'), 'een log-fout mag nooit als run-fout eindigen');
});

test('een run die halverwege faalt rekent de al verbrande tokens alsnog af', async () => {
    resetScenario();
    script = [
        {
            content: '',
            toolCalls: [{ id: 'tc1', function: { name: 'zoek', arguments: '{}' } }],
            usage: { prompt_tokens: 30, completion_tokens: 4 },
        },
        new Error('provider down'),
    ];

    await executeTask(
        { id: 'cw3', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Doe iets.' },
        { store: fakeStore },
    );
    await flush();

    assert.ok(storeCalls.includes('markError'), 'de run faalt echt');
    assert.strictEqual(logged.length, 1, 'het foutpad logt, en maar één keer');
    assert.strictEqual(logged[0].prompt_tokens, 30);
    assert.strictEqual(logged[0].completion_tokens, 4);
    assert.strictEqual(logged[0].source, 'cowork');
});

test('een run die vóór de eerste model-call strandt logt géén lege regel', async () => {
    resetScenario();
    modelForTier = null; // tier-resolutie mislukt → error vóór enige adapter-call

    await executeTask(
        { id: 'cw4', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Doe iets.' },
        { store: fakeStore },
    );
    await flush();

    assert.ok(storeCalls.includes('markError'));
    assert.strictEqual(logged.length, 0, 'niets verbruikt → niets te loggen');
});

test.after(() => restore());

test('the run log lines name the task by id, never by its title (user content)', async () => {
    resetScenario();
    script = [{ content: 'Klaar.', usage: { prompt_tokens: 1, completion_tokens: 1 } }];
    const lines = [];
    const orig = { log: console.log, info: console.info, warn: console.warn };
    console.log = console.info = console.warn = (...a) => { lines.push(a.map(String).join(' ')); };
    try {
        await executeTask(
            { id: 'cw-title', userId: 'u1', modelTier: 'fast', title: 'Salaris Jan Dekker', prompt: 'Doe iets.' },
            { store: fakeStore },
        );
        await flush();
    } finally {
        Object.assign(console, orig);
    }
    const runner = lines.filter((l) => l.includes('[AITaskRunner]'));
    assert.ok(runner.some((l) => l.includes('cw-title')), 'the id is logged');
    assert.ok(!runner.some((l) => l.includes('Jan Dekker')), 'the title is not');
});

test('the usage row names the history run markRunning opened (run_id)', async () => {
    resetScenario();
    script = [{ content: 'Done.', usage: { prompt_tokens: 2, completion_tokens: 1 } }];
    const store = { ...fakeStore, markRunning: async () => 'cowork-run-1' };

    await executeTask({ id: 'cw9', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.' }, { store });
    await flush();

    assert.strictEqual(logged.length, 1);
    assert.strictEqual(logged[0].run_id, 'cowork-run-1');
    assert.strictEqual(logged[0].user_id, 'u1');
    assert.strictEqual(logged[0].organization_id, 'org-eff');
    assert.notStrictEqual(require('../shared/usageAreas').areaOf(logged[0].source), 'other');
});

test('a store that hands back no run id leaves run_id null', async () => {
    resetScenario();
    script = [{ content: 'Done.', usage: { prompt_tokens: 2, completion_tokens: 1 } }];
    await executeTask({ id: 'cw10', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.' }, { store: fakeStore });
    await flush();
    assert.strictEqual(logged[0].run_id, null);
});

// ── The claim and the time limit of a plain-prompt run ──────────────────
// (in this file because it has the runner's harness: the store is handed in,
// the adapter answers from `script`.)

test('a refused claim (null) runs nothing: no model call, no outcome, no failure, no usage', async () => {
    resetScenario();
    script = []; // an adapter call would throw 'unexpected adapter call' and end in markError
    const store = { ...fakeStore, markRunning: async () => { storeCalls.push('markRunning'); return null; } };

    await executeTask({ id: 'cw11', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.', repeatInterval: 'daily' }, { store, due: true });
    await flush();

    assert.deepStrictEqual(storeCalls, ['markRunning'], 'another attempt holds this schedule: nothing is written here');
    assert.strictEqual(logged.length, 0);
});

test('the tick asks for a schedule that is still due; a run-now does not', async () => {
    resetScenario();
    const asked = [];
    const store = { ...fakeStore, markRunning: async (id, opts) => { asked.push(opts); return null; } };

    await executeTask({ id: 'cw12', userId: 'u1', title: 'T', prompt: 'Do it.' }, { store, due: true });
    await executeTask({ id: 'cw12', userId: 'u1', title: 'T', prompt: 'Do it.' }, { store, manual: true });

    assert.deepStrictEqual(asked, [{ triggerKind: 'schedule', due: true }, { triggerKind: 'manual', due: false }]);
});

test('a run past its time limit starts no further tool call or model round, and fails with the reason', async () => {
    resetScenario();
    const errors = [];
    const store = { ...fakeStore, markError: async (id, err) => { storeCalls.push('markError'); errors.push(err); } };
    // The first model round outlives the limit and then asks for a tool; the second round must never be asked for.
    const slow = new Promise((resolve) => setTimeout(() => resolve({
        content: null, toolCalls: [{ id: 'c1', function: { name: 'outlook_search', arguments: '{}' } }],
        usage: { prompt_tokens: 4, completion_tokens: 2 },
    }), 60));
    script = [slow, { content: 'Too late.', usage: { prompt_tokens: 1, completion_tokens: 1 } }];

    await executeTask({ id: 'cw13', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.', repeatInterval: 'daily' }, { store, due: true, maxMs: 20 });
    await flush();

    assert.strictEqual(script.length, 1, 'the second model round was never started');
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].name, 'RunDeadlineError');
    assert.match(errors[0].message, /it took longer than a run may take/);
    assert.ok(!storeCalls.includes('markCompleted'));
    assert.ok(storeCalls.includes('advanceSchedule'), 'a repeating item still moves on to its next moment');
    assert.strictEqual(logged.length, 1, 'the tokens of the round that did run are still accounted for');
});

test('an item with an approved plan runs as its plan: no model call of the prompt path, and the plan path claims it', async () => {
    resetScenario();
    script = []; // the prompt path would call the adapter and fail on 'unexpected adapter call'
    const asked = [];
    // The plan path asks the store for the approved plan after the claim; a refused claim ends it there.
    const store = { ...fakeStore, getApprovedPlan: async () => ({ id: 'plan-1' }), markRunning: async (id, opts) => { asked.push([id, opts]); return null; } };

    await executeTask({ id: 'cw14', userId: 'u1', title: 'T', prompt: 'Do it.', planId: 'plan-1', agentId: 'agent-1' }, { store, due: true });
    await flush();

    assert.deepStrictEqual(asked, [['cw14', { triggerKind: 'schedule', due: true }]], 'claimed once, by the plan path');
    assert.strictEqual(logged.length, 0);
});

test('a run a new mail started is no plan run, even on an item that still names a plan', async () => {
    resetScenario();
    script = [];
    let planAsked = false;
    const store = { ...fakeStore, markRunning: async () => null, getApprovedPlan: async () => { planAsked = true; return null; } };
    await executeTask({ id: 'cw15', userId: 'u1', title: 'T', prompt: 'Do it.', planId: 'plan-1' }, { store, trigger: { kind: 'mail', messageId: 'm1' } });
    await flush();
    assert.strictEqual(planAsked, false);
});

test('a scheduled run moves its schedule on before it says it is no longer running, on success and on failure', async () => {
    resetScenario();
    script = [{ content: 'Done.', usage: { prompt_tokens: 1, completion_tokens: 1 } }];
    await executeTask({ id: 'cw16', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.', repeatInterval: 'daily' }, { store: fakeStore, due: true });
    await flush();
    assert.ok(storeCalls.indexOf('advanceSchedule') !== -1 && storeCalls.indexOf('advanceSchedule') < storeCalls.indexOf('markCompleted'), storeCalls.join(', '));

    resetScenario();
    script = [new Error('the provider is down')];
    await executeTask({ id: 'cw17', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.', repeatInterval: 'daily' }, { store: fakeStore, due: true });
    await flush();
    assert.ok(storeCalls.indexOf('advanceSchedule') !== -1 && storeCalls.indexOf('advanceSchedule') < storeCalls.indexOf('markError'), storeCalls.join(', '));
});

test('an item whose plan was taken off after the tick read it runs as its prompt, not as a failed plan', async () => {
    resetScenario();
    script = [{ content: 'Done.', usage: { prompt_tokens: 1, completion_tokens: 1 } }];
    const store = { ...fakeStore, getApprovedPlan: async () => null };
    await executeTask({ id: 'cw18', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.', planId: 'plan-gone' }, { store });
    await flush();
    assert.ok(storeCalls.includes('markCompleted') && !storeCalls.includes('markError'), storeCalls.join(', '));
});

test('run by hand, a one-off whose time is still ahead keeps it; one whose time passed is over', async () => {
    const ranBy = async (nextRunAt) => {
        resetScenario();
        script = [{ content: 'Done.', usage: { prompt_tokens: 1, completion_tokens: 1 } }];
        await executeTask({ id: 'cw20', userId: 'u1', modelTier: 'fast', title: 'T', prompt: 'Do it.', nextRunAt }, { store: fakeStore, manual: true });
        await flush();
        return storeCalls.includes('updateTask');
    };
    assert.strictEqual(await ranBy(new Date(Date.now() + 86_400_000).toISOString()), false, 'tomorrow 09:00 still runs tomorrow at 09:00');
    assert.strictEqual(await ranBy(new Date(Date.now() - 1000).toISOString()), true);
});
