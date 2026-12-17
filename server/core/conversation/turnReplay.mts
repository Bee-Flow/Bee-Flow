/** A short-lived delivery buffer, independent of chat history. Only the
 * original handler owns generation. Readers can observe it or request stop. */
import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import type { Redis } from 'ioredis';

type Owner = { id: string; organizationId?: string; orgId?: string };
type Frame = { seq: number; event: string; data: unknown };
type Batch = { last: number; bytes: number; blob: string };
const TTL = 60;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_BATCHES = 256;

// The random capability is sent only in the authenticated stream and POST
// body. Redis knows neither the capability nor the key to read the frames.
function codec(owner: Owner, token: string) {
    const scope = JSON.stringify([owner.id, owner.organizationId ?? owner.orgId, token]);
    const key = createHash('sha256').update('turn-key:' + scope).digest();
    const name = 'bf:turn:' + createHash('sha256').update('turn-id:' + scope).digest('hex');
    function seal(frames: string) {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        const body = Buffer.concat([cipher.update(frames), cipher.final()]);
        return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
    }
    function open(blob: string): Frame[] {
        const bytes = Buffer.from(blob, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        decipher.setAuthTag(bytes.subarray(12, 28));
        return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
    }
    return { name, seal, open };
}

type Local = { batches: Batch[]; until: number; stop: boolean; attached: number };
const local = new Map<string, Local>();

function memory(name: string) {
    const state = local.get(name);
    if (state && state.until > Date.now()) return state;
    return undefined;
}

function shared(redis: Redis, name: string) {
    return {
        async refresh() { return !!await redis.expire(name, TTL); },
        async write(batch: Batch, first: number) {
            const result = await redis.multi().zadd(name, batch.last, batch.blob)
                .zremrangebyscore(name, '-inf', first - 1).expire(name, TTL).exec();
            if (!result || result.some(([error]) => error)) throw new Error('Replay buffer unavailable');
        },
        read: (after: number) => redis.zrangebyscore(name, after + 1, '+inf', 'LIMIT', 0, 8),
        exists: async () => !!await redis.exists(name),
        stop: async () => { await redis.set(name + ':stop', '1', 'EX', TTL); },
        attach: async () => { await redis.set(name + ':live', '1', 'EX', 6); },
        async status() {
            const [stop, live] = await redis.mget(name + ':stop', name + ':live');
            return { stop: !!stop, live: !!live };
        },
    };
}

function standalone(name: string) {
    return {
        async refresh() {
            const state = memory(name);
            if (state) state.until = Date.now() + TTL * 1000;
            return !!state;
        },
        async write(batch: Batch, first: number) {
            let state = memory(name);
            if (!state) {
                if (local.size >= 128) throw new Error('Replay buffer full');
                state = { batches: [], until: 0, stop: false, attached: 0 };
                local.set(name, state);
            }
            state.until = Date.now() + TTL * 1000;
            state.batches = state.batches.filter(b => b.last >= first);
            state.batches.push(batch);
        },
        async read(after: number) {
            return memory(name)?.batches.filter(b => b.last > after).slice(0, 8).map(b => b.blob) ?? [];
        },
        async exists() { return !!memory(name); },
        async stop() { const state = memory(name); if (state) state.stop = true; },
        async attach() { const state = memory(name); if (state) state.attached = Date.now() + 6000; },
        async status() {
            const state = memory(name);
            return { stop: !!state?.stop, live: (state?.attached ?? 0) > Date.now() };
        },
    };
}

export function reader(owner: Owner, token: string, redis: Redis | null) {
    const { name, open } = codec(owner, token);
    const store = redis ? shared(redis, name) : standalone(name);
    return {
        exists: store.exists, stop: store.stop, attach: store.attach,
        async read(after: number) {
            return (await store.read(after)).flatMap(open).filter(frame => frame.seq > after);
        },
    };
}

export async function publisher(owner: Owner, redis: Redis | null) {
    const token = randomBytes(32).toString('hex');
    const { name, seal } = codec(owner, token);
    const store = redis ? shared(redis, name) : standalone(name);
    const sizes: Pick<Batch, 'bytes' | 'last'>[] = [];
    let bytes = 0;
    let pending: string[] = [];
    let pendingBytes = 0;
    let seq = 0;
    let lastFlush = -Infinity;
    let writing = Promise.resolve();
    let failed = false;

    function flush() {
        if (failed || (!pending.length && Date.now() - lastFlush < 15000)) return writing;
        lastFlush = Date.now();
        if (!pending.length && sizes.length) {
            writing = writing.then(async () => { failed = !await store.refresh(); }).catch(() => { failed = true; });
            return writing;
        }
        const blob = seal('[' + pending.join(',') + ']');
        pending = [];
        pendingBytes = 0;
        bytes += blob.length;
        sizes.push({ last: seq, bytes: blob.length });
        while (sizes.length > 1 && (sizes.length > MAX_BATCHES || bytes > MAX_BYTES)) bytes -= sizes.shift()!.bytes;
        const first = sizes[0].last;
        const batch = { last: seq, bytes: blob.length, blob };
        writing = writing.then(() => store.write(batch, first)).catch(() => { failed = true; });
        return writing;
    }

    function record(event: string, data: unknown) {
        const frame = { seq: ++seq, event, data: data ?? {} };
        if (failed) return frame;
        const line = JSON.stringify(frame);
        const length = Buffer.byteLength(line);
        // Keep oversized attachments on the original connection only.
        // A replay crossing the omitted sequence must report a gap.
        if (length > MAX_BYTES / 2) {
            pending = [];
            pendingBytes = 0;
            return frame;
        }
        pendingBytes += length;
        pending.push(line);
        if (pendingBytes >= 65536) void flush();
        return frame;
    }

    await flush();
    if (failed) return null;
    return {
        token, record, flush, status: store.status, failed: () => failed,
        finish() {
            record('turn_end', null);
            if (!redis) setTimeout(() => local.delete(name), TTL * 1000).unref();
            return flush();
        },
    };
}
