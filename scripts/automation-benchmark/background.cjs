'use strict';
// Put only locally seeded, inert workflows in the path of the real scheduler
// and event worker. No manual tick. A missed worker wakeup must self-heal.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { stats, parallelFor } = require('./metrics.cjs');
const provider = 'approvals';
const eventType = 'approval.decided';

async function enqueue(ctx, ids, stream, batch, pace) {
    const { query, uid, org, users, fromServer } = ctx;
    const store = fromServer('./stores/automationStore');
    await store.initDB();
    const lost = Math.min(12, Math.ceil(users / 10));
    const subIds = ids.map((_, idx) => stream + '_' + idx);
    const insert = await query(
        `INSERT INTO automation_event_subscriptions
        (id, automation_id, user_id, provider, event_type, mode, trigger_step_id)
        SELECT sub,id,user_id,$3,$4,'webhook','start'
        FROM unnest($1::text[], $2::text[]) AS pair(sub,flow) JOIN automations ON flow=automations.id`,
        [subIds, ids, provider, eventType],
    );
    assert.equal(insert.rowCount, users);
    const start = performance.now();
    async function push(idx, offset) {
        const sub = {
            id: subIds[idx],
            provider,
            eventType,
            automationId: ids[idx],
            userId: uid(idx + 1),
            organizationId: org,
            triggerStepId: 'start',
        };
        const events = Array.from({ length: batch }, (_, i) => ({
            approvalId: stream + '_' + idx + '_' + (offset + i),
            decision: 'approved',
            idx,
            seq: offset + i,
        }));
        assert.deepEqual(await store.commitEventBatch(sub, null, events, 'push'), { queued: batch });
    }
    if (pace) {
        // Feed one real event per second while chats and API reads continue.
        // Lease recovery is tested separately by the automation-only run.
        for (let i = 0; i < pace.seconds; i++) {
            const wait = pace.start + 1000 * i - performance.now();
            if (wait > 0) await ctx.delay(wait);
            pace.sent[i] = Date.now();
            await push(i % users, Math.floor(i / users));
        }
        return {};
    }
    await parallelFor(12, users, (idx) => push(idx, 0));
    // Claim with the production SQL, then simulate lease expiry before
    // admission. Every one of these events must still reach exactly one run.
    const claims = await store.claimEventDeliveries(lost);
    assert.equal(claims.length, lost);
    const expired = await query(
        `UPDATE automation_event_deliveries SET available_at=now()-interval '1 second'
        WHERE id=ANY($1::bigint[]) AND subscription_id=ANY($2::text[]) AND claim_id=$3`,
        [claims.map((x) => x.lease.id), subIds, claims[0].lease.claimId],
    );
    assert.equal(expired.rowCount, lost);
    return { expiredLeases: lost, insertMs: Math.round(performance.now() - start) };
}

async function drain(ctx, ids, scheduled) {
    let peak = 0;
    const instances = new Set();
    const until = performance.now() + 300_000;
    while (performance.now() < until) {
        const {
            rows: [state],
        } = await ctx.query(
            `SELECT
            count(*) FILTER(where running_instance_id is not null)::int AS running,
            array_agg(DISTINCT split_part(running_instance_id, ':', 1)) FILTER(where running_instance_id is not null) AS instances,
            count(*) FILTER(where running_instance_id is null and last_status='success'
                and (not $2::boolean or next_run_at > now()))::int AS released,
            (SELECT count(*)::int FROM automation_event_deliveries) AS pending
            FROM automations WHERE id=any($1::text[])`,
            [ids, scheduled],
        );
        peak = Math.max(peak, state.running);
        for (const id of state.instances || []) instances.add(id);
        if (!state.running && !state.pending && state.released === ids.length) {
            return { peak, sampledWorkers: instances.size };
        }
        await ctx.delay(250);
    }
    throw new Error('Worker did not drain its queue within five minutes');
}

async function run(ctx, slot, batch, pace) {
    const { users, query, aid, uid, def, size, write } = ctx;
    const scheduled = batch === 0;
    const kind = scheduled ? 'schedule' : 'app_event';
    const expected = pace?.seconds || users * (batch || 1);
    const ids = Array.from({ length: users }, (_, idx) => aid(idx + 1, slot));
    const stream = 'bench_job_' + randomUUID();
    const cron = '0 1 1 ' + (((new Date().getUTCMonth() + 3) % 12) + 1) + ' *';
    const trigger = scheduled
        ? { label: 'Annual test', kind, schedule: { cron, tz: 'UTC' } }
        : { label: 'Decision received', kind, appEvent: { provider, event: eventType } };
    const spec = { ...def, trigger: { ...def.trigger, ...trigger } };
    const {
        rows: [{ start }],
    } = await query('SELECT now() AS start');
    const update = await query(
        `UPDATE automations SET definition_json=$2::jsonb,live_definition_json=$2::jsonb,
        trigger_type=$3,is_active=true,schedule_cron=$4,schedule_tz='UTC',
        next_run_at=CASE WHEN $5 THEN now()-interval '1 second' END
        WHERE id=any($1::text[]) AND NOT is_active AND live_version=1 AND trigger_type='manual'
        AND running_instance_id IS NULL AND next_run_at IS NULL AND definition_json=$6::jsonb
        AND live_definition_json=$6::jsonb`,
        [ids, JSON.stringify(spec), kind, scheduled ? cron : null, scheduled, JSON.stringify(def)],
    );
    assert.equal(update.rowCount, users, 'only inert fixture workflows may run');
    const enqueued = scheduled ? {} : await enqueue(ctx, ids, stream, batch, pace);
    const { peak, sampledWorkers } = await drain(ctx, ids, scheduled);
    const { rows } = await query(
        `SELECT r.id,r.automation_id,r.user_id,r.status,r.duration_ms,r.is_test,
        r.trigger_payload,r.root_step_id,r.started_at,r.finished_at,
        count(*) filter (where s.status='success' and s.step_type='set')::int AS completed,
        count(distinct s.step_id)::int as unique_steps,count(s.step_id)::int as steps
        FROM automation_runs r LEFT JOIN automation_run_steps s ON s.run_id=r.id
        WHERE r.automation_id=any($1::text[]) AND r.trigger_kind=$2 AND r.started_at>=$3
        GROUP BY r.id ORDER BY r.started_at`,
        [ids, kind, start],
    );
    assert.equal(rows.length, expected);
    const positions = new Map();
    const queueMs = [];
    for (const row of rows) {
        const number = Number(row.user_id.slice('bench_u_'.length));
        assert.equal(row.user_id, uid(number));
        assert.equal(row.automation_id, aid(number, slot));
        assert.equal(row.status, 'success');
        assert.equal(row.is_test, false);
        assert.equal(row.completed, size);
        assert.equal(row.unique_steps, row.steps);
        const seq = positions.get(number) || 0;
        positions.set(number, seq + 1);
        if (!scheduled) {
            assert.equal(row.root_step_id, 'start');
            assert.equal(row.trigger_payload.approvalId, stream + '_' + (number - 1) + '_' + seq);
            assert.equal(row.trigger_payload.seq, seq);
            if (pace) {
                const pushedAt = pace.sent[seq * users + number - 1];
                assert.ok(Number.isFinite(pushedAt));
                queueMs.push(row.started_at - pushedAt);
            }
        }
    }
    assert.equal(positions.size, users);
    if (!pace) assert.ok([...positions.values()].every((n) => n === (batch || 1)));
    assert.ok(peak <= (scheduled ? 5 : 6) * ctx.replicas, 'default worker concurrency exceeded');
    assert.ok(sampledWorkers <= ctx.replicas, 'unexpected queue worker');
    const first = rows[0].started_at;
    const last = Math.max(...rows.map((r) => Number(r.finished_at)));
    write({
        phase: kind,
        users,
        ...(pace ? { eventsPerSecond: 1, queueMs: stats(queueMs) } : { perAccount: batch || 1 }),
        successful: rows.length,
        ...enqueued,
        peakSampledActive: peak,
        sampledWorkers,
        waitForTickMs: first - start,
        processingMs: last - first,
        totalMs: last - start,
        startOffsetMs: stats(rows.map((r) => r.started_at - first)),
        durationMs: stats(rows.map((r) => r.duration_ms)),
    });
    const closed = await query(
        `UPDATE automations SET is_active=false,next_run_at=NULL
        WHERE id=ANY($1::text[]) AND trigger_type=$2 AND running_instance_id IS NULL`,
        [ids, kind],
    );
    assert.equal(closed.rowCount, users);
}

module.exports = async function background(ctx) {
    await run(ctx, 17, 1);
    await run(ctx, 18, 3);
    await run(ctx, 19, 0);
};
module.exports.duringLoad = (ctx, start, seconds) =>
    run({ ...ctx, users: Math.min(ctx.users, seconds) }, 17, 1, { start, seconds, sent: [] });
