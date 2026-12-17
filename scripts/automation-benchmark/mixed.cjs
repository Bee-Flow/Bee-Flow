'use strict';
const assert = require('node:assert/strict');
const { clientPool, stats, parallelFor, sampleMemory } = require('./metrics.cjs');
const { chat, search } = require('./chat.cjs');
const { readRoutes } = require('./reads.cjs');
const { duringLoad } = require('./background.cjs');

const routes = ['list', 'get', 'runs', 'shared', 'permissions', 'ready'];
const clock = () => performance.now();
const round = (n) => Math.round(n * 10) / 10;

// Rotate the first user of each group. Otherwise every fourth turn is
// always sticky to the same API when two replicas serve an even user count.
function chatTarget(i, users) {
    const group = Math.floor(i / 4);
    const position = (i + group) % 4;
    return { n: 1 + (4 * group + position) % users, attached: i % 4 === 0 };
}

// Keep the offered API rate independent of the responses. A saturated load
// generator must report dropped requests instead of slowing the clock down.
async function atRate({ start, seconds, delay }, rate, limit, request, dropped) {
    const pending = new Set();
    for (let i = 0; i < seconds * rate; i++) {
        const due = start + i * 1000 / rate;
        const wait = due - clock();
        if (wait > 0) await delay(wait);
        if (pending.size >= limit || clock() >= start + seconds * 1000) {
            dropped();
            continue;
        }
        const work = request(i, Math.max(0, clock() - due)).finally(() => pending.delete(work));
        pending.add(work);
    }
    await Promise.all(pending);
}

function results() {
    const times = [], errors = {};
    function failed(code) { errors[code] = (errors[code] || 0) + 1; }
    async function record(request) {
        try {
            times.push(await request());
            return true;
        } catch (err) {
            // Fixed HTTP, assertion and transport codes only. No bodies or headers.
            failed(/^[A-Z_0-9]{1,40}$/.test(err.code) ? err.code : 'INVALID_RESPONSE');
            return false;
        }
    }
    return {
        times, errors, record, dropped: () => failed('DROPPED'),
        failures: () => Object.values(errors).reduce((sum, n) => sum + n, 0),
    };
}

function chatStats(turns) {
    const by = (field) => stats(turns.map((t) => t[field]));
    return {
        firstTextMs: by('firstMs'), providerFirstMs: by('providerMs'),
        firstTextExcludingProviderMs: by('overheadMs'), totalMs: by('totalMs'),
    };
}

// The SQL counters cover the real client queries, including an old server
// that still reads every document. Never emit statement text or parameters.
async function lookupStats(query) {
    const { rows: [s] } = await query(`SELECT
        coalesce(sum(calls) FILTER (WHERE query ILIKE 'SELECT id::text FROM documents WHERE knowledge_base_id%'),0)::int AS calls,
        coalesce(sum(rows) FILTER (WHERE query ILIKE 'SELECT id::text FROM documents WHERE knowledge_base_id%'),0)::bigint AS docs,
        coalesce(sum(calls) FILTER (WHERE query LIKE '%AS vec_score%FROM kb_chunks%'),0)::int AS vectors
        FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())`);
    return s;
}

async function preflight(ctx, searchHttp, chatHttp, plan) {
    await search(ctx, searchHttp, 1, 'fixture10');
    const before = await lookupStats(ctx.query);
    const times = [];
    await parallelFor(plan.smoke ? 2 : 4, plan.smoke ? 4 : 40, async (i) => {
        times.push(await search(ctx, searchHttp, 1 + i % ctx.users, plan.term(i)));
    });
    const after = await lookupStats(ctx.query);
    const lookups = after.calls - before.calls;
    ctx.write({
        phase: 'search', latencyMs: stats(times), lookups, vectorQueries: after.vectors - before.vectors,
        documentRowsPerLookup: lookups ? round((Number(after.docs) - Number(before.docs)) / lookups) : null,
    });
    assert.equal(lookups, times.length);
    assert.equal(after.vectors - before.vectors, times.length);
    const warm = await Promise.all([chat(ctx, chatHttp, 1, null), chat(ctx, chatHttp, 2, 'fixture10')]);
    ctx.write({ phase: 'chat', ...chatStats(warm) });
}

async function load(ctx, plan, http, monitor) {
    const api = results(), kb = results(), turns = results();
    const { read } = readRoutes(ctx);
    const users = new Set(), lag = [], active = [];
    const { streamMs, streams, seconds, apiRate, term } = plan;
    const start = clock() + streamMs;
    const end = start + 1000 * seconds;
    const schedule = { start, seconds, delay: ctx.delay };
    let next = 0, minute = 1, reported = 0;
    const observe = setInterval(() => {
        const now = clock();
        if (now >= start && now < end) active.push(plan.active);
        if (now < start + minute * 60000 || minute * 60 > seconds) return;
        ctx.write({ phase: 'progress', elapsedSec: minute * 60, api: api.times.length,
            lastMinuteApiMs: stats(api.times.slice(reported)), chats: turns.times.length, active: plan.active,
            peakServerMiB: monitor.peak(), errors: api.failures() + kb.failures() + turns.failures() });
        reported = api.times.length;
        minute++;
    }, 100);
    ctx.write({ phase: 'ramp', streams, seconds, apiRate, rampMs: streamMs });
    const reads = (i, behind) => {
        const n = 1 + i % ctx.users;
        users.add(n);
        lag.push(behind);
        const route = routes[(i + Math.floor(i / ctx.users)) % routes.length];
        return api.record(async () => (await read(http.api, route, n)).dt);
    };
    const searches = (i) => kb.record(() => search(ctx, http.kb, 1 + i % ctx.users, term(1000 + i)));
    async function stream(slot) {
        await ctx.delay(Math.max(0, start - streamMs + slot * streamMs / streams - clock()));
        while (clock() < end) {
            const i = next++;
            const { n, attached } = chatTarget(i, ctx.users);
            const ok = await turns.record(async () => ({
                ...await chat(ctx, http.chat, n, attached ? term(2000 + i) : null), attached,
            }));
            // Do not turn a refusal or broken server into a retry storm.
            if (!ok) await ctx.delay(streamMs);
        }
    }
    try {
        await Promise.all([
            atRate(schedule, apiRate, 64, reads, api.dropped),
            atRate(schedule, 1, 4, searches, kb.dropped),
            parallelFor(streams, streams, stream),
            duringLoad(ctx, start, seconds),
        ]);
    } finally {
        clearInterval(observe);
    }
    const failures = api.failures() + kb.failures() + turns.failures();
    const total = api.times.length + kb.times.length + turns.times.length + failures;
    const sampled = stats(active);
    ctx.write({
        phase: 'mixed', seconds, accounts: users.size, peakServerMiB: monitor.peak(),
        successfulApiPerSec: round(api.times.length / seconds), apiMs: stats(api.times), dispatchLagMs: stats(lag),
        kbMs: stats(kb.times), peakModelStreams: sampled?.max, sampledModelStreams: sampled,
        meanModelStreams: round(active.reduce((sum, n) => sum + n, 0) / active.length),
        chats: chatStats(turns.times), withKb: chatStats(turns.times.filter((t) => t.attached)),
        failures, requests: total, errorPercent: Number((100 * failures / total).toFixed(4)),
        errors: { api: api.errors, search: kb.errors, chat: turns.errors },
    });
    assert.equal(failures, 0);
    assert.equal(users.size, ctx.users);
    assert.equal(api.times.length, seconds * apiRate);
    assert.equal(kb.times.length, seconds);
    assert.ok(sampled && sampled.max > 0 && sampled.max <= streams);
    assert.equal(turns.times.filter((t) => t.attached).length, Math.ceil(next / 4));
}

async function prepare(ctx, seconds) {
    const smoke = ctx.users === 5;
    const documents = smoke ? 100 : 100000;
    await require('./corpus.cjs').seed(ctx, documents);
    const plan = {
        smoke, seconds, streamMs: smoke ? 1000 : 20000, streams: smoke ? 4 : 100,
        apiRate: smoke ? 5 : 60, active: 0,
        term: (i) => 'fixture' + (1 + (i * 7919) % documents),
        providerEvent(event) {
            if (event === 'start') plan.active++;
            if (event === 'end') plan.active--;
        },
        async run(client) {
            const http = { api: clientPool(client, 64), kb: clientPool(client, 8), chat: clientPool(client, 2 * plan.streams) };
            const monitor = sampleMemory(client.serverPids);
            try {
                await preflight(client, http.kb, http.chat, plan);
                await load(client, plan, http, monitor);
            } finally {
                monitor.stop();
                await Promise.all(Object.values(http).map((pool) => pool.destroy()));
            }
        },
    };
    return plan;
}

module.exports = { prepare, atRate, results, chatTarget };
