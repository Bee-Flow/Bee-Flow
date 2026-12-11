/**
 * A scope key wrapped under the organisation's root key (the `escrow_wrap` of stores/scopeKeyStore.mts): what lets
 * the server open a scope for background work, and for members whose own grant is not there yet.
 *
 * The wrap is an envelope (./envelope.mts) with purpose `scope.escrow`, bound to the organisation and to the scope
 * key's id: a wrap copied to another organisation or another key's row does not open. The envelope's own key id
 * names the wrapping key, `sys:ork:<organisation>`.
 *
 * This file knows the format only. It takes the root key as an argument and never fetches one, so auth/orgEscrow.js
 * can use it during a root key rotation without the two requiring each other.
 */

import { createHash } from 'node:crypto';
import { seal, openSync, isKid } from './envelope.mts';
import type { ScopeKeyOps } from '../stores/scopeKeyStore.mts';

export const ESCROW_PURPOSE = 'scope.escrow';

const PLAIN_ID = /^[A-Za-z0-9_-]{1,56}$/;

/**
 * An id as one part of a key id: itself when it is short and made of letters, digits, `_` and `-`, otherwise a
 * digest of it (`h-` and 43 characters). A key id is looked up, never parsed back into the id.
 */
export function kidPart(id: string): string {
    const text = String(id);
    if (PLAIN_ID.test(text) && !text.startsWith('h-')) return text;
    return `h-${createHash('sha256').update(text, 'utf8').digest('base64url')}`;
}

/** The key id of an organisation's root key, as the escrow envelope names it. */
export function orgRootKid(orgId: string): string {
    return `sys:ork:${kidPart(orgId)}`;
}

/** Wrap a scope key under the organisation's root key. */
export function sealEscrow({ rootKey, orgId, kid, scopeKey }: { rootKey: Buffer; orgId: string; kid: string; scopeKey: Buffer }): string {
    if (!isKid(kid)) throw new TypeError('scope escrow: not a key id');
    if (!Buffer.isBuffer(scopeKey) || scopeKey.length !== 32) throw new TypeError('scope escrow: the scope key must be a 32-byte Buffer');
    return seal({ key: rootKey, kid: orgRootKid(orgId), purpose: ESCROW_PURPOSE, bindings: [orgId, kid], plaintext: scopeKey, as: 'string' });
}

/** Open a wrap with the organisation's root key. Throws EnvelopeError when it does not open. */
export function openEscrow({ rootKey, orgId, kid, wrap }: { rootKey: Buffer; orgId: string; kid: string; wrap: string }): Buffer {
    const expected = orgRootKid(orgId);
    return openSync({ resolveKey: (named) => (named === expected ? rootKey : null), purpose: ESCROW_PURPOSE, bindings: [orgId, kid], value: wrap, output: 'buffer' });
}

/**
 * Move every wrap of an organisation from one root key to another, inside the caller's transaction (`ops` is bound
 * to its client). All or nothing: a wrap that does not open under the old key throws, and the caller rolls back.
 *
 * @returns how many wraps were written
 */
export async function rewrapEscrowOfOrg(ops: Pick<ScopeKeyOps, 'escrowWrapsOfOrg' | 'setEscrowWrap'>, { orgId, oldRootKey, newRootKey }: { orgId: string; oldRootKey: Buffer; newRootKey: Buffer }): Promise<number> {
    const rows = await ops.escrowWrapsOfOrg(orgId);
    for (const { kid, wrap } of rows) {
        let scopeKey: Buffer;
        try {
            scopeKey = openEscrow({ rootKey: oldRootKey, orgId, kid, wrap });
        } catch (err) {
            throw new Error(`[ScopeEscrow] the stored key ${kid} of ${orgId} does not open under the current root key (${(err as Error).message}); nothing was changed`, { cause: err });
        }
        await ops.setEscrowWrap(kid, sealEscrow({ rootKey: newRootKey, orgId, kid, scopeKey }));
        scopeKey.fill(0);
    }
    return rows.length;
}
