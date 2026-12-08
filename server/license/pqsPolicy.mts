/**
 * What the second signature (pqs.mts) means for a licence, a module grant and a module package.
 *
 *   - a `pqs` claim that is there and wrong is refused, always;
 *   - a `pqs` claim that verifies is accepted;
 *   - no claim, or a claim under a kid nobody holds a key for:
 *       - something NEW (an activation, an install, a grant that just arrived) is accepted while
 *         the crypto transition window is open, counted as `missing_pqs`, and refused with
 *         `pqs_required` once the window has closed;
 *       - something this installation ALREADY accepted (a module whose package is pinned by its
 *         sha256, a grant kept from an earlier install) stays accepted and is counted.
 *
 * Stored licences are not looked at again: a licence is verified when it is activated and when
 * the licence server hands out a renewed one, and both of those are "new".
 */

import { createRequire } from 'node:module';
import { checkPqs } from './pqs.mts';
import type { PqKeyResolver } from './pqs.mts';

const nodeRequire = createRequire(import.meta.url);

export type PqsMode = 'new' | 'stored';
export type PqsStatus = 'valid' | 'missing' | 'unknown_kid' | 'invalid';
export interface PqsVerdict {
    ok: boolean;
    status: PqsStatus;
    /** Set when `ok` is false: `pqs_required` or one of the `pqs_*` reasons of a wrong claim. */
    error?: string;
    kid?: string;
}

interface TransitionPort {
    isFallbackOpen: (now?: number) => boolean;
    noteLegacyUse: (kind: 'missing_pqs', detail?: string) => void;
}
interface LogPort { warn: (...args: unknown[]) => void }

let transitionOverride: TransitionPort | null = null;
const transition = (): TransitionPort => transitionOverride ?? (nodeRequire('../security/cryptoTransition.mts') as TransitionPort);
const log = (): LogPort => nodeRequire('../telemetry/log.js') as LogPort;

export interface EnforcePqsInput {
    /** The token's own first segment, as it stands. */
    headerSegment: string;
    /** The parsed payload of a token whose RS256 signature verified. */
    payload: unknown;
    /** The ML-DSA-87 public key for a kid. */
    resolveKey: PqKeyResolver | null | undefined;
    /** What is being checked, for the counter and the log: `licence`, `grant:<module>`, `package:<module>@<version>`. */
    what: string;
    /** `new` unless this installation accepted the thing before. */
    mode?: PqsMode;
}

/** Apply the policy above to one token. Never throws. */
export async function enforcePqs({ headerSegment, payload, resolveKey, what, mode = 'new' }: EnforcePqsInput): Promise<PqsVerdict> {
    const check = await checkPqs(headerSegment, payload, resolveKey);
    if (check.status === 'valid') return { ok: true, status: 'valid', kid: check.kid };
    if (check.status === 'invalid') return { ok: false, status: 'invalid', error: check.error };

    if (check.status === 'unknown_kid') {
        log().warn(`[License Verify] ${what}: the post-quantum signature names key ${check.kid}, which this server does not hold; treated as absent`);
    }
    const kid = check.status === 'unknown_kid' ? { kid: check.kid } : {};
    if (mode === 'stored') {
        transition().noteLegacyUse('missing_pqs', `${what} (kept)`);
        return { ok: true, status: check.status, ...kid };
    }
    if (transition().isFallbackOpen()) {
        transition().noteLegacyUse('missing_pqs', what);
        return { ok: true, status: check.status, ...kid };
    }
    return { ok: false, status: check.status, error: 'pqs_required', ...kid };
}

/** Tests: a stand-in for the transition window (null: the real one again). */
export function __setTransitionForTests(port: TransitionPort | null): void {
    transitionOverride = port;
}
