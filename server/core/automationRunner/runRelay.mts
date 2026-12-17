/**
 * Personal run notifications for other API processes. Each process has one
 * subscription and publishes once per event, even with two participants.
 * Postgres holds the history. A missed message asks readers to refresh it.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Redis } from 'ioredis';
import type { RunEvent } from '../runEventBus.js';
import { recordRunRelay } from '../../telemetry/capacity.mts';

const nodeRequire = createRequire(import.meta.url);
const { createSecretBox } = nodeRequire('../../utils/secretBox') as typeof import('../../utils/secretBox.js');
const log = nodeRequire('../../telemetry/log') as typeof import('../../telemetry/log.js');

const MAX_PENDING = 1024;
const MAX_SENDERS = 512;
const MAX_AGE_MS = 60_000;
const MAX_FRAME = 64 * 1024;
const fields = new Set([
    'type', 'at', 'userId', 'startedByUserId', 'automationId', 'runId', 'rootRunId', 'continuedBy',
    'triggerKind', 'mode', 'kind', 'title', 'version', 'isTest', 'stepId', 'stepType',
    'status', 'durationMs', 'handledErrorCount', 'errorClass',
]);

// Error text, summaries, inputs and outputs stay off the Redis channel.
function metadata(event: RunEvent) {
    return Object.fromEntries(Object.entries(event).filter(([name, value]) =>
        fields.has(name) && (value === null || ['string', 'number', 'boolean'].includes(typeof value))));
}

type Packet = { from: string; seq: number; sent: number; event: RunEvent | null };

function packets(secret: string) {
    // Redis Pub/Sub ignores the database index. Separate installations even
    // on the same host and authenticate the routing fields with the data.
    const channel = 'bf:runs:v1:' + createHmac('sha256', secret).update('run-channel-v1').digest('hex');
    const box = createSecretBox(secret, 'automation-run-notifications-v1');
    const from = randomUUID();
    const seen = new Map<string, number>();
    let seq = 0;
    function encode(event: RunEvent | null) {
        return box.encrypt({ from, seq: ++seq, sent: Date.now(), event: event && metadata(event) });
    }
    function decode(frame: string) {
        if (frame.length > MAX_FRAME || !/^[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]+$/.test(frame)) return;
        const packet = box.decrypt(frame) as Packet | null;
        if (!packet || packet.from === from || typeof packet.from !== 'string' ||
            !Number.isSafeInteger(packet.seq) || packet.seq < 1 ||
            !Number.isSafeInteger(packet.sent) || Math.abs(Date.now() - packet.sent) > MAX_AGE_MS) return;
        const previous = seen.get(packet.from);
        if (previous !== undefined && previous >= packet.seq) return;
        seen.delete(packet.from);
        if (seen.size >= MAX_SENDERS) seen.delete(seen.keys().next().value!);
        seen.set(packet.from, packet.seq);
        const gap = previous !== undefined && previous + 1 < packet.seq;
        return { event: packet.event, gap };
    }
    return { channel, encode, decode };
}

function publisher(redis: Redis, wire: ReturnType<typeof packets>) {
    let pending = 0, closed = false, missed = false;
    let retry: NodeJS.Timeout | undefined;

    // Redis can fail on just the publishing replica. Coalesce failures into
    // one request to refresh, including after the last step of a run.
    function lost() {
        if (closed) return;
        recordRunRelay('dropped');
        missed = true;
        if (!retry) retry = setTimeout(flush, 2000).unref();
    }
    function publish(event: RunEvent | null) {
        if (closed) return;
        if (redis.status !== 'ready' || pending >= MAX_PENDING) return lost();
        try {
            const frame = wire.encode(event);
            if (frame.length > MAX_FRAME) return lost();
            const sent = redis.publish(wire.channel, frame);
            pending++;
            sent.then(() => recordRunRelay('published'), lost).finally(() => { pending--; });
        } catch { lost(); }
    }
    function flush() {
        clearTimeout(retry);
        retry = undefined;
        if (!closed && missed && redis.status === 'ready') {
            missed = false;
            publish(null);
        }
    }
    function disconnected() {
        // An unacknowledged publish may be retried by the shared client.
        // Reconcile even if that retry later succeeds after the frame expires.
        if (pending) missed = true;
    }
    redis.on('close', disconnected);
    redis.on('ready', flush);
    return {
        publish,
        close() {
            closed = true;
            clearTimeout(retry);
            redis.off('close', disconnected);
            redis.off('ready', flush);
        },
    };
}

export function startRunRelay(
    redis: Redis, secret: string, receive: (event: RunEvent) => void, sync: (live: boolean) => void,
) {
    // Use the shared connection for PUBLISH. A subscriber needs a connection
    // of its own. Re-subscribe explicitly so only a subscription ACK, never
    // just a connected socket, lets the UI stop checking stored history.
    const sub = redis.duplicate({
        lazyConnect: true, autoResubscribe: false, enableOfflineQueue: false,
        autoResendUnfulfilledCommands: false, maxRetriesPerRequest: 0, commandTimeout: 3000,
    });
    const wire = packets(secret);
    const sender = publisher(redis, wire);
    let closed = false, subscribed = false, live = false, generation = 0;
    let retry: NodeJS.Timeout | undefined;

    function health() {
        const next = subscribed && redis.status === 'ready';
        if (closed || next === live) return;
        live = next;
        sync(live);
    }
    function onMessage(topic: string, frame: string) {
        if (closed || topic !== wire.channel) return;
        const message = wire.decode(frame);
        if (!message) return;
        recordRunRelay('received');
        if (message.event === null || message.gap) sync(live);
        if (message.event?.runId && message.event.userId) receive(message.event);
    }
    async function subscribe() {
        clearTimeout(retry);
        const current = ++generation;
        try {
            await sub.subscribe(wire.channel);
            if (closed || current !== generation) return;
            subscribed = true;
            health();
        } catch {
            if (closed || current !== generation) return;
            log.warn('[RunFeed] Redis subscription failed, retrying');
            retry = setTimeout(subscribe, 10_000).unref();
        }
    }
    function offline() {
        generation++;
        clearTimeout(retry);
        subscribed = false;
        health();
    }
    sub.on('error', () => log.debug('[RunFeed] Redis subscriber unavailable'));
    sub.on('message', onMessage);
    sub.on('close', offline);
    sub.on('ready', subscribe);
    redis.on('close', health);
    redis.on('ready', health);
    sub.connect().catch(offline);

    return {
        publish: sender.publish,
        close() {
            if (closed) return;
            closed = true;
            clearTimeout(retry);
            sender.close();
            redis.off('close', health);
            redis.off('ready', health);
            sub.off('ready', subscribe);
            sub.off('message', onMessage);
            sub.off('close', offline);
            sub.disconnect();
        },
    };
}
