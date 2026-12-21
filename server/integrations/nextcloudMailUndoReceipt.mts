import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export type Change = { id: number, flags: Record<string, boolean> };
type Receipt = {
    scope: string, expires: number, changes: (string | Change)[],
    attempted?: string[], claimedUntil?: number,
};
const RECEIPT_MS = 900_000;
const CLAIM_MS = 120_000;
const local = new Map<string, string>();

// Redis makes short-lived receipts available to every worker. The bounded
// in-memory store serves installations running without Redis.
function backend() {
    const redis = (require('../db') as typeof import('../db.js')).getRedis();
    return {
        read: (key: string) => redis ? redis.get(key) : Promise.resolve(local.get(key) ?? null),
        async write(key: string, before: string | null, after: string | null, ttl: number) {
            if (redis) {
                return Number(await redis.eval(
                    `if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
                     if ARGV[2] == '' then redis.call('DEL', KEYS[1])
                     else redis.call('PSETEX', KEYS[1], ARGV[3], ARGV[2]) end
                     return 1`, 1, key, before ?? '', after ?? '', Math.max(1, ttl),
                )) === 1;
            }
            if ((local.get(key) ?? null) !== before) return false;
            if (after) local.set(key, after);
            else local.delete(key);
            return true;
        },
    };
}

const keyOf = (token: string) => `nextcloud:mail:undo:${token}`;

export async function rememberUndo(scope: string, changes: Receipt['changes']) {
    if (!changes.length) return null;
    const token = randomUUID();
    const now = Date.now();
    for (const [key, value] of local) if (JSON.parse(value).expires <= now) local.delete(key);
    if (local.size >= 128) {
        const idle = [...local].find(([, value]) => !(JSON.parse(value).claimedUntil > now));
        if (!idle) return null;
        local.delete(idle[0]);
    }
    const saved = await backend().write(keyOf(token), null, JSON.stringify({
        scope, changes, expires: now + RECEIPT_MS,
    }), RECEIPT_MS);
    return saved ? token : null;
}

export async function claimUndo(token: string, scope: string) {
    if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token)) return null;
    const store = backend();
    const key = keyOf(token);
    let version = await store.read(key);
    if (!version) return null;
    const receipt = JSON.parse(version) as Receipt;
    const now = Date.now();
    if (receipt.scope !== scope || receipt.expires <= now) return null;
    if ((receipt.claimedUntil ?? 0) > now) return { busy: true } as const;

    async function update(value: Receipt | null) {
        const next = value ? JSON.stringify(value) : null;
        const saved = await store.write(key, version, next, receipt.expires - Date.now());
        if (saved) version = next;
        return saved;
    }
    if (!await update({ ...receipt, claimedUntil: now + CLAIM_MS })) return { busy: true } as const;
    return {
        receipt,
        async prepare(attempted: string[]) {
            if (receipt.expires <= Date.now()) return false;
            const saved = await update({ ...receipt, attempted, claimedUntil: Date.now() + CLAIM_MS });
            if (saved) receipt.attempted = attempted;
            return saved;
        },
        async finish() {
            return update(receipt.changes.length ? receipt : null);
        },
    };
}
