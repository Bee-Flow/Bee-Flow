/**
 * The counters of the crypto transition window (cryptoTransition.mts): what is counted, how a
 * detail is written, and the arithmetic on a snapshot. No state and no store in here.
 */

export const LEGACY_KINDS = [
    'unsealed_request',
    'legacy_password_login',
    'missing_pqs',
    'legacy_envelope_read',
    'fallback_key_read',
    'legacy_search_key',
    'redis_tls_unverified',
    'services_key_on_search',
] as const;
export type LegacyKind = typeof LEGACY_KINDS[number];

/** What one kind counted: its total, and the same total split by detail. */
export interface KindCounter { total: number; byDetail: Record<string, number> }
export type CounterSnapshot = Record<LegacyKind, KindCounter>;

/** A detail is a short label: a route id, a purpose, a client and its version. */
export type LegacyDetail = string | Record<string, string | number | null | undefined>;

/** Counted in memory since the last flush: kind -> detail -> n. */
export type PendingCounts = Map<LegacyKind, Map<string, number>>;

/** The most details kept per kind; what comes after is counted under OTHER_DETAIL. */
const MAX_DETAILS_PER_KIND = 200;
const MAX_DETAIL_LENGTH = 120;
const OTHER_DETAIL = '(other)';
const NO_DETAIL = '(none)';

const KIND_SET: ReadonlySet<string> = new Set(LEGACY_KINDS);

export const isLegacyKind = (kind: unknown): kind is LegacyKind => typeof kind === 'string' && KIND_SET.has(kind);

/** A detail as the one line it is stored under: printable, at most 120 characters. */
export function detailText(detail: LegacyDetail | undefined): string {
    const raw = detail && typeof detail === 'object'
        ? Object.values(detail).map((v) => (v === null || v === undefined || v === '' ? '-' : String(v))).join('|')
        : String(detail ?? '');
    let out = '';
    for (const ch of raw) {
        const code = ch.codePointAt(0) ?? 0;
        if (code >= 0x20 && code !== 0x7f) out += ch;
        if (out.length >= MAX_DETAIL_LENGTH) break;
    }
    return out.trim() || NO_DETAIL;
}

export function addPending(pending: PendingCounts, kind: LegacyKind, detail: string, n: number): void {
    let byDetail = pending.get(kind);
    if (!byDetail) pending.set(kind, byDetail = new Map());
    const key = byDetail.has(detail) || byDetail.size < MAX_DETAILS_PER_KIND ? detail : OTHER_DETAIL;
    byDetail.set(key, (byDetail.get(key) ?? 0) + n);
}

function emptySnapshot(): CounterSnapshot {
    const out = {} as CounterSnapshot;
    // No prototype: a detail is free text, and no text may land on an inherited name.
    for (const kind of LEGACY_KINDS) out[kind] = { total: 0, byDetail: Object.create(null) as Record<string, number> };
    return out;
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** A stored value read back as a snapshot: unknown kinds and anything that is not a count are dropped. */
export function readSnapshot(stored: unknown): CounterSnapshot {
    const out = emptySnapshot();
    if (!stored || typeof stored !== 'object') return out;
    for (const kind of LEGACY_KINDS) {
        const entry = (stored as Record<string, unknown>)[kind];
        if (!entry || typeof entry !== 'object') continue;
        const { total, byDetail } = entry as { total?: unknown; byDetail?: unknown };
        out[kind].total = count(total);
        if (byDetail && typeof byDetail === 'object') {
            for (const [detail, n] of Object.entries(byDetail as Record<string, unknown>)) {
                if (count(n) > 0) out[kind].byDetail[detail] = count(n);
            }
        }
    }
    return out;
}

/** `target` with `delta` added; `delta` is read, never changed. */
export function addInto(target: CounterSnapshot, delta: PendingCounts): CounterSnapshot {
    for (const [kind, byDetail] of delta) {
        const entry = target[kind];
        for (const [detail, n] of byDetail) {
            const known = Object.hasOwn(entry.byDetail, detail);
            const key = known || Object.keys(entry.byDetail).length < MAX_DETAILS_PER_KIND ? detail : OTHER_DETAIL;
            entry.byDetail[key] = (entry.byDetail[key] ?? 0) + n;
            entry.total += n;
        }
    }
    return target;
}
