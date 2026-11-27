/**
 * Text a member hands to their organisation's administrators (a problem report's description, the conversation they
 * chose to attach, a rating's comment), stored under the same encryption as the conversation itself.
 *
 * The key is the member's background key (stores/agent/messageCrypto.js resolveCrypto): the escrowed key the
 * organisation can reach without the member's session, so an administrator can read what the member chose to send.
 * Whether to encrypt follows the organisation's policy for message content. Where the policy asks for encryption and
 * no key can be produced, nothing is stored: the caller answers 503 and the member is told it was not sent.
 *
 * Reading follows the stored value, never the current policy (stores/lib/fieldEnvelope.js): an envelope is opened,
 * plain text passes through, and an envelope that cannot be opened reads as null (the row stays listed, its text
 * does not appear).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface SealOwner {
    userId: string | null;
    orgId: string | null;
}

interface CryptoContext {
    backgroundKey: Buffer | null;
    encryptMessages: boolean;
}

export interface SealDeps {
    resolveCrypto: (opts: { userId?: string | null; orgId?: string | null; purpose?: 'read' | 'write' }) => Promise<CryptoContext>;
}

type Envelope = typeof import('../../stores/lib/fieldEnvelope.js');
const envelope = (): Envelope => nodeRequire('../../stores/lib/fieldEnvelope.js') as Envelope;

const defaultDeps = (): SealDeps => ({
    resolveCrypto: (nodeRequire('../../stores/agent/messageCrypto.js') as SealDeps).resolveCrypto,
});

/**
 * The server's dependencies with the key lookup remembered per person, for one request that opens many rows (a list
 * of reports or ratings): each member's key is resolved once, not once per row.
 */
export function requestSealDeps(): SealDeps {
    const base = defaultDeps();
    const memo = new Map<string, Promise<CryptoContext>>();
    return {
        resolveCrypto: (opts) => {
            const key = `${opts.userId ?? ''}|${opts.orgId ?? ''}|${opts.purpose ?? 'read'}`;
            let hit = memo.get(key);
            if (!hit) { hit = base.resolveCrypto(opts); memo.set(key, hit); }
            return hit;
        },
    };
}

/** The error a caller turns into "not sent, try again". */
export class SealUnavailableError extends Error {
    readonly code = 'REPORT_KEY_UNAVAILABLE';
}

/**
 * The value to store for `text`: an envelope (JSON text) when the organisation encrypts message content, the text
 * itself otherwise, null for no text.
 */
export async function sealText(text: string | null | undefined, owner: SealOwner, aad: string, deps: SealDeps = defaultDeps()): Promise<string | null> {
    if (typeof text !== 'string' || text.length === 0) return null;
    let ctx: CryptoContext;
    try {
        ctx = await deps.resolveCrypto({ userId: owner.userId, orgId: owner.orgId, purpose: 'write' });
    } catch (err) {
        throw new SealUnavailableError((err as Error).message);
    }
    if (!ctx.encryptMessages) return text;
    if (!ctx.backgroundKey) throw new SealUnavailableError('no key for an encrypted report');
    return JSON.stringify(envelope().buildEnvelope(text, ctx.backgroundKey, aad));
}

/** The text of a stored value, or null when there is none or it cannot be opened. */
export async function openText(stored: unknown, owner: SealOwner, aad: string, deps: SealDeps = defaultDeps()): Promise<string | null> {
    if (stored === null || stored === undefined || stored === '') return null;
    const { isEnvelope, decryptField } = envelope();
    if (!isEnvelope(stored)) return typeof stored === 'string' ? stored : JSON.stringify(stored);
    try {
        const ctx = await deps.resolveCrypto({ userId: owner.userId, orgId: owner.orgId, purpose: 'read' });
        const plain = decryptField(stored as string, { key: ctx.backgroundKey, aad });
        return typeof plain === 'string' ? plain : null;
    } catch {
        return null;
    }
}
