/**
 * A PostgreSQL NUMERIC arrives as text. Also accept the decimal spelling of
 * SQLite and JS numbers. Add coefficients at a common scale, so 0.1 + 0.2
 * does not spuriously exceed 0.3. Never treat a missing value as zero.
 */
export type Amount = { units: bigint; scale: number };

export function amount(input: unknown): Amount | null {
    if (typeof input !== 'number' && typeof input !== 'string') return null;
    const value = String(input);
    if (!value || value.length > 512) return null;
    const parts = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]{1,3}))?$/.exec(value);
    if (!parts) return null;
    const frac = parts[3] || '';
    return { units: BigInt(parts[1] + parts[2] + frac), scale: frac.length - Number(parts[4] || 0) };
}

function rescale(n: Amount, scale: number): bigint {
    return n.scale === scale ? n.units : n.units * 10n ** BigInt(scale - n.scale);
}

export function add(a: Amount, b: Amount): Amount {
    const scale = Math.max(a.scale, b.scale);
    return { units: rescale(a, scale) + rescale(b, scale), scale };
}

export function compareAmounts(a: Amount, b: Amount): bigint {
    const scale = Math.max(a.scale, b.scale);
    return rescale(a, scale) - rescale(b, scale);
}
