'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pollTalkCards } = require('./pollTalkCards.mts');

function setup(size) {
    const queue = Array.from({ length: size }, (_, id) => ({
        id: String(id), approvalId: 'a', organizationId: id % 2 ? 'b' : 'a', userId: 'owner',
        externalRef: { roomToken: 'r', messageId: id },
    }));
    const log = { contexts: [], messages: [], errors: [], votes: [] };
    const ports = {
        claim: async n => queue.splice(0, n),
        context: async (owner, org) => {
            log.contexts.push([owner, org]);
            return { baseUrl: org, fetch: async (url, opts) => { assert.ok(opts.signal instanceof AbortSignal); } };
        },
        list: async ({ messageId, ncFetch, baseUrl }) => {
            await ncFetch(baseUrl);
            log.messages.push(messageId);
            if (messageId === 2) throw new Error('one server was offline');
            return [{ actorId: 'ada', actorType: 'users', reaction: '👍' }];
        },
        vote: async (org, actor, room, id) => { log.votes.push([org, id]); return true; },
        onError: e => log.errors.push(e.message),
    };
    return { ports, log, queue };
}

test('a busy fallback has bounded concurrency, cached tenant identities and progress past a broken card', async () => {
    const { ports, log, queue } = setup(505);
    let active = 0, peak = 0;
    const list = ports.list;
    ports.list = async req => {
        active += 1;
        peak = Math.max(peak, active);
        try { return await list(req); }
        finally { active -= 1; }
    };
    const first = await pollTalkCards(ports);
    assert.deepEqual(first, { checked: 200, counted: 199, timedOut: false });
    assert.deepEqual(log.contexts, [['owner', 'a'], ['owner', 'b']]);
    assert.deepEqual(log.errors, ['one server was offline']);
    assert.equal(peak, 4);
    await pollTalkCards(ports);
    await pollTalkCards(ports);
    assert.equal(queue.length, 0);
    assert.equal(new Set(log.messages).size, 505);
    assert.ok(log.votes.every(([org, id]) => org === (id % 2 ? 'b' : 'a')));
});

test('a slow round stops claims when its time runs out and the next tick continues with untouched cards', async () => {
    const { ports, queue } = setup(505);
    let ms = 100;
    const list = ports.list;
    ports.list = async req => { ms = 120; return list(req); };
    const first = await pollTalkCards(ports, { budgetMs: 20, now: () => ms });
    assert.ok(first.timedOut);
    assert.equal(queue.length, 501);
    assert.equal(queue[0].id, '4');
    const next = await pollTalkCards(ports, { limit: 5, now: () => ms });
    assert.equal(next.counted, 5);
    assert.equal(queue[0].id, '9');
});

test('a failed context lookup is isolated and no work starts after the deadline', async () => {
    const { ports, log, queue } = setup(8);
    await pollTalkCards(ports, { budgetMs: 0 });
    assert.equal(queue.length, 8);
    const context = ports.context;
    ports.context = (user, org) => org === 'a' ? Promise.reject(new Error('no session')) : context(user, org);
    assert.equal((await pollTalkCards(ports)).counted, 4);
    assert.deepEqual(log.errors, ['no session']);
});
