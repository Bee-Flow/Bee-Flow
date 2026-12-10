/**
 * A key ring: the keys of every version of one scope that a caller can open, handed around as the ACTIVE key.
 *
 * A ring is a 32-byte Buffer holding the active version's key, so every helper that seals with "a key" keeps working
 * unchanged. Next to the bytes it carries (as a hidden property) the key id of the active version and the keys of the
 * older versions, so a reader picks the key a stored value names:
 *
 *   - a value written with a key id opens with exactly that version's key;
 *   - a value written before key ids existed (no id) is tried with the ring's legacy version first (a project's
 *     version 1, the key its content was sealed under before keys were stored), then with the others.
 *
 * Helpers that derive a per-item key (a conversation, a chat, a document) map the ring with `mapRing`, which derives
 * every version the same way. `Buffer.from(ring)` gives a plain copy of the active key: the ring is lost, which is
 * why helpers copy with `copyKey`.
 */

const RING = Symbol.for('beeflow.keyRing');

interface RingData {
    kid: string;
    keys: Map<string, Buffer>;
    /** Trial order for a value without a key id. */
    order: string[];
    /** Told the key id of a candidate other than the first that opened a value without a key id. */
    onLegacy?: ((kid: string) => void) | null;
}

export type KeyRing = Buffer & { [RING]: RingData };

function ringOf(value: unknown): RingData | null {
    return Buffer.isBuffer(value) ? ((value as Partial<KeyRing>)[RING] ?? null) : null;
}

function attach(bytes: Buffer, data: RingData): KeyRing {
    Object.defineProperty(bytes, RING, { value: data, enumerable: false });
    return bytes as KeyRing;
}

/**
 * A ring of `keys` (key id to key; each is copied) whose active version is `kid`. `legacyKid` is the version a value
 * without a key id was sealed under, tried first for such a value.
 */
export function makeKeyRing({ kid, keys, legacyKid = null, onLegacy = null }: { kid: string; keys: Map<string, Buffer>; legacyKid?: string | null; onLegacy?: ((kid: string) => void) | null }): KeyRing {
    const active = keys.get(kid);
    if (!Buffer.isBuffer(active) || active.length !== 32) throw new TypeError('key ring: the active key must be a 32-byte Buffer');
    const copies = new Map<string, Buffer>();
    for (const [k, v] of keys) copies.set(k, Buffer.from(v));
    const order = [...copies.keys()].sort((a, b) => (a === legacyKid ? -1 : b === legacyKid ? 1 : 0));
    return attach(Buffer.from(active), { kid, keys: copies, order, onLegacy });
}

export function isKeyRing(value: unknown): value is KeyRing {
    return ringOf(value) !== null;
}

/** The key id new values are sealed under, or null for a plain key. */
export function ringKid(value: unknown): string | null {
    return ringOf(value)?.kid ?? null;
}

/** The key of one version. A plain key answers itself (the caller has nothing else to offer). */
export function ringKeyFor(value: Buffer, kid: string): Buffer | null {
    const data = ringOf(value);
    if (!data) return value;
    return data.keys.get(kid) ?? null;
}

/** The keys to try, in order, for a value that names no key id. A plain key is its own only candidate. */
export function ringCandidates(value: Buffer): Buffer[] {
    const data = ringOf(value);
    if (!data) return [value];
    return data.order.map((kid) => data.keys.get(kid) as Buffer);
}

/** A value without a key id opened with candidate `index` of `ringCandidates`: a later one is a legacy key in use. */
export function noteCandidateUsed(value: Buffer, index: number): void {
    const data = ringOf(value);
    const kid = data?.order[index];
    if (index > 0 && kid !== undefined) data?.onLegacy?.(kid);
}

/** Derive every version with `fn` (a per-item key). A plain key gives `fn(key)`. */
export function mapRing(value: Buffer, fn: (key: Buffer) => Buffer): Buffer {
    const data = ringOf(value);
    if (!data) return fn(value);
    const keys = new Map<string, Buffer>();
    for (const [kid, key] of data.keys) keys.set(kid, fn(key));
    const active = keys.get(data.kid) as Buffer;
    return attach(Buffer.from(active), { kid: data.kid, keys, order: [...data.order], onLegacy: data.onLegacy ?? null });
}

/** A private copy that keeps the ring. */
export function copyKey(value: Buffer): Buffer {
    return mapRing(value, (key) => Buffer.from(key));
}

/** Zero every key the ring holds. */
export function clearKey(value: Buffer | null | undefined): void {
    if (!Buffer.isBuffer(value)) return;
    const data = ringOf(value);
    if (data) for (const key of data.keys.values()) key.fill(0);
    value.fill(0);
}
