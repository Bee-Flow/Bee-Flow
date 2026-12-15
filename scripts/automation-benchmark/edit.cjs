'use strict';
const assert = require('node:assert/strict');
const { stats, parallelFor, clientPool, headers } = require('./metrics.cjs');

// Race two real editor saves with the same revision. A successful response
// must identify the persisted winner. The published copy stays unchanged.
module.exports = async function edit(ctx) {
    const { users, aid, query, def, parallel, write } = ctx;
    const pool = clientPool(ctx, 2 * parallel);
    const timings = { saved: [], conflict: [], denied: [] };
    const ids = Array.from({ length: users }, (_, i) => aid(i + 1, 8));

    async function request(user, id, change, route = user) {
        const start = performance.now();
        const reply = await pool.request(route, {
            path: '/api/automation/' + id,
            method: change ? 'PUT' : 'GET',
            headers: {
                ...headers(ctx, user),
                ...(change ? { origin: 'http://localhost:3002', 'content-type': 'application/json' } : {}),
            },
            body: change ? JSON.stringify(change) : undefined,
        });
        const result = await reply.body.json();
        return { status: reply.statusCode, result, elapsed: performance.now() - start };
    }

    async function read(user, id) {
        const { status, result } = await request(user, id);
        assert.equal(status, 200);
        assert.equal(result.automation.userId, ctx.uid(user));
        assert.equal(result.automation.id, id);
        assert.match(result.automation.draftRevision, /^[0-9a-f]{64}$/);
        return result.automation;
    }

    async function race(idx) {
        const user = idx + 1,
            id = ids[idx];
        const original = await read(user, id);
        const writeTab = async (tab) => {
            const label = 'Edited by ' + user + ' in tab ' + tab;
            const definition = structuredClone(original.definition);
            definition.steps[0].label = label;
            const change = { title: label, definition, expectedRevision: original.draftRevision };
            const reply = await request(user, id, change, tab === 'A' ? user : user + 1);
            return { ...reply, label };
        };
        const replies = await Promise.all([writeTab('A'), writeTab('B')]);
        const [saved, conflict] = replies.sort((a, b) => a.status - b.status);
        assert.equal(saved.status, 200);
        assert.equal(conflict.status, 409);
        assert.equal(conflict.result.code, 'automation_changed');
        const current = await read(user, id);
        assert.equal(current.title, saved.label);
        assert.equal(current.definition.steps[0].label, saved.label);
        assert.notEqual(current.draftRevision, original.draftRevision);
        assert.equal(current.draftRevision, saved.result.automation.draftRevision);
        assert.equal(current.liveVersion, original.liveVersion);
        const denied = await request(user, aid(0, user % 2 ? 1 : 2), { title: 'Read-only copy' });
        assert.equal(denied.status, 403);
        assert.ok(!denied.result.automation);
        timings.saved.push(saved.elapsed);
        timings.conflict.push(conflict.elapsed);
        timings.denied.push(denied.elapsed);
    }

    try {
        const start = performance.now();
        await parallelFor(parallel, users, race);
        const {
            rows: [verification],
        } = await query(
            'SELECT count(*)::int AS valid FROM automations WHERE id=ANY($1::text[]) AND live_version=1 AND live_definition_json=$2::jsonb AND NOT is_active',
            [ids, JSON.stringify(def)],
        );
        assert.equal(verification.valid, users);
        write({
            phase: 'editor',
            users,
            parallelPairs: parallel,
            elapsedMs: Math.round(performance.now() - start),
            savedMs: stats(timings.saved),
            conflictMs: stats(timings.conflict),
            deniedMs: stats(timings.denied),
            intactLiveCopies: verification.valid,
        });
    } finally {
        await pool.destroy();
    }
};
