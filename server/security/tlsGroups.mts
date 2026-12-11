/**
 * The key exchange groups this server offers when it opens a TLS connection (outbound: model
 * providers, Nextcloud, webhooks, the database and Redis when they speak TLS).
 *
 *   applyTlsGroups()   boot calls it once, at the top of index.js (before db.js, whose Redis
 *                      client connects when it is loaded): it reads
 *                      TLS_GROUPS, keeps the groups the running OpenSSL knows, sets them as
 *                      tls.DEFAULT_ECDH_CURVE and logs the OpenSSL version and the groups once
 *   outboundGroups()   the groups in force (what applyTlsGroups set, or the default list)
 *   isHybridGroup(g)   a group that pairs a classical exchange with ML-KEM
 *
 * The default puts the hybrid post-quantum groups first (X25519MLKEM768, SecP384r1MLKEM1024),
 * then the classical ones, so a peer that does not know the hybrids still connects. A group the
 * OpenSSL in this process does not know would make every TLS connection fail, so each group is
 * tried on its own first and an unknown one is left out with one warning.
 *
 * Requiring this module changes nothing: the default curve is set by applyTlsGroups only.
 */

import { createRequire } from 'node:module';
import nodeTls from 'node:tls';

const nodeRequire = createRequire(import.meta.url);

export const DEFAULT_TLS_GROUPS = 'X25519MLKEM768:SecP384r1MLKEM1024:P-384:X25519:P-256';

/** The names OpenSSL gives the hybrid groups (and the draft Kyber group before them). */
const HYBRID_MARKERS = ['mlkem', 'kyber'];

export function isHybridGroup(name: unknown): boolean {
    if (typeof name !== 'string' || !name) return false;
    const lower = name.toLowerCase();
    return HYBRID_MARKERS.some((marker) => lower.includes(marker));
}

/** The groups of a colon (or comma) separated list, in order, without blanks or repeats. */
export function parseGroups(raw: string | null | undefined): string[] {
    const seen = new Set<string>();
    for (const part of String(raw ?? '').split(/[:,]/)) {
        const name = part.trim();
        if (name && !seen.has(name)) seen.add(name);
    }
    return [...seen];
}

type GroupProbe = (group: string) => boolean;

/** Does the running OpenSSL know this group? A secure context with only that group says so. */
function opensslKnows(tls: Pick<typeof nodeTls, 'createSecureContext'>): GroupProbe {
    return (group) => {
        try {
            tls.createSecureContext({ ecdhCurve: group });
            return true;
        } catch {
            return false;
        }
    };
}

interface TlsPort {
    createSecureContext: typeof nodeTls.createSecureContext;
    DEFAULT_ECDH_CURVE: string;
}
interface LogPort { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }

export interface TlsGroupsResult {
    /** The groups set as the default, in order; empty when none was usable and OpenSSL's own default stays. */
    groups: string[];
    /** Groups asked for that this OpenSSL does not know. */
    unsupported: string[];
    openssl: string;
}

let applied: string[] | null = null;

/**
 * Set tls.DEFAULT_ECDH_CURVE from TLS_GROUPS (default DEFAULT_TLS_GROUPS). Idempotent: a second
 * call returns what the first set and logs nothing.
 */
export function applyTlsGroups(deps: {
    env?: Record<string, string | undefined>;
    tls?: TlsPort;
    log?: LogPort;
    opensslVersion?: string;
} = {}): TlsGroupsResult {
    const tls = deps.tls ?? (nodeTls as unknown as TlsPort);
    const openssl = deps.opensslVersion ?? process.versions.openssl ?? 'unknown';
    if (applied !== null) return { groups: [...applied], unsupported: [], openssl };
    const env = deps.env ?? process.env;
    const log = deps.log ?? (nodeRequire('../telemetry/log.js') as LogPort);
    const asked = parseGroups(env.TLS_GROUPS?.trim() ? env.TLS_GROUPS : DEFAULT_TLS_GROUPS);
    const knows = opensslKnows(tls);
    const groups = asked.filter(knows);
    const unsupported = asked.filter((g) => !groups.includes(g));
    if (unsupported.length > 0) {
        log.warn(`[TLS] OpenSSL ${openssl} does not know the key exchange group(s) ${unsupported.join(', ')} from TLS_GROUPS; ${groups.length > 0 ? 'using the others' : "keeping OpenSSL's default"}.`);
    }
    if (groups.length > 0) tls.DEFAULT_ECDH_CURVE = groups.join(':');
    applied = groups;
    log.info(`[TLS] OpenSSL ${openssl}; outbound key exchange groups: ${groups.length > 0 ? groups.join(':') : `OpenSSL default (${tls.DEFAULT_ECDH_CURVE})`}${groups.some(isHybridGroup) ? '' : ' (no hybrid post-quantum group)'}.`);
    return { groups: [...groups], unsupported, openssl };
}

/**
 * The groups outbound connections offer: what applyTlsGroups set, or else the default list as far
 * as this OpenSSL knows it (a script or a test that never booted).
 */
export function outboundGroups(tls: Pick<typeof nodeTls, 'createSecureContext'> = nodeTls): string[] {
    if (applied !== null && applied.length > 0) return [...applied];
    return parseGroups(DEFAULT_TLS_GROUPS).filter(opensslKnows(tls));
}

/** Tests: forget what applyTlsGroups set (the caller restores tls.DEFAULT_ECDH_CURVE itself). */
export function __resetForTests(): void {
    applied = null;
}
