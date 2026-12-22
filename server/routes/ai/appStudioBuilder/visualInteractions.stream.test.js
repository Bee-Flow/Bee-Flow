'use strict';

// This suite uses isolated stores and a scripted renderer.
delete process.env.REDIS_URL;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, first, call, say, request, unchanged, accepted, event, seen, _setRenderer, preview, check,
} = require('../../../testUtils/visualBuilder');

const click = { click: 'Add' };
const reset = { click: 'Reset' };
const wrong = [click, { waitFor: { text: 'Count: 3' } }];
const corrected = [click, { waitFor: { text: 'Count: 4' } }];
const stopped = { index: 1, target: 'Count: 3' };

test('a later Reset check cannot hide a failed assertion, and the assistant can correct it in the same turn', async () => {
    let count = 0;
    _setRenderer(async () => preview(++count === 1 ? stopped : null));
    const events = await request(first(), check('expect', wrong), check('other', [click, reset]), say('Ready.'),
        check('retry', corrected), say('Verified.'));
    accepted(events, state().original);
    assert.ok(seen[2]?.text.includes('[STUDIO INTERACTION]'), 'the model sees the problem before trying to finish');
    assert.ok(seen[4]?.text.includes('[STUDIO INTERACTION]'));
    assert.match(seen[4].text, /Step 2 did not see/);
    assert.match(seen[4].text, /Props stay fixed after an event/);
    assert.equal(count, 3);
    const draws = event(events, 'tool_call').filter(e => e.name === 'app_code_render');
    assert.deepEqual(draws.map(e => e.ok), [false, true, true]);
    assert.deepEqual(event(events, 'proposal_status')[0].edits, [{ name: 'app_code_render', index: 1 }]);
});

test('a clean mount or a passing desktop preview cannot erase an outstanding mobile interaction failure', async () => {
    let count = 0;
    _setRenderer(async () => preview(++count === 1 ? stopped : null));
    const events = await request(first(), check('failed', wrong, 'mobile'), check('justOpen', [], 'mobile'),
        check('desktop', corrected), say('All done.'), say('Stopped.'));
    await unchanged(events);
    const status = event(events, 'proposal_status')[0];
    assert.equal(status.clearReply, false);
    assert.ok(!event(events, 'message').some(m => /All done|Stopped/.test(m.content)));
    assert.match(status.reason, /interaction|interactie/i);
    assert.match(status.reason, /(?:Step|Stap) 2/i);
    assert.match(status.reason, /mobile|mobiel/i);
    assert.match(status.reason, /expected result|verwachte resultaat/i);
    assert.doesNotMatch(status.reason, /Count: 3|Badge|app_code_render/);
    assert.equal(seen.length, 6);
});

test('a rejected probe can be corrected before any check actually runs', async () => {
    _setRenderer(async () => preview(null));
    const events = await request(first(), check('malformed', [{ press: 'Add' }]), say('Ready.'),
        check('fix', [click]), say('Checked.'));
    accepted(events, state().original);
    assert.ok(seen[3]?.text.includes('[STUDIO INTERACTION]'));
});

test('a later failure on the same journey reports the first step still broken instead of a repaired one', async () => {
    let attempts = 0;
    _setRenderer(async () => preview(++attempts === 1 ? stopped : { index: 2, target: 'Clear' }));
    const events = await request(first(), check('step2', wrong, 'mobile'),
        check('step3', [...corrected, { click: 'Clear' }], 'mobile'), say('Stopped.'), say('Cannot finish.'));
    await unchanged(events);
    const note = JSON.parse(seen[3].text).at(-1).content;
    assert.match(note, /Step 3 could not use/);
    assert.doesNotMatch(note, /Step 2 did not see/);
    assert.match(event(events, 'proposal_status')[0].reason, /(?:Step|Stap) 3/);
});

test('a real failure cannot be replaced by an unavailable renderer', async () => {
    let count = 0;
    _setRenderer(async () => ++count === 1 ? preview(stopped) : { ok: false, code: 'no_renderer' });
    const events = await request(first(), check('wrong', wrong), check('offline', corrected), say('Done.'));
    await unchanged(events);
    assert.equal(event(events, 'proposal_status')[0].clearReply, false);
    assert.ok(!event(events, 'message').some(m => m.content === 'Done.'));
    assert.ok(event(events, 'message').some(m => /open this preview|voorbeeld niet openen/i.test(m.content)));
});

test('a refused update keeps the attachment notice both in the editor and after reopening', async () => {
    const { api, appId } = state();
    const { script, OWNER, apps, edits } = require('../../../testUtils/visualBuilder');
    const { eventsOf } = require('../../../testUtils/builderStreamModel');
    const summary = 'The update is ready in your draft.';
    script.push(first(), call('stale', 'app_code_edit', edits('Interim', 'Final')), call('end', 'app_finalize', { summary }));
    const response = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId, message: 'Adjust my screen.', images: ['data:image/png;base64,AAAA'] },
    });
    assert.equal(response.status, 200);
    const events = eventsOf(response.text);
    await unchanged(events);
    const status = event(events, 'proposal_status')[0];
    assert.equal(status.clearReply, false);
    const notice = event(events, 'message').map(m => m.content).join('').trim();
    assert.match(notice, /image|afbeelding/i);
    assert.ok(!notice.includes(summary));
    const reply = (await apps.getBuilderSession(appId, OWNER.id)).messages.at(-1).content;
    assert.ok(reply.includes(notice));
    assert.ok(reply.includes(status.reason));
    assert.ok(!reply.includes(summary));
});

test('a completed journey distinguishes an intermediate label from the final screen without putting image bytes in the tool text', async () => {
    const png = 'data:image/png;base64,' + 'a'.repeat(45000);
    _setRenderer(async () => ({ ...preview(null), dataUrl: png }));
    const events = await request(first(), check('transient', [click, { waitFor: { text: 'Count: 5' } }, reset]), say('Checked.'));
    accepted(events, state().original);
    const messages = JSON.parse(seen[2].text);
    const tool = messages.find(m => m.role === 'tool' && m.tool_call_id === 'transient');
    assert.ok(tool);
    assert.ok(!tool.content.includes('base64,'), 'tool text should not be truncated by a screenshot');
    assert.match(tool.content, /Step 2 already verified/);
    assert.match(tool.content, /Count: 4/);
    assert.match(tool.content, /last step/);
    assert.ok(!event(events, 'tool_call').some(e => e.result?.includes('base64,')));
});

test('a refused preview is explained once in chat without discarding a working draft', async () => {
    const { MAX_RENDERS_PER_TURN } = require('../../../appStudio/screenRenderer.mts');
    let draws = 0;
    _setRenderer(async () => { draws++; return preview(null); });
    const attempts = Array.from({ length: MAX_RENDERS_PER_TURN + 2 }, (_, index) => check('look-' + index, [{ click: 'Button ' + index }]));
    const events = await request(first(), ...attempts, say('Ready.'));
    accepted(events, state().original);
    assert.equal(draws, MAX_RENDERS_PER_TURN);
    assert.ok(!seen.at(-1).tools.includes('app_screenshot'));
    assert.ok(!seen.at(-1).tools.includes('app_code_render'));
    assert.ok(seen.at(-1).tools.includes('app_finalize'));
    const notices = event(events, 'message').filter(m => /preview limit|maximumaantal voorbeelden/i.test(m.content));
    assert.equal(notices.length, 1);
    assert.doesNotMatch(notices[0].content, /app_code|Badge/);
});
