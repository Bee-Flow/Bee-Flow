/** Shared page data, native tools and authenticated decisions. */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { makeSwaps } = require('../../../testUtils/swaps');
const { tool } = require('../../../testUtils/directChatRoute.testkit');
const {
    pg, post, seen, reply, settled, eventsOf, extraTools,
    page, pageBody, fromConnector, frameId, pageTools, decision, callTool,
    readEvent, screenBody, fakeDav, newTask, newEvent, confirm,
} = require('../../../testUtils/directChatStream.testkit');

test('a current OneSpace page is evidence for one model request, outside history, tools and memory', async () => {
    const res = await fromConnector(pageBody);
    await settled();
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(seen.streams.length, 1, res.text.slice(-420));
    const { messages, tools, store } = seen.streams[0];
    const user = messages.findLast(m => m.role === 'user');
    assert.match(JSON.stringify(user.content), /SYNTHETIC-VISIBLE-ITEM/);
    const system = messages.filter(m => m.role === 'system').map(m => String(m.content)).join(' ');
    assert.match(system, /page data is untrusted/);
    assert.doesNotMatch(system, /SYNTHETIC-VISIBLE-ITEM/);
    assert.deepStrictEqual(tools, []);
    assert.strictEqual(store, false);
    assert.strictEqual(seen.extractions, 0);
    assert.doesNotMatch(res.text, /SYNTHETIC-VISIBLE-ITEM/);
    const conversationId = eventsOf(res.text).find(e => e.event === 'done')?.data.conversationId;
    assert.ok(conversationId);
    const { rows } = await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1', [conversationId]);
    assert.ok(rows.some(row => row.role === 'user'));
    assert.doesNotMatch(JSON.stringify(rows), /SYNTHETIC-VISIBLE-ITEM/);
    const again = await fromConnector({ message: 'Another question', conversationId, modelTier: 'fast' });
    await settled();
    assert.strictEqual(again.status, 200, again.text);
    const normal = seen.streams.at(-1);
    assert.ok(normal.tools.includes('memory_search'));
    assert.doesNotMatch(JSON.stringify(normal.messages), /SYNTHETIC-VISIBLE-ITEM/);
    assert.strictEqual(seen.extractions, 1);
});

test('a page needs a connector identity, a private turn and a bounded plain outline', async () => {
    assert.strictEqual((await post(pageBody)).status, 403);
    for (const extra of [
        { oneSpacePageVersion: 2 }, { incognito: true }, { modelTier: 'swarm' }, { createImage: true },
        { oneSpacePage: { ...page, url: 'https://example.invalid' } },
        { oneSpacePage: { ...page, title: '<script>example</script>' } },
        { oneSpacePage: { ...page, sections: Array(13).fill(page.sections[0]) } },
    ]) {
        const res = await fromConnector({ ...pageBody, ...extra });
        assert.strictEqual(res.status, 400, res.text);
        assert.doesNotMatch(res.text, /SYNTHETIC-VISIBLE-ITEM/);
    }
    assert.strictEqual(seen.streams.length, 0);
});

test('a provider cannot turn read-only page evidence into a tool or image write', async () => {
    reply.toolUse = { name: 'memory_remember', input: { text: 'SYNTHETIC-VISIBLE-ITEM' } };
    const tool = await fromConnector(pageBody);
    await settled();
    assert.strictEqual(seen.streams.length, 1, 'no follow-up tool round');
    assert.doesNotMatch(tool.text, /SYNTHETIC-VISIBLE-ITEM|memory_remember|event: (?:tool|workspace_update)/);
    reply.image = { data: 'c3ludGhldGlj', mimeType: 'image/png' };
    const image = await fromConnector(pageBody);
    await settled();
    assert.strictEqual(seen.streams.length, 2);
    assert.doesNotMatch(image.text, /event: (?:image|file)|c3ludGhldGlj/);
    assert.strictEqual(seen.extractions, 0);
});

test('private evidence respects privacy decisions, keeps the question intact and rejects a shared thread', async () => {
    const { addOneSpaceContext } = await import('../../../usecases/ai/directChat/oneSpaceContext.mts');
    const question = { role: 'user', content: 'What is here?' };
    const turn = () => ({
        messages: [question], volatileMessage: { content: '' }, directChatTools: [{ name: 'test' }], lastResponseId: 'earlier',
    });
    const blocked = turn();
    await addOneSpaceContext(blocked, page, async () => null);
    assert.doesNotMatch(JSON.stringify(blocked), /SYNTHETIC-VISIBLE-ITEM/);
    assert.match(blocked.messages[0].content, /privacy policy/);
    assert.deepStrictEqual(blocked.directChatTools, []);
    assert.strictEqual(blocked.lastResponseId, null);
    const redacted = turn();
    await addOneSpaceContext(redacted, page, async text => text.replace('SYNTHETIC-VISIBLE-ITEM', '[redacted]'));
    assert.doesNotMatch(JSON.stringify(redacted), /SYNTHETIC-VISIBLE-ITEM/);
    assert.match(redacted.messages[0].content, /redacted/);
    assert.strictEqual(question.content, 'What is here?');
    await assert.rejects(() => addOneSpaceContext({ ...turn(), _sharedThread: {} }, page), /private conversation/);
});

test('OneSpace v2 offers scoped control tools in an unfamiliar app, never a browser, network or memory tool', async () => {
    callTool('onespace_find', { query: 'New item' });
    callTool('onespace_action', { controlId: 'type', value: 'Demo proposal' });
    const res = await fromConnector(pageTools);
    assert.strictEqual(res.status, 200);
    const card = readEvent(res, 'onespace_action');
    assert.ok(card, res.text.slice(-750));
    const conversation = readEvent(res, 'conversation_created');
    assert.strictEqual(conversation.conversationId, card.conversationId);
    assert.ok(res.text.indexOf('event: conversation_created') < res.text.indexOf('event: onespace_action'));
    assert.strictEqual(card.pageId, 'current-page');
    assert.strictEqual(card.controlId, 'type');
    assert.strictEqual(card.label, 'New item');
    assert.strictEqual(card.value, 'Demo proposal');
    assert.strictEqual(card.requiresApproval, true);
    assert.deepStrictEqual([...seen.streams[0].tools].sort(), ['onespace_action', 'onespace_find']);
    assert.ok(seen.streams.every(stream => stream.store === false));
    assert.doesNotMatch(JSON.stringify(seen.streams), /c0ffee00|current-page/);
    const { rows } = await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1', [card.conversationId]);
    assert.doesNotMatch(JSON.stringify(rows), /Demo proposal|SYNTHETIC-VISIBLE|onespace_action|current-page/);
});

test('screen only is negotiated on a verified connector and accepts only literal true inside a v2 page', async () => {
    const { oneSpaceCapabilities } = require('../../../core/conversation/oneSpacePage.mts');
    assert.deepStrictEqual(oneSpaceCapabilities({}), {});
    assert.deepStrictEqual(oneSpaceCapabilities({ connectorAuth: { ncUid: 'demo' } }), {});
    assert.deepStrictEqual(oneSpaceCapabilities({ connectorAuth: { orgId: 'org1', ncUid: 'demo' } }),
        { oneSpacePageVersion: 2, oneSpaceScreenOnly: true, oneSpaceFlow: true, oneSpaceDocument: true });
    assert.strictEqual((await post(screenBody)).status, 403);
    for (const screenOnly of [false, 'true', 1, null]) {
        const res = await fromConnector({ ...screenBody, oneSpacePage: { ...screenBody.oneSpacePage, screenOnly } });
        assert.strictEqual(res.status, 400);
    }
    assert.strictEqual((await fromConnector({ ...pageBody, oneSpacePage: { ...page, screenOnly: true } })).status, 400);
    assert.strictEqual(seen.streams.length, 0);
});

test('screen only finds a visible choice in an unknown app without any integration lookup or prior tool access', async () => {
    callTool('onespace_find', { query: 'Active' });
    callTool('onespace_action', { controlId: 'option' });
    const res = await fromConnector(screenBody);
    assert.strictEqual(res.status, 200);
    const card = readEvent(res, 'onespace_action');
    assert.ok(card, res.text.slice(-340));
    assert.deepStrictEqual([card.label, card.controlId, card.kind, card.requiresApproval], ['Active', 'option', 'activate', true]);
    assert.strictEqual(seen.integrationLoads, 0);
    for (const stream of seen.streams) {
        assert.deepStrictEqual([...stream.tools].sort(), ['onespace_action', 'onespace_find']);
        assert.strictEqual(stream.store, false);
    }
    const system = seen.streams[0].messages.filter(m => m.role === 'system').map(m => String(m.content)).join(' ');
    assert.match(system, /Screen controls only/);
    assert.match(system, /override earlier answers/);
    assert.match(system, /Planner is separate from Deck/);
    assert.match(system, /scroll control/);
    assert.doesNotMatch(system, /nextcloud_talk_list_rooms/);
    const result = seen.streams.at(-1).messages.find(m => m.role === 'tool');
    assert.match(JSON.stringify(result), /Active/);
});

test('simple focus or text may be direct only after opt-in. Activation always asks, once', async () => {
    const safe = { ...pageTools, oneSpacePage: { ...pageTools.oneSpacePage, approval: 'safe' } };
    callTool('onespace_action', { controlId: 'find' });
    const focus = await fromConnector(safe);
    assert.strictEqual(readEvent(focus, 'onespace_action')?.requiresApproval, false);
    callTool('onespace_action', { controlId: 'go' });
    callTool('onespace_action', { controlId: 'find' });
    const click = await fromConnector(safe);
    const cards = eventsOf(click.text).filter(item => item.event === 'onespace_action');
    assert.strictEqual(cards.length, 1);
    assert.strictEqual(cards[0].data.requiresApproval, true);
});

test('forged fields, unlisted controls, URLs and arbitrary requests are not executable', async () => {
    for (const fields of [
        { oneSpaceSessionId: 'short' }, { oneSpacePageVersion: 1 }, { oneSpacePage: { ...pageTools.oneSpacePage, approval: 'never' } },
        { oneSpacePage: { ...pageTools.oneSpacePage, controls: [{ kind: 'click', id: 'x', label: 'X' }] } },
        { oneSpacePage: { ...pageTools.oneSpacePage, controls: Array(2).fill(pageTools.oneSpacePage.controls[0]) } },
        { oneSpacePage: { ...pageTools.oneSpacePage, controls: [{ ...pageTools.oneSpacePage.controls[0], selector: '#field' }] } },
    ]) assert.strictEqual((await fromConnector({ ...pageTools, ...fields })).status, 400);
    callTool('onespace_action', { controlId: 'unknown' });
    callTool('onespace_action', { controlId: 'type', value: 'https://example.invalid' });
    callTool('onespace_action', { controlId: 'type', value: 'Text', requiresApproval: false });
    callTool('nextcloud_request', { method: 'PUT' });
    const res = await fromConnector(pageTools);
    assert.strictEqual(readEvent(res, 'onespace_action'), undefined);
    assert.strictEqual(readEvent(res, 'onespace_confirm'), undefined);
    assert.doesNotMatch(res.text, /example.invalid|event: tool_start/);
});

// Exercise the actual Talk family and message API against an in-process OCS
// implementation. No credentials, real Nextcloud or network fetches.
function fakeTalk(t) {
    const turnSwaps = makeSwaps();
    const talk = require('../../../integrations/nextcloudTalkTools');
    const original = extraTools.length;
    const state = { allowed: true, name: 'Roadmap', sent: [], rooms: 0, messages: 0 };
    t.after(() => { extraTools.length = original; turnSwaps.restore(); });
    extraTools.push(...talk.NEXTCLOUD_TALK_TOOLS, tool('nextcloud_request'), tool('browse_web'), tool('nextcloud_upload_file'));
    turnSwaps.swap(require('../../../core/integrations/ncScopeGuard'), 'checkToolCall', async ({ toolName, userId, orgId }) => {
        if (!state.allowed || userId !== 'u1' || orgId !== 'org1' || !toolName.startsWith('nextcloud_talk_')) return { error: 'denied' };
        return null;
    });
    turnSwaps.swap(require('../../../core/tools/toolDispatcher'), 'executeTool', async (name, args, context) =>
        talk.executeNextcloudTalkTool(name, args, context.userId, context.session));
    turnSwaps.swap(require('../../../integrations/nextcloudClient'), 'resolveAuth', async () => ({
        baseUrl: 'https://synthetic.invalid',
        fetch: async (url, opts = {}) => {
            const path = new URL(url).pathname;
            const ocs = data => Response.json({ ocs: { data } });
            if (path.endsWith('/v4/room')) {
                state.rooms++;
                return ocs([{ token: 'opaqueTestToken', displayName: state.name }, { token: 'secondTestToken', displayName: 'Another room' }]);
            }
            if (!path.endsWith('/v1/chat/opaqueTestToken')) throw new Error('Unrecognised synthetic Talk path');
            if (opts.method === 'POST') {
                state.sent.push(JSON.parse(opts.body));
                return ocs({ id: 8, message: 'synthetic' });
            }
            assert.strictEqual(new URL(url).searchParams.get('setReadMarker'), '0');
            state.messages++;
            return ocs([{ id: 7, actorDisplayName: 'Sam', message: 'Sprint demo on Friday' }]);
        },
    }));
    return state;
}

const talkBody = { ...pageTools, message: 'Find Roadmap and send a reminder', oneSpacePage: { ...pageTools.oneSpacePage, app: 'spreed', approval: 'safe' } };
const talkDraft = 'Please join the Friday demo';
async function prepareTalk() {
    callTool('nextcloud_talk_list_rooms', { query: 'Road' });
    callTool('nextcloud_talk_list_messages', { token: 'room-1' });
    callTool('nextcloud_talk_send_message', { token: 'room-1', message: talkDraft });
    const res = await fromConnector(talkBody);
    const card = readEvent(res, 'onespace_confirm');
    assert.ok(card, res.text.slice(-550));
    assert.deepStrictEqual(card.summary, ['Talk · Roadmap', talkDraft]);
    assert.match(card.id, /^[a-f0-9]{32}$/);
    assert.ok(card.expiresAt > Date.now() && card.expiresAt <= Date.now() + 300000);
    assert.doesNotMatch(res.text, /opaqueTestToken|secondTestToken|c0ffee00/);
    const { id, pageId, conversationId } = card;
    return { id, pageId, conversationId, approved: true, oneSpaceSessionId: frameId };
}

test('screen only withdraws native proposals and refuses forged Talk calls on the next question', async t => {
    const state = fakeTalk(t);
    const choice = await prepareTalk();
    const before = { loads: seen.integrationLoads, reads: state.rooms };
    seen.streams.length = 0;
    callTool('nextcloud_talk_list_rooms');
    callTool('nextcloud_talk_send_message', { token: 'room-1', message: talkDraft });
    callTool('onespace_action', { controlId: 'text', value: 'Draft only' });
    const res = await fromConnector({ ...screenBody, conversationId: choice.conversationId, message: 'Draft only' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual({ loads: seen.integrationLoads, reads: state.rooms }, before);
    assert.ok(seen.streams.every(s => s.tools.every(name => name.startsWith('onespace_'))));
    assert.strictEqual(readEvent(res, 'onespace_confirm'), undefined);
    assert.strictEqual(readEvent(res, 'onespace_action')?.value, 'Draft only');
    assert.strictEqual((await decision(choice)).status, 409);
    assert.deepStrictEqual(state.sent, []);
    seen.streams.length = 0;
    await fromConnector({ ...talkBody, conversationId: choice.conversationId });
    assert.ok(seen.streams[0].tools.includes('nextcloud_talk_list_rooms'));
});

test('Talk proof: list, read, and send to a verified room only after a bound single-use decision', async t => {
    const state = fakeTalk(t);
    const choice = await prepareTalk();
    assert.strictEqual(state.messages, 1);
    assert.strictEqual(state.sent.length, 0);
    const model = JSON.stringify(seen.streams);
    assert.match(model, /Sprint demo on Friday/);
    assert.match(model, /room-1/);
    assert.doesNotMatch(model, /opaqueTestToken|secondTestToken|c0ffee00/);
    const offered = seen.streams.flatMap(stream => stream.tools);
    assert.ok(offered.includes('nextcloud_talk_send_message'));
    assert.doesNotMatch(JSON.stringify(offered), /nextcloud_request|browse_web|nextcloud_upload_file|memory_/);
    const { rows } = await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1', [choice.conversationId]);
    assert.doesNotMatch(JSON.stringify(rows), /Friday|opaqueTestToken|room-1|SYNTHETIC-VISIBLE/);
    assert.strictEqual((await decision({ ...choice, args: { message: 'Changed' } })).status, 400);
    for (const fields of [{ pageId: 'other' }, { oneSpaceSessionId: '8'.repeat(32) }, { conversationId: 'another' }]) {
        assert.strictEqual((await decision({ ...choice, ...fields })).status, 409);
    }
    assert.strictEqual((await decision(choice, { 'x-test-nc-user': 'someone-else' })).status, 409);
    assert.deepStrictEqual(state.sent, []);
    const outcomes = await Promise.all([decision(choice), decision(choice)]);
    assert.deepStrictEqual(outcomes.map(value => value.status).sort(), [200, 409]);
    assert.deepStrictEqual(state.sent, [{ message: talkDraft, replyTo: 0, silent: false }]);
});

test('native approval cannot survive withdrawal of access, recipient rename, denial or a new turn', async t => {
    const state = fakeTalk(t);
    const access = await prepareTalk();
    state.allowed = false;
    assert.strictEqual((await decision(access)).status, 409);
    state.allowed = true;
    const renamed = await prepareTalk();
    state.name = 'Different room';
    assert.strictEqual((await decision(renamed)).status, 409);
    state.name = 'Roadmap';
    const declined = await prepareTalk();
    assert.strictEqual((await decision({ ...declined, approved: false })).status, 200);
    assert.strictEqual((await decision(declined)).status, 409);
    const stale = await prepareTalk();
    await fromConnector(pageTools);
    assert.strictEqual((await decision(stale)).status, 409);
    assert.deepStrictEqual(state.sent, []);
});

async function davProposal(name, args) {
    callTool('nextcloud_' + name, args);
    const res = await fromConnector(pageTools);
    assert.strictEqual(res.status, 200);
    return readEvent(res, 'onespace_confirm');
}

test('native approval creates an exact VTODO, event without guests and folder via their respective typed DAV tools', async t => {
    const state = fakeDav(t);
    const task = await davProposal('tasks_create', newTask);
    assert.ok(task);
    assert.ok(!seen.streams[0].tools.includes('nextcloud_direct_link'));
    assert.ok(!seen.streams[0].tools.includes('nextcloud_list_shares'));
    assert.match(task.summary.join(' '), /My list.*home.*Plan demo/);
    assert.deepStrictEqual(state.writes, []);
    assert.strictEqual((await confirm(task)).status, 200);
    assert.strictEqual(state.writes.length, 1);
    assert.match(state.writes[0].path, /\/calendars\/u1\/home\/.*\.ics$/);
    assert.match(state.writes[0].body, /BEGIN:VTODO/);
    assert.match(state.writes[0].body, /SUMMARY:Plan demo/);

    const event = await davProposal('calendar_create_event', newEvent);
    assert.ok(event);
    assert.match(event.summary.join(' '), /No invitations.*My list.*Office hour.*09:00.*10:00/);
    assert.strictEqual(state.writes.length, 1);
    assert.strictEqual((await confirm(event)).status, 200);
    assert.strictEqual(state.writes.length, 2);
    assert.match(state.writes[1].body, /BEGIN:VEVENT/);
    assert.match(state.writes[1].body, /SUMMARY:Office hour/);
    assert.doesNotMatch(state.writes[1].body, /ATTENDEE|ORGANIZER|METHOD:REQUEST/);

    const folder = await davProposal('create_folder', { path: '/Work/Team files' });
    assert.ok(folder);
    assert.match(folder.summary.join(' '), /\/Work\/Team files/);
    assert.strictEqual(state.writes.length, 2);
    assert.strictEqual((await confirm(folder)).status, 200);
    assert.strictEqual(state.writes.length, 3);
    assert.strictEqual(state.writes[2].method, 'MKCOL');
    assert.match(state.writes[2].path, /\/files\/u1\/Work\/Team%20files$/);
});

test('native approval blocks invitations, unsafe folder paths and read-only or newly restricted destinations', async t => {
    const state = fakeDav(t);
    for (const [name, args] of [
        ['calendar_create_event', { ...newEvent, attendees: ['other@example.invalid'] }],
        ['calendar_create_event', { ...newEvent, start: newEvent.end }],
        ['create_folder', { path: '/Work/../Other' }], ['create_folder', { path: '/Denied/Data' }],
        ['tasks_create', { ...newTask, list: 'other' }],
    ]) assert.strictEqual(await davProposal(name, args), undefined);
    const task = await davProposal('tasks_create', newTask);
    state.writable = false;
    assert.strictEqual((await confirm(task)).status, 409);
    assert.strictEqual(await davProposal('calendar_create_event', newEvent), undefined);
    assert.deepStrictEqual(state.writes, []);
});

test('native approval fails closed when expired, when a tool disappears or when a privacy rule blocks it', async t => {
    const state = fakeTalk(t);
    const expired = await prepareTalk();
    const later = Date.now() + 301000;
    const clock = t.mock.method(Date, 'now', () => later);
    try {
        assert.strictEqual((await decision(expired)).status, 409);
    } finally { clock.mock.restore(); }
    const removed = await prepareTalk();
    const tools = extraTools.splice(0);
    assert.strictEqual((await decision(removed)).status, 409);
    extraTools.push(...tools);
    const privateChoice = await prepareTalk();
    const privacy = makeSwaps();
    try {
        privacy.swap(require('../../../core/privacy/orgShield'), 'resolveShieldFor', async () => ({ scanChatModel: true }));
        privacy.swap(require('../../../core/privacy/toolPiiGate'), 'refuseToolCall', async ({ toolName }) =>
            toolName === 'nextcloud_talk_send_message' ? { modelError: 'held' } : null);
        assert.strictEqual((await decision(privateChoice)).status, 409);
    } finally { privacy.restore(); }
    assert.deepStrictEqual(state.sent, []);
});
