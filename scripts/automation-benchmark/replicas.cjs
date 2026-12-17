'use strict';
// Both ends are private loopback sockets inside the launcher's isolated
// network namespace. Only the second API loses its connection to Redis.
const assert = require('node:assert/strict');
const { createServer, connect } = require('node:net');
const { once } = require('node:events');
const { headers, parallelFor } = require('./metrics.cjs');

async function redisLink() {
    assert.equal(__dirname, '/scenario');
    assert.equal(process.cwd(), '/app');
    assert.ok(Object.values(require('node:os').networkInterfaces()).flat().every((entry) => entry.internal));
    const sockets = new Set();
    const host = '127.0.0.1';
    let online = true;
    const proxy = createServer((client) => {
        if (!online) return client.destroy();
        const redis = connect({ host, port: 6379 });
        function close() {
            sockets.delete(close);
            client.destroy();
            redis.destroy();
        }
        sockets.add(close);
        for (const socket of [client, redis]) {
            socket.on('error', close);
            socket.once('close', close);
        }
        client.pipe(redis).pipe(client);
    });
    proxy.listen(0, host);
    await once(proxy, 'listening');
    const cut = () => {
        online = false;
        for (const close of sockets) close();
    };
    return {
        urls: ['redis://127.0.0.1:6379', 'redis://127.0.0.1:' + proxy.address().port],
        cut,
        restore() { online = true; },
        async close() {
            cut();
            await new Promise((resolve) => proxy.close(resolve));
        },
    };
}

async function waitFor(ctx, clients, live) {
    const deadline = performance.now() + 45000;
    while (clients.some(c => c.live !== live) && !clients.some(c => c.network) && performance.now() < deadline)
        await ctx.delay(20);
    for (const client of clients) {
        assert.equal(client.network, undefined);
        assert.equal(client.live, live, 'the open stream must signal changes in Redis delivery');
    }
}

async function interrupt(ctx, clients) {
    // Odd-numbered accounts start on API 1 and watch on API 2.
    ctx.link.cut();
    await waitFor(ctx, clients.filter(c => c.n % 2 === 1), false);
    // The healthy process can only hear about a missed publication once
    // the isolated publisher returns. Require a new refresh signal then.
    for (const client of clients) if (client.n % 2 === 0) client.live = undefined;
}

// Model Studio refreshing the selection on the same server as its SSE stream.
// A completed run missed during the interruption remains readable through
// the same session and server, including while Redis is still unavailable.
async function recover(ctx, clients, http) {
    const check = async (client) => {
        const res = await http.request(client.n + 1, {
            method: 'GET', path: '/api/automation/runs/' + encodeURIComponent(client.runId),
            headers: headers(ctx, client.n), signal: AbortSignal.timeout(10000),
        });
        assert.equal(res.statusCode, 200);
        const { run } = await res.body.json();
        assert.equal(run.id, client.runId);
        assert.equal(run.userId, ctx.uid(client.n));
        assert.equal(run.status, 'success');
    };
    const checkAll = () => parallelFor(ctx.parallel, clients.length, i => check(clients[i]));
    await checkAll();
    ctx.link.restore();
    await waitFor(ctx, clients, true);
    await checkAll();
    for (const client of clients) {
        assert.equal(client.network, undefined);
        assert.deepEqual(client.events, []);
    }
    ctx.write({ phase: 'redis_recovery', disconnectedApi: 2, streamsKeptOpen: clients.length,
        confirmedReads: 2 * clients.length });
}

// User 1 owns the workflow. Other members may edit it, including both
// the colleague who presses Test and one who should receive nothing.
async function share(ctx, index) {
    await ctx.query(`INSERT INTO automation_shares (id,automation_id,principal_type,principal_id,role,created_by)
        VALUES ('bench_shared_test',$1,'group',$2,'edit',$3)`, [ctx.aid(1, index), ctx.group, ctx.uid(1)]);
}

function sharingViews(ctx, index, viewer) {
    return [
        viewer(1, ctx.starter, ctx.aid(1, index)),
        viewer(1, ctx.starter, ctx.aid(1, index + 1)),
        viewer(1, 3),
    ];
}

async function checkSharing(ctx, owner, peers) {
    const [starter, otherWorkflow, colleague] = peers;
    const deadline = performance.now() + 5000;
    while (!starter.end && !starter.network && performance.now() < deadline) await ctx.delay(20);
    for (const peer of peers) {
        assert.equal(peer.network, undefined);
        assert.equal(peer.unauthorised, 0);
    }
    assert.ok(starter.end);
    assert.deepEqual(starter.events, owner.events);
    assert.deepEqual(otherWorkflow.events, []);
    assert.deepEqual(colleague.events, []);
    ctx.write({ phase: 'shared_test', owner: owner.events.length, starter: starter.events.length,
        otherWorkflow: otherWorkflow.events.length, otherEditor: colleague.events.length });
}

module.exports = { redisLink, interrupt, recover, share, sharingViews, checkSharing };
