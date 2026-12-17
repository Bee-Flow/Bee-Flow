'use strict';
const assert = require('node:assert/strict');
const { stats, sampleMemory, parallelFor, clientPool, headers } = require('./metrics.cjs');

async function execute(ctx, kind, i, inflight, outage = false) {
    const { users, aid, uid, def, pg, delay, write, size } = ctx;
    const series = 'synthetic-' + kind;
    const http = clientPool(ctx, inflight);
    const sse = clientPool(ctx, ctx.starter ? 8 : users);
    const clients = [];
    const viewer = (n, account = n, scope = null) => ({
        n, account, scope, ac: new AbortController(), events: [], unauthorised: 0,
    });
    const peers = ctx.starter ? require('./replicas.cjs').sharingViews(ctx, i, viewer) : [];
    const round = (x) => Math.round(x * 10) / 10;
    const counts = (keys) =>
        keys.reduce((out, key) => {
            out[key] = (out[key] || 0) + 1;
            return out;
        }, {});
    const workers = (limit, task) => parallelFor(limit, users, (idx) => task(clients[idx]));
    let retiring = false;
    function onFrame(client, raw) {
        const data = raw.replace(/^data:\s*/, '');
        const event = JSON.parse(data);
        const n = client.n;
        if (event.userId !== uid(n) || event.automationId !== aid(n, i) || event.startedByUserId !== uid(ctx.starter ?? n))
            client.unauthorised++;
        if (ctx.link && ['error', 'input', 'output', 'summary'].some((key) => key in event))
            client.unauthorised++;
        client.events.push({
            type: event.type,
            id: event.runId,
            step: event.stepId,
            status: event.status,
            isTest: event.isTest,
        });
        if (event.type === 'run.finished' || event.type === 'run.failed') client.end = performance.now();
    }
    async function subscribe(client) {
        const start = performance.now();
        const { body, statusCode } = await sse.request(client.n + (ctx.link ? 1 : 0), {
            path: '/api/automation/_runs/stream' + (client.scope ? '?automationId=' + encodeURIComponent(client.scope) : ''),
            method: 'GET',
            headers: { ...headers(ctx, client.account), accept: 'text/event-stream' },
            signal: client.ac.signal,
        });
        if (statusCode !== 200) {
            await body.dump();
            throw Error('subscribe rejected HTTP ' + statusCode);
        }
        client.connected = performance.now() - start;
        client.pump = (async () => {
            let buf = '';
            for await (const chunk of body) {
                buf += chunk.toString('utf8');
                let j;
                while ((j = buf.indexOf('\n\n')) >= 0) {
                    const frame = buf.slice(0, j).trim();
                    if (frame.startsWith('data:')) onFrame(client, frame);
                    if (frame.startsWith('event: runs.delivery\n')) {
                        client.live = JSON.parse(frame.split('\ndata: ')[1]).live;
                    }
                    buf = buf.slice(j + 2);
                }
            }
            if (!retiring) client.network = 'unexpected EOF';
        })().catch((e) => {
            if (!retiring) client.network = e.name;
        });
    }
    async function start(client) {
        const n = client.n;
        const body = JSON.stringify({
            respond: 'created',
            ...(kind === 'test' ? { test: true } : {}),
            triggerPayload: { fixture: series, person: n },
        });
        client.start = performance.now();
        try {
            const reply = await http.request(n, {
                path: '/api/automation/' + aid(n, i) + (kind === 'dry' ? '/dry-run' : '/run'),
                method: 'POST',
                headers: {
                    ...headers(ctx, ctx.starter ?? n),
                    'content-type': 'application/json',
                    origin: 'http://localhost:3002',
                },
                body,
            });
            const txt = await reply.body.text();
            client.ack = performance.now();
            client.status = reply.statusCode;
            if (reply.statusCode !== 202) {
                client.error = 'HTTP ' + reply.statusCode;
                return;
            }
            const json = JSON.parse(txt);
            if (typeof json.runId !== 'string' || !json.pending || !json.accepted)
                throw Error('bad acknowledgement');
            client.runId = json.runId;
        } catch (e) {
            client.error = e.name;
        }
    }
    async function rows() {
        const ids = clients.filter((c) => c.runId).map((c) => c.runId);
        if (!ids.length) return [];
        const query = `SELECT r.id,r.automation_id,r.user_id,r.started_by_user_id,r.trigger_payload->>'fixture' AS fixture,
 r.trigger_payload->>'person' AS person,r.status,r.is_test,r.mode,r.duration_ms,r.error_class,
 COUNT(*) FILTER (WHERE s.status='success' and s.step_type='set')::int AS done,
 COUNT(*) FILTER (WHERE s.status='success')::int AS successes,
 count(s.step_id)::int AS steps, count(distinct s.step_id)::int AS unique_steps
 FROM automation_runs r LEFT JOIN automation_run_steps s ON s.run_id=r.id WHERE r.id=any($1::text[])
 GROUP BY r.id`;
        return (await pg.query(query, [ids])).rows;
    }
    const aids = Array.from({ length: users }, (_, idx) => aid(idx + 1, i));
    const check = await pg.query(
        `select count(*)::int as valid from automations
 where id=any($1::text[]) AND definition_json=$2::jsonb and live_definition_json=$2::jsonb
 and trigger_type='manual' and not is_active and live_version=1`,
        [aids, JSON.stringify(def)],
    );
    assert.equal(check.rows[0].valid, users, 'only inert synthetic workflows may be tested');
    for (let n = 1; n <= users; n++) clients.push(viewer(n));
    const streams = [...clients, ...peers];
    const monitor = sampleMemory(ctx.serverPids);
    try {
        const s0 = performance.now();
        await workers(Math.min(users, 32), subscribe);
        await Promise.all(peers.map(subscribe));
        const t0 = performance.now();
        const opened = round((t0 - s0) / 1000);

        if (outage) await require('./replicas.cjs').interrupt(ctx, clients);
        await workers(inflight, start);
        const afterDispatch = performance.now();
        const ids = clients.filter((c) => c.runId).map((c) => c.runId);
        let result;
        const deadline = afterDispatch + 150000;
        while (true) {
            result = await rows();
            if (performance.now() > deadline) break;
            const done = result.filter((r) => !['queued', 'running'].includes(r.status)).length;
            if (done === ids.length && (outage || kind === 'dry' || clients.every((c) => c.end || !c.runId || c.network)))
                break;
            await delay(300);
        }
        const t1 = performance.now();
        const indexed = new Map(result.map((r) => [r.id, r]));
        const {
            rows: [{ actual }],
        } = await pg.query(
            `SELECT count(*)::int AS actual FROM automation_runs
 WHERE automation_id=ANY($1::text[]) AND trigger_payload->>'fixture'=$2`,
            [aids, series],
        );
        assert.equal(actual, users, 'each submitted run was created exactly once');
        if (outage) await require('./replicas.cjs').recover(ctx, clients, http);
        if (peers.length) await require('./replicas.cjs').checkSharing(ctx, clients[0], peers);
        for (const c of clients) {
            const r = indexed.get(c.runId);
            if (!r) continue;
            c.persisted =
                r.user_id === uid(c.n) &&
                r.started_by_user_id === uid(ctx.starter ?? c.n) &&
                r.automation_id === aid(c.n, i) &&
                r.person === String(c.n) &&
                r.fixture === series;
            c.correct =
                r.status === 'success' &&
                r.steps === r.unique_steps &&
                r.done === size &&
                r.successes === r.steps &&
                r.mode === (kind === 'dry' ? 'dry_run' : 'live') &&
                r.is_test === (kind !== 'live');
            const types = c.events.map((e) => e.type);
            const allSteps = def.steps.every((step, index) => {
                const start = c.events[1 + index * 2];
                const finish = c.events[2 + index * 2];
                return (
                    start?.type === 'step.started' &&
                    start.step === step.id &&
                    finish?.type === 'step.finished' &&
                    finish.step === step.id &&
                    finish.status === 'success'
                );
            });
            c.complete =
                kind === 'dry' || outage
                    ? !types.length
                    : types[0] === 'run.started' &&
                      types.at(-1) === 'run.finished' &&
                      c.events[0].isTest === (kind === 'test') &&
                      types.length === def.steps.length * 2 + 2 &&
                      allSteps &&
                      c.events.every((e) => c.runId === e.id);
        }
        const summary = {
            series,
            ...(ctx.link ? { crossReplica: true, outage } : {}),
            kind,
            users,
            inflight,
            opened,
            activeAtDispatch: clients.filter((c) => !c.network).length,
            acks: ids.length,
            uniqueAcks: new Set(ids).size,
            errors: counts(clients.filter((c) => c.error).map((c) => c.error)),
            stored: result.length,
            correctOwners: clients.filter((c) => c.persisted).length,
            successful: clients.filter((c) => c.correct).length,
            statuses: counts(result.map((r) => r.status)),
            dbErrors: counts(result.filter((r) => r.error_class).map((r) => r.error_class)),
            stepRows: counts(result.map((r) => r.steps)),
            events: counts(clients.flatMap((c) => c.events.map((e) => e.type))),
            crossAudience: clients.reduce((sum, c) => sum + c.unauthorised, 0),
            sseComplete: clients.filter((c) => c.complete).length,
            interrupted: counts(clients.filter((c) => c.network).map((c) => c.network)),
            dispatchSec: round((afterDispatch - t0) / 1000),
            totalSec: round((t1 - t0) / 1000),
            connectMs: stats(clients.map((c) => c.connected)),
            ackMs: stats(clients.filter((c) => c.runId).map((c) => c.ack - c.start)),
            completeMs: stats(clients.filter((c) => c.end).map((c) => c.end - c.start)),
            dbMs: stats(result.map((r) => Number(r.duration_ms))),
            peakServerMiB: monitor.peak(),
        };
        write({ phase: 'executions', ...summary });
        for (const k of [
            'activeAtDispatch',
            'acks',
            'uniqueAcks',
            'stored',
            'correctOwners',
            'successful',
            'sseComplete',
        ])
            assert.equal(summary[k], users, k);
        assert.equal(summary.crossAudience, 0, 'wrong audience');
    } finally {
        monitor.stop();
        retiring = true;
        for (const c of streams) c.ac.abort();
        await Promise.all(streams.map((c) => c.pump));
        await Promise.all([sse.destroy(), http.destroy()]);
    }
}

module.exports = async function executions(ctx) {
    if (ctx.link) {
        // First prove that an echo from Redis never doubles an event on the
        // originating API. Then isolate API 2 for both directions of delivery.
        await execute({ ...ctx, link: null, users: 1 }, 'live', 15, 1);
        await execute(ctx, 'live', 14, ctx.parallel, true);
        await require('./replicas.cjs').share(ctx, 16);
        await execute({ ...ctx, users: 1, starter: 2 }, 'test', 16, 1);
    }
    await execute(ctx, 'test', 11, ctx.parallel);
    await execute(ctx, 'live', 12, Math.min(64, ctx.users));
    await execute(ctx, 'dry', 13, ctx.parallel);
};
