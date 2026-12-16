'use strict';

// Isolated receipt endpoint. No app boot, live account, model or external
// operation. The only possible transport is the explicit disposable socket.
const { registerHooks } = require('node:module');
const { once } = require('node:events');
const { Redis } = require('ioredis');
const assert = require('node:assert/strict');

const socket = process.env.ONESPACE_TEST_SOCKET;
const client = socket ? new Redis({ path: socket, maxRetriesPerRequest: 0 }) : null;
const sockets = new Set();
if (client) {
    const duplicate = client.duplicate.bind(client);
    client.duplicate = opts => {
        const peer = duplicate(opts);
        sockets.add(peer);
        peer.once('close', () => sockets.delete(peer));
        return peer;
    };
}
async function disconnect() {
    assert.ok(sockets.size > 0);
    await Promise.all([...sockets].map(peer => {
        const closed = once(peer, 'close');
        peer.disconnect();
        return closed;
    }));
    return true;
}
require.cache[require.resolve('../db.js')] = { loaded: true, exports: { getRedis: () => client } };
const account = { orgId: 'company', ncUid: 'demo' };
const page = {
    app: 'files', pageId: 'files-main', sessionId: 'e'.repeat(32), approval: 'all', flow: true,
    controls: [{ id: 'nav_calendar', kind: 'activate', label: 'Open app · Calendar' }],
};
let writes = 0, allow = true, resume;
globalThis.receiptFixture = {
    ownsPrivateChat: async () => allow,
    async commitChange(req, owner, tier, change, current) {
        assert.equal(req.session.marker, 'decision');
        assert.equal(owner.userId, 'user');
        assert.equal(tier, 'fast');
        assert.equal(change.args.title, 'Synthetic proposal');
        if (req.pause === true) await new Promise(resolve => { resume = resolve; });
        if (!allow || !await current()) return false;
        writes++;
        if (req.pause === 'after') await new Promise(resolve => { resume = resolve; });
        if (req.interrupted) throw new Error('Unconfirmed');
        return true;
    },
};
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === './oneSpaceNative.mts') {
            const source = 'export const { ownsPrivateChat, commitChange } = globalThis.receiptFixture;';
            return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
        }
        return next(specifier, context);
    },
});
const { startInteraction, prepareScreen, prepareChange, receiveOneSpaceResult, decideOneSpaceAction } =
    require('../usecases/ai/directChat/oneSpaceDecisions.mts');
const { LiveFlow } = require('../usecases/ai/directChat/oneSpaceFlow.mts');
const { OneSpaceDecision, OneSpaceResult } = require('../core/conversation/oneSpacePage.mts');
let flow, receipt;

async function issue(req, kind, buffered) {
    req.session.marker = 'start';
    const owner = await startInteraction(req, 'user', 'thread', page);
    flow = buffered ? undefined : new LiveFlow(req, owner);
    const ticket = kind === 'screen' ? prepareScreen(flow, page, page.controls[0])
        : prepareChange(owner, 'fast', { name: 'fixture', args: { title: 'Synthetic proposal' }, summary: [], label: 'Fixture' }, flow);
    receipt = ticket.receipt;
    return { id: ticket.id || ticket.card.id, conversationId: 'thread', oneSpaceSessionId: page.sessionId, pageId: page.pageId };
}

async function endpoint({ type, item, identity, buffered, pause, interrupted, revoke, advance }) {
    const req = {
        connectorAuth: { ...account, ...identity },
        session: { user: { id: identity?.userId || 'user' }, marker: 'decision' }, pause, interrupted,
    };
    switch (type) {
        case 'screen': case 'native': return issue(req, type, buffered);
        case 'result': return receiveOneSpaceResult(req, OneSpaceResult.parse(item));
        case 'decision': return decideOneSpaceAction(req, OneSpaceDecision.parse(item));
        case 'receipt': return (await receipt).status;
        case 'stop': flow.stop(); break;
        case 'revoked': allow = !revoke; break;
        case 'paused': return !!resume;
        case 'resume': resume(); resume = null; break;
        case 'clock': {
            const now = Date.now();
            Date.now = () => now + advance;
            break;
        }
        case 'disconnect': return disconnect();
        case 'writes': return writes;
        default: throw new Error('Unknown fixture command');
    }
    return true;
}

async function listen() {
    if (client && client.status !== 'ready') await once(client, 'ready');
    process.on('message', async ({ request, command }) => {
        try {
            const result = await endpoint(command);
            process.send({ request, result });
        } catch (error) {
            process.send({ request, failure: error.message });
        }
    });
    process.send({ ready: true });
}
listen().catch(error => { throw error; });
