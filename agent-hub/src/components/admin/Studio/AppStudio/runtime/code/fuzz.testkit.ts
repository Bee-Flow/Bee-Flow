/**
 * Hostile messages for the fuzz tests of the code component's way out (the relay and the
 * broker): a seeded generator, so a failing case can be run again by its seed.
 *
 *   const rnd = seeded(42);
 *   const value = hostileValue(rnd);      any JSON-ish value, prototype keys and huge strings included
 *   const msg = hostileMessage(rnd, base) a message near `base` with fields swapped, dropped or poisoned
 */

export type Rnd = () => number;

/** A small deterministic generator (mulberry32). */
export function seeded(seed: number): Rnd {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const pick = <T,>(rnd: Rnd, list: readonly T[]): T => list[Math.floor(rnd() * list.length)];

const KEYS = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', 'id', 'type', 'op', 'name', 'args', 'value', 'ok', 'error', 'code', 'x', ''];
const STRINGS = ['', 'x', 'approve', 'search', '__proto__', 'constructor', 'javascript:alert(1)', 'https://example.test/?q=', '../../etc', '\u0000', 'ä'.repeat(3)];

/** Any value a hostile frame could post, nested a little. */
export function hostileValue(rnd: Rnd, depth = 0): unknown {
    const r = rnd();
    if (depth > 3 || r < 0.15) return pick(rnd, [null, undefined, true, false, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2, -0]);
    if (r < 0.35) return pick(rnd, STRINGS);
    if (r < 0.4) return 'y'.repeat(Math.floor(rnd() * 400_000));
    if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 5) }, () => hostileValue(rnd, depth + 1));
    const out: Record<string, unknown> = {};
    for (let i = Math.floor(rnd() * 5); i > 0; i -= 1) {
        Object.defineProperty(out, pick(rnd, KEYS), { value: hostileValue(rnd, depth + 1), enumerable: true, configurable: true, writable: true });
    }
    return out;
}

/** A message near `base`: each field kept, dropped, or replaced by a hostile value; sometimes an extra field. */
export function hostileMessage(rnd: Rnd, base: Record<string, unknown>): unknown {
    if (rnd() < 0.05) return hostileValue(rnd);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(base)) {
        const r = rnd();
        if (r < 0.6) out[k] = v;
        else if (r < 0.75) continue;
        else out[k] = hostileValue(rnd);
    }
    if (rnd() < 0.3) Object.defineProperty(out, pick(rnd, KEYS), { value: hostileValue(rnd), enumerable: true, configurable: true, writable: true });
    return out;
}
