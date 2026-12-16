/** The process holding the stream also owns its pending decisions. Only an
 * opaque frame digest and a random, expiring owner ID go into Redis. Page
 * snapshots and proposals only ever travel in authenticated Pub/Sub messages.
 * Never forward cookies, requests or session objects and never retry a write. */
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Redis } from 'ioredis';

const nodeRequire = createRequire(import.meta.url);
const prefix = 'bf:onespace:v1:';
const timeout = 5000;
const random = () => randomBytes(16).toString('hex');
const valid = (value: string) => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
interface Frame { orgId: string; ncUid: string; userId: string; oneSpaceSessionId: string }
function key({ orgId, ncUid, userId, oneSpaceSessionId }: Frame) {
    return prefix + 'frame:' + createHash('sha256').update(JSON.stringify([orgId, ncUid, userId, oneSpaceSessionId])).digest('hex');
}

interface Packet {
    from: string;
    to: string;
    id: string;
    expires: number;
    reply: boolean;
    value: unknown;
}
interface Waiter { peer: string; finish: (value: unknown) => void }
type Lost = (address: string) => void;
type Handle = (message: unknown) => Promise<unknown>;
type Box = { encrypt: (value: unknown) => string; decrypt: (value: string) => unknown };

/** One random address and one subscriber per process. A restarted process
 * cannot inherit a predecessor's grants, even if it runs on the same host. */
export class ReceiptRelay {
    private readonly address = random();
    private readonly waiters = new Map<string, Waiter>();
    private readonly handle: Handle;
    private readonly redis: Redis;
    private readonly box: Box;
    private readonly subscriber: Redis;
    private readonly listening: Promise<void>;

    private readonly lost: Lost;
    private ended = false;

    constructor(redis: Redis, secret: string, handle: Handle, lost: Lost) {
        this.lost = lost;
        this.handle = handle;
        const { createSecretBox } = nodeRequire('../../../utils/secretBox.js') as typeof import('../../../utils/secretBox.js');
        this.box = createSecretBox(secret, 'onespace-receipts-v1');
        // Reconnecting or replaying a pending SET or PUBLISH could replace
        // a newer stream. Give each new pair its own address instead.
        const options = {
            lazyConnect: true, maxRetriesPerRequest: 0, autoResendUnfulfilledCommands: false,
            enableOfflineQueue: false, commandTimeout: 2600, connectTimeout: 2100, retryStrategy: () => null,
        };
        this.redis = redis.duplicate(options);
        const sub = this.subscriber = redis.duplicate(options);
        for (const connection of [this.redis, sub]) {
            connection.on('error', () => this.close());
            connection.on('close', () => this.close());
        }
        sub.on('message', (channel: string, data: string) => {
            if (channel === prefix + this.address) void this.receive(data).catch(() => undefined);
        });
        this.listening = Promise.all([this.redis.connect(), sub.connect()])
            .then(async () => { await sub.subscribe(prefix + this.address); });
    }

    close() {
        if (this.ended) return;
        this.ended = true;
        if (active === this) active = undefined;
        for (const waiter of this.waiters.values()) waiter.finish(null);
        this.lost(this.address);
        this.redis.disconnect();
        this.subscriber.disconnect();
    }

    async ready() {
        await this.listening;
        if (this.ended || this.subscriber.status !== 'ready' || this.redis.status !== 'ready') throw new Error('Receipt relay offline');
    }

    private async publish(packet: Packet) {
        return await this.redis.publish(prefix + packet.to, this.box.encrypt(packet)) > 0;
    }

    private async receive(data: string) {
        if (this.ended || data.length > 512 * 1024 || !/^[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]+$/.test(data)) return;
        const packet = this.box.decrypt(data) as Packet | null;
        if (!packet || packet.to !== this.address || !valid(packet.from) || !valid(packet.id)
            || !Number.isSafeInteger(packet.expires) || packet.expires < Date.now()) return;
        if (packet.reply) {
            const waiter = this.waiters.get(packet.id);
            if (waiter?.peer === packet.from) waiter.finish(packet.value);
            return;
        }
        const value = await this.handle(packet.value);
        if (Date.now() < packet.expires) await this.publish({ ...packet, from: this.address, to: packet.from, reply: true, value });
    }

    async request(lease: string, value: unknown): Promise<unknown> {
        await this.ready();
        const peer = lease.slice(0, 32);
        if (!valid(peer) || !valid(lease.slice(32))) return null;
        if (peer === this.address) return this.handle(value);
        if (this.waiters.size >= 256) return null;
        const id = random();
        return new Promise(resolve => {
            const finish = (answer: unknown) => {
                if (!this.waiters.delete(id)) return;
                clearTimeout(timer);
                resolve(answer);
            };
            const timer = setTimeout(() => finish(null), timeout);
            timer.unref();
            this.waiters.set(id, { peer, finish });
            const request = { id, from: this.address, to: peer, reply: false, value, expires: Date.now() + timeout };
            this.publish(request).then(sent => { if (!sent) finish(null); }, () => finish(null));
        });
    }

    async claim(frame: Frame): Promise<string> {
        await this.ready();
        const lease = this.address + random();
        // Atomic rotation fences the previous stream before notification.
        // Lost notifications can delay cleanup but cannot authorise an action.
        const old = await this.redis.set(key(frame), lease, 'EX', 1800, 'GET');
        if (old) void this.request(old, { type: 'replace', lease: old }).catch(() => undefined);
        return lease;
    }

    async owns(frame: Frame, lease: string) {
        return lease.startsWith(this.address) && await this.owner(frame) === lease && !this.ended;
    }

    async owner(frame: Frame): Promise<string | null> {
        await this.ready();
        return this.redis.get(key(frame));
    }
}

let active: ReceiptRelay | undefined;
export async function relay(handle: Handle, lost: Lost) {
    if (!active) {
        const { getRedis } = nodeRequire('../../../db.js') as typeof import('../../../db.js');
        const client = getRedis();
        if (client?.status !== 'ready' || !process.env.SESSION_SECRET) throw new Error('Receipt relay unavailable');
        active = new ReceiptRelay(client, process.env.SESSION_SECRET, handle, lost);
    }
    const current = active;
    try {
        await current.ready();
        return current;
    } catch (error) {
        current.close();
        throw error;
    }
}
