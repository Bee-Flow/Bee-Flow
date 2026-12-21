'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, first, edits, call, say, request, unchanged, accepted, defaultStore, _setComponentRenderer, _setRenderer, seen, event,
} = require('../../../testUtils/visualBuilder');

afterEach(async () => {
    const { appId } = state();
    const store = defaultStore();
    for (const t of await store.listTests(appId)) await store.deleteTest(appId, t.id);
});

const interaction = {
    kind: 'component', target: { component: 'Badge' }, name: 'Selection appears',
    spec: {
        values: {}, viewport: 'mobile',
        journey: [{ click: 'Select' }, { waitFor: { text: 'Selected' } }],
        expect: [{ path: 'text', op: 'contains', value: 'Selected' }],
    },
};
const draw = (text = 'Selected') => ({ ok: true, text, calls: [], errors: [] });
const missingResult = () => ({ ...draw('Select'), interaction: { index: 1, target: 'Selected' } });

test('an interaction missing a visible result prompts a component fix with the same test and viewport', async () => {
    const { appId, original, file } = state();
    let calls = 0;
    _setComponentRenderer(async () => calls++ === 0 ? missingResult() : draw());
    const events = await request(first(), call('check', 'app_upsert_test', interaction), say('Done.'),
        call('fix_view', 'app_code_edit', edits('Interim', 'Selected', file.fileVersion + 1)), say('Updated.'));
    assert.ok(seen[3]?.text.includes('[STUDIO RESULT]'));
    assert.ok(seen[3]?.text.includes('Selection appears'));
    assert.ok(!seen[3].text.includes('[STUDIO CONTROL]'));
    assert.equal(calls, 2, 'the component fix must trigger a second check');
    accepted(events, original);
    const [row] = await defaultStore().listTests(appId);
    assert.deepEqual(row.spec, interaction.spec);
    assert.equal(row.revision, 1);
});

test('a different device or an easier check cannot save a failing interaction', async () => {
    const { appId } = state();
    _setComponentRenderer(async () => missingResult());
    const change = { ...interaction, spec: { ...interaction.spec, viewport: 'desktop' } };
    const events = await request(first(), call('check', 'app_upsert_test', interaction), say('Ready.'),
        call('change', 'app_upsert_test', change), say('Stopping.'), say('Stopped.'));
    await unchanged(events);
    assert.ok(event(events, 'tool_call').some(e => e.ok === false && e.error?.includes('viewport')));
    assert.equal(await defaultStore().countTests(appId), 0);
});

test('a malformed input cannot be reported as a successful preview without its interaction', async () => {
    const { original } = state();
    let draws = 0;
    _setRenderer(async input => {
        draws++;
        assert.deepEqual(input.journey, interaction.spec.journey);
        return {
            ok: true, png: Buffer.from('preview'), dataUrl: 'data:image/png;base64,AA==', width: 800, height: 600,
            code: { drawn: { ok: true }, text: 'Selected', calls: [] },
        };
    });
    const events = await request(first(),
        call('invalid', 'app_code_render', { component: 'Badge', values: '{}\n<parameter name="journey">[]' }),
        call('correct', 'app_code_render', { component: 'Badge', values: {}, journey: interaction.spec.journey }),
        say('Ready.'));
    const calls = event(events, 'tool_call').filter(e => e.name === 'app_code_render');
    assert.deepEqual(calls.map(e => e.ok), [false, true]);
    assert.match(calls[0].error, /values/);
    accepted(events, original);
    assert.equal(draws, 1);
});
