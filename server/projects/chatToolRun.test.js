// @typecheck
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { OWN_SERVER_EMAIL, SYNTH_EMAIL, injectEmailDetector, assertStripped } = require('../testUtils/toolPiiGateHarness');
const { unavailableShieldPolicy } = require('../core/privacy/shieldAvailability');
const { makeChatShield } = require('./chatShield');
const { answerWithTools, toolsPrompt } = require('./chatToolRun');

const offered = (...names) => names.map((name) => ({ type: 'function', function: { name } }));

test('BFSF-489: with the item tools the prompt says to look for an existing item first and change it, and no longer that it cannot', () => {
    const prompt = toolsPrompt(offered('create_document', 'create_notebook', 'list_project_items', 'read_project_item', 'edit_notebook'));
    assert.match(prompt, /Before you create a notebook or document, call list_project_items/);
    assert.match(prompt, /Change an existing notebook with edit_notebook/);
    assert.match(prompt, /copy find_text exactly/);
    assert.doesNotMatch(prompt, /cannot open, change/);
    assert.match(prompt, /cannot delete anything/);
});

test('the prompt speaks only of the tools that were offered', () => {
    const readOnly = toolsPrompt(offered('create_document', 'list_project_items', 'read_project_item'));
    assert.match(readOnly, /list_project_items/);
    assert.doesNotMatch(readOnly, /edit_notebook/, 'no notebook edits without the notebook tools');
    const searchOnly = toolsPrompt(offered('agent_search'));
    assert.doesNotMatch(searchOnly, /list_project_items|edit_notebook|create documents/);
});

function liveShieldTurn({ onDispatch, resolve, search = false }) {
    injectEmailDetector(require('../core/privacy/toolPiiGate'));
    const shield = makeChatShield({
        detectPii: async () => ({ hasPii: true, entities: [{ label: 'Email' }] }),
        logGuardrailEvent: async () => {},
    });
    const output = [];
    /** @param {typeof import('../core/privacy/shieldAvailability').unavailableShieldPolicy} [fail] */
    async function run(fail) {
        const name = search ? 'agent_search' : 'kb_search';
        await answerWithTools(/** @type {any} */ ({
            tools: { forAnswer: () => ({ execute: onDispatch, created: [], edited: [] }) },
            definitions: offered(name), runToolLoop: async (_model, _messages, _tools, _options, call) => {
                if (fail) await assert.rejects(call(name, { query: SYNTH_EMAIL }), { code: fail().code });
                else output.push(await call(name, { query: SYNTH_EMAIL }));
                output.push(await call(name, { query: SYNTH_EMAIL }));
                return {};
            },
            shield, shieldConfig: null, resolveShieldNow: resolve, project: { id: 'p' }, userId: 'u', orgId: 'org',
            modelId: 'm', session: null, messages: [], options: {}, tokenMap: null, auditBase: {},
        }));
        return output;
    }
    return run;
}

test('project tool arguments and results use the policy current at each check', async () => {
    let policy = null;
    let calls = 0;
    const run = liveShieldTurn({
        resolve: async () => policy,
        onDispatch: async () => { calls++; policy = OWN_SERVER_EMAIL; return SYNTH_EMAIL; },
    });
    const [result, refusal] = await run();
    assertStripped(result);
    assert.match(refusal, /was not called/);
    assert.equal(calls, 1);
});

test('an unchecked project result holds subsequent attempts even if policy verification recovers', async () => {
    let unavailable = false;
    let calls = 0;
    const run = liveShieldTurn({
        resolve: async () => {
            if (unavailable) {
                unavailable = false;
                throw unavailableShieldPolicy();
            }
            return null;
        },
        onDispatch: async () => { calls++; unavailable = true; return SYNTH_EMAIL; },
    });
    const [refusal] = await run(unavailableShieldPolicy);
    assert.match(refusal, /Do not retry/);
    assert.equal(calls, 1);
});

test('projects refresh search policy independently of the tool block lists', async () => {
    let reads = 0;
    const run = liveShieldTurn({
        search: true,
        resolve: async () => ++reads === 2 ? {
            enabled: true, webSearchGuardEnabled: true, webSearchGuardPiiCategories: ['Email'],
        } : null,
        onDispatch: async () => 'allowed result',
    });
    const [refusal, allowed] = await run();
    assert.match(refusal, /Web search blocked/);
    assert.equal(allowed, 'allowed result');
});
