'use strict';

// This suite uses isolated stores and a scripted renderer.
delete process.env.REDIS_URL;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, first, call, say, request, unchanged, accepted, event, seen, _setRenderer, edits,
    _setComponentRenderer, defaultStore, toolResult, preview, check,
} = require('../../../testUtils/visualBuilder');

const click = { click: 'Add' };
const wrong = [click, { waitFor: { text: 'Count: 3' } }];
const stopped = { index: 1, target: 'Count: 3' };
const reset = { click: 'Reset' };

test('repeating the same successful preview reuses the bounded verdict without images or a false limit notice', async () => {
    let draws = 0;
    _setRenderer(async () => { draws++; return preview(null); });
    const attempts = Array.from({ length: 10 }, (_, n) => check('look-' + n, [click]));
    const events = await request(first(), ...attempts, say('Ready.'));
    accepted(events, state().original);
    assert.equal(draws, 1);
    const messages = JSON.parse(seen.at(-1).text);
    const repeat = messages.find(m => m.tool_call_id === 'look-9');
    assert.match(repeat.content, /"previewRepeated":true/);
    assert.doesNotMatch(repeat.content, /base64/);
    assert.equal(messages.filter(m => String(m.content).includes('[STUDIO PREVIEWS]')).length, 1);
    assert.match(messages.at(-1).content, /7 of 8/);
    assert.doesNotMatch(JSON.stringify(event(events, 'message')), /preview limit|maximumaantal voorbeelden|open this preview|voorbeeld niet openen/i);
});

test('a late mobile failure reserves the matching step across tools, batched retries and devices', async () => {
    const { MAX_RENDERS_PER_TURN } = require('../../../appStudio/screenRenderer.mts');
    const before = Array.from({ length: MAX_RENDERS_PER_TURN - 2 }, (_, i) => check('test-' + i, [{ click: 'different ' + i }]));
    const attempted = [click, { fill: 'Search', value: 'Orders' }, { waitFor: { text: 'Missing' } }];
    const fixed = [...attempted.slice(0, 2), { waitFor: { text: 'Ready' } }];
    const rendered = [];
    _setRenderer(async input => {
        rendered.push([input.viewport, input.journey]);
        return preview(rendered.length === MAX_RENDERS_PER_TURN - 1 ? { index: 2, target: 'Missing' } : null);
    });
    const events = await request(first(), ...before, check('failed', attempted, 'mobile'), send => {
        check('duplicate', attempted, 'mobile')(send);
        check('desktop', fixed)(send);
        check('wrong-input', [click, { fill: 'Search', value: 'Other' }, fixed[2]], 'mobile')(send);
        check('reset', [...fixed.slice(0, 2), reset], 'mobile')(send);
        call('image', 'app_screenshot', { viewport: 'mobile' })(send);
    }, check('retry', fixed, 'mobile'), say('Checked.'));
    accepted(events, state().original);
    assert.equal(rendered.length, MAX_RENDERS_PER_TURN);
    assert.deepEqual(rendered.at(-1), ['mobile', fixed]);
    const round = seen.at(-3);
    assert.ok(!round.tools.includes('app_screenshot'));
    assert.ok(round.tools.includes('app_code_render'));
    assert.match(round.text, /1 of 8/);
    assert.match(round.text, /Step 3 did not see/);
    const results = JSON.parse(seen.at(-2).text).filter(m => m.role === 'tool');
    assert.match(results.find(m => m.tool_call_id === 'duplicate').content, /previewRepeated/);
    for (const id of ['desktop', 'wrong-input', 'reset', 'image']) {
        assert.match(results.find(m => m.tool_call_id === id).content, /remaining preview/);
    }
    assert.doesNotMatch(JSON.parse(seen.at(-1).text).at(-1).content, /Saving is blocked/);
});

test('an unresolved failure on the last preview ends cleanly and never persists a partial proposal', async () => {
    const { MAX_RENDERS_PER_TURN } = require('../../../appStudio/screenRenderer.mts');
    let draws = 0;
    _setRenderer(async () => preview(++draws === MAX_RENDERS_PER_TURN ? stopped : null));
    const before = Array.from({ length: MAX_RENDERS_PER_TURN - 1 }, (_, n) => check('test-' + n, [{ click: 'Item ' + n }]));
    const events = await request(first(), ...before, check('failed', wrong), say('False success.'));
    await unchanged(events);
    assert.equal(draws, MAX_RENDERS_PER_TURN);
    assert.equal(seen.length, MAX_RENDERS_PER_TURN + 1);
    assert.match(event(events, 'proposal_status')[0].reason, /(?:Step|Stap) 2/);
});

test('finishing after a code repair automatically replays the exact failed interaction on the new build', async () => {
    const attempts = [];
    _setRenderer(async input => {
        attempts.push({ journey: input.journey, viewport: input.viewport, bundle: Object.keys(input.code.artifacts)[0] });
        return preview(attempts.length === 1 ? stopped : null);
    });
    const fix = call('fix', 'app_code_edit', edits('Interim', 'Final', state().file.fileVersion + 1));
    const events = await request(first(), check('failed', wrong, 'mobile'), fix, say('Repaired.'));
    accepted(events, state().original);
    assert.equal(attempts.length, 2);
    assert.notEqual(attempts[0].bundle, attempts[1].bundle);
    assert.deepEqual(attempts[1].journey, wrong);
    assert.equal(attempts[1].viewport, 'mobile');
    assert.equal(seen.length, 4, 'no extra model request to repeat the same check');
});

test('a different build that still fails cannot pass the automatic recheck or cause another identical retry', async () => {
    let draws = 0;
    _setRenderer(async () => { draws++; return preview(stopped); });
    const fix = call('fix', 'app_code_edit', edits('Interim', 'Final', state().file.fileVersion + 1));
    const events = await request(first(), check('failed', wrong), fix, say('Ready.'), say('Done.'));
    await unchanged(events);
    assert.equal(draws, 2);
    assert.match(event(events, 'proposal_status')[0].reason, /(?:Step|Stap) 2/);
});

test('a stale placement and an undeclared name can be corrected without consuming a browser slot', async () => {
    let count = 0;
    _setRenderer(async () => { count++; return preview(null); });
    const events = await request(first(),
        call('wrong-component', 'app_code_render', { component: 'NoSuchComponent' }),
        call('wrong-node', 'app_code_render', { component: 'Badge', nodeId: 'stale' }),
        check('fixed', [click]), say('Ready.'));
    accepted(events, state().original);
    assert.equal(count, 1);
    assert.match(JSON.parse(seen.at(-1).text).at(-1).content, /7 of 8/);
});

for (const passes of [false, true]) {
    test(`an automatic check deferred for the last mobile retry must run before saving (passes: ${passes})`, async t => {
        const { MAX_RENDERS_PER_TURN } = require('../../../appStudio/screenRenderer.mts');
        const { appId, original } = state();
        const store = defaultStore();
        t.after(async () => {
            for (const row of await store.listTests(appId)) await store.deleteTest(appId, row.id);
        });
        const before = Array.from({ length: MAX_RENDERS_PER_TURN - 2 }, (_, n) => check('item-' + n, [{ click: 'Item ' + n }]));
        let draws = 0, checks = 0;
        _setRenderer(async () => preview(++draws === MAX_RENDERS_PER_TURN - 1 ? stopped : null));
        _setComponentRenderer(async () => {
            checks++;
            assert.equal(draws, MAX_RENDERS_PER_TURN, 'the pending interaction should be checked first');
            return { ok: true, text: passes ? 'Interim' : 'Missing', calls: [], errors: [] };
        });
        const saveTest = call('new-test', 'app_upsert_test', {
            kind: 'component', target: { component: 'Badge' }, name: 'Has the new label',
            spec: { values: {}, expect: [{ path: 'text', op: 'contains', value: 'Interim' }] },
        });
        const events = await request(first(), ...before, check('failed', wrong, 'mobile'), saveTest,
            check('retry', [click, { waitFor: { text: 'Count: 4' } }], 'mobile'), say('Checked.'), say('Stopped.'));
        assert.equal(toolResult('new-test').verification.status, 'not_run');
        assert.equal(checks, 1);
        if (passes) accepted(events, original);
        else await unchanged(events);
        assert.equal((await store.listTests(appId)).length, passes ? 1 : 0);
    });
}

test('a busy provider is reported without exposing provider text, claiming a save or writing a partial draft', async () => {
    let attempts = 0;
    const busy = () => { attempts++; throw new Error('Subscription API error 429: private provider detail'); };
    const events = await request(first(), busy, busy, busy);
    assert.equal(attempts, 3);
    await unchanged(events, 'model_busy');
    const message = event(events, 'error')[0].message;
    assert.match(message, /limiting requests|beperkt nu het aantal verzoeken/);
    assert.doesNotMatch(message, /private provider detail|draft is saved/i);
});
