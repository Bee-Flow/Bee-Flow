import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { publisher, reader } from '../../../core/conversation/turnReplay.mts';
import type { Response } from 'express';

const nodeRequire = createRequire(import.meta.url);
const { openSse } = nodeRequire('../../../core/http/sseHelpers.js') as typeof import('../../../core/http/sseHelpers.js');
const log = nodeRequire('../../../telemetry/log.js') as typeof import('../../../telemetry/log.js');
type Owner = Parameters<typeof publisher>[0];
type Send = ReturnType<typeof openSse>['send'];
type Control = { token: string; action: 'stop' | 'resume'; after: number };
type Writer = NonNullable<Awaited<ReturnType<typeof publisher>>>;
const GRACE = 30000;

function backend() {
    const { getRedis } = nodeRequire('../../../db.js') as typeof import('../../../db.js');
    const redis = getRedis();
    if (redis?.status === 'ready') return redis;
    return process.env.REDIS_URL || process.env.KUBERNETES_SERVICE_HOST ? undefined : null;
}

// A resume is a read of an existing capability, never a new model request.
// A live reader renews its lease even during a long, silent tool call.
export async function controlTurn(owner: Owner, control: Control, res: Response) {
    const redis = backend();
    if (redis === undefined) return res.sendStatus(503);
    const replay = reader(owner, control.token, redis);
    if (!await replay.exists()) return res.sendStatus(410);
    if (control.action === 'stop') {
        await replay.stop();
        return res.sendStatus(204);
    }
    const sse = openSse(res, { heartbeat: true, flush: true });
    let cursor = control.after;
    let renewed = 0;
    try {
        while (!sse.isGone() && !res.writableEnded) {
            if (Date.now() - renewed >= 2000) {
                if (!await replay.exists()) return;
                await replay.attach();
                renewed = Date.now();
            }
            const frames = await replay.read(cursor);
            for (const frame of frames) {
                if (frame.seq !== cursor + 1 || frame.event === 'turn_end') {
                    sse.send('turn_end', { gap: frame.seq !== cursor + 1 });
                    return;
                }
                sse.send('turn_frame', frame);
                cursor = frame.seq;
            }
            if (!frames.length) await sleep(350);
        }
    } catch {
        log.warn('[DirectChat] replay reader unavailable');
    } finally {
        sse.end();
    }
}

function monitor(writer: Writer, res: Response, cancel: () => void) {
    let disconnected = res.destroyed ? Date.now() : 0;
    let busy = false;
    let finished = false;
    function close() {
        if (res.writableEnded || finished) return;
        disconnected = Date.now();
        log.info('[DirectChat] waiting for stream reconnect');
    }
    res.on('close', close);
    const timer = setInterval(() => {
        if (disconnected && Date.now() - disconnected >= GRACE) {
            log.info('[DirectChat] reconnect window expired');
            return stop();
        }
        if (busy) return;
        busy = true;
        void check().finally(() => { busy = false; });
    }, 500);
    timer.unref();
    function stop() {
        if (finished) return;
        clearInterval(timer);
        cancel();
    }
    async function check() {
        try {
            await writer.flush();
            const status = await writer.status();
            if (status.stop) stop();
            if (status.live && !writer.failed()) disconnected = Date.now();
        } catch {
            // A Redis outage must not cancel a healthy original connection.
            if (disconnected) log.debug('[DirectChat] replay lease unavailable');
        }
    }
    return () => {
        finished = true;
        clearInterval(timer);
        res.off('close', close);
        void writer.finish();
    };
}

export async function delivery(owner: Owner, res: Response, send: Send, enabled: boolean, cancel: () => void) {
    const redis = enabled ? backend() : undefined;
    const writer = redis === undefined ? null : await publisher(owner, redis);
    if (!writer) {
        res.on('close', () => { if (!res.writableEnded) cancel(); });
        if (res.destroyed) cancel();
        return { send, finish() {} };
    }
    const finish = monitor(writer, res, cancel);
    send('turn_ready', { token: writer.token });
    const publish = (event: string, data: unknown) => {
        // These one-use browser capabilities must stay on the original connection.
        if (event === 'onespace_action' || event === 'onespace_confirm') return send(event, data);
        send('turn_frame', writer.record(event, data));
    };
    return { send: publish, finish };
}
