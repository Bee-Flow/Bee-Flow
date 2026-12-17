/**
 * Timing and concurrency for the paths a long-running chat shares with other
 * requests. No paths, model names, queue payloads or user/provider ids here.
 * The SDK enables the instruments before the server creates either pool.
 */
import { createRequire } from 'node:module';
import type { ServerResponse } from 'node:http';
import type { Meter } from '@opentelemetry/api';
import type { Pool, PoolClient } from 'pg';

const nodeRequire = createRequire(import.meta.url);
const onHeaders = nodeRequire('on-headers') as (response: ServerResponse, listener: () => void) => void;
const { bestEffort } = nodeRequire('../utils/bestEffort') as typeof import('../utils/bestEffort.js');

function instruments(meter: Meter) {
    const timer = (name: string, description: string) => meter.createHistogram(name, {
        description, unit: 'ms',
        advice: { explicitBucketBoundaries: [1, 5, 10, 25, 50, 100, 200, 300, 500, 1000, 2000, 5000,
            10000, 30000, 60000, 300000, 900000, 3600000, 86400000] },
    });
    return {
        streams: meter.createUpDownCounter('sse.streams.active', { description: 'Open SSE responses', unit: '{stream}' }),
        models: meter.createUpDownCounter('llm.streams.active', { description: 'Active direct chat provider streams', unit: '{stream}' }),
        queue: timer('llm.queue.wait', 'Time waiting for local admission or a direct chat retry'),
        first: timer('llm.first_text.duration', 'Direct chat turn start to first visible content'),
        checkout: timer('db.pool.wait', 'Postgres checkout including connection setup, excluding SQL execution'),
        age: timer('job.queue.age', 'Age since enqueue at each successful worker claim'),
        relay: meter.createCounter('automation.run.relay', { description: 'Run feed messages via Redis', unit: '{message}' }),
    };
}

let active: ReturnType<typeof instruments> | undefined;

export function enableCapacity(meter: Meter): void {
    active = instruments(meter);
}

function record(fn: (m: NonNullable<typeof active>) => void): void {
    if (!active) return;
    try { fn(active); } catch (err) { bestEffort('telemetry/capacity:record', err); }
}

export function recordLlmWait(kind: 'admission' | 'chat_retry', ms: number): void {
    if (Number.isFinite(ms)) record(m => m.queue.record(Math.max(0, ms), { kind }));
}

export function recordFirstText(ms: number): void {
    if (Number.isFinite(ms)) record(m => m.first.record(Math.max(0, ms)));
}

export function recordJobAge(queue: 'automation_event' | 'studio_data', ms: number): void {
    if (Number.isFinite(ms)) record(m => m.age.record(Math.max(0, ms), { queue }));
}

export function recordRunRelay(result: 'published' | 'received' | 'dropped'): void {
    record(m => m.relay.add(1, { result }));
}

// Count individual attempts. The SSE response stays open across retry waits.
export async function observeModelStream<T>(run: () => Promise<T>): Promise<T> {
    if (!active) return run();
    record(m => m.models.add(1));
    try { return await run(); } finally { record(m => m.models.add(-1)); }
}

// Inspect the final response headers. This includes raw writeHead calls as
// well as express.set() and flushHeaders(), without matching URL patterns.
export function observeStreams(res: ServerResponse): void {
    if (!active) return;
    onHeaders(res, () => {
        const type = res.getHeader('content-type');
        if (typeof type !== 'string' || !/^text\/event-stream(?:\s*;|$)/i.test(type) || res.destroyed) return;
        const end = () => {
            res.off('finish', end);
            res.off('close', end);
            res.off('error', end);
            record(m => m.streams.add(-1));
        };
        res.once('finish', end);
        res.once('close', end);
        res.once('error', end);
        record(m => m.streams.add(1));
    });
}

// pool.query uses the callback form internally. Direct callers often await
// connect(). Time the same boundary in both cases and keep the release hook.
export function observeCheckouts(pool: Pick<Pool, 'connect'>, name: 'core' | 'studio'): void {
    if (!active) return;
    const connect = pool.connect.bind(pool);
    type Callback = Parameters<Pool['connect']>[0];
    function timed(): Promise<PoolClient>;
    function timed(cb: Callback): void;
    function timed(cb?: Callback): Promise<PoolClient> | void {
        const start = performance.now();
        const finish = (status: 'ok' | 'error') =>
            record(m => m.checkout.record(performance.now() - start, { pool: name, status }));
        if (cb) {
            return connect((err, client, release) => {
                finish(err ? 'error' : 'ok');
                cb(err, client, release);
            });
        }
        return connect().then(
            client => { finish('ok'); return client; },
            (err: unknown) => { finish('error'); throw err; },
        );
    }
    pool.connect = timed;
}
