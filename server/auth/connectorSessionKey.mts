/**
 * The content key a connector session carries (auth/connectorJwtPhases.js): the SSO-recovery key, else on `managed`
 * the escrowed key; null on every other tier, so a zero-knowledge member enters their PIN in the embed. Never a key the
 * server derives from its own master key (auth/connectorLegacyKey.mts reads what was once sealed under one).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Encryption = { getOrCreateSSOUserDEKCompat: (userId: string, create: boolean) => Promise<{ encryptionKey?: string } | null | undefined> };
type Policy = { resolvePolicy: (orgId: string | null | undefined, opts: { strict: boolean }) => Promise<{ tier?: string }> };
type Escrow = { getOrCreateUserDek: (userId: string, orgId: string | null | undefined) => Promise<Buffer | null> };

export async function connectorSessionKey(user: { id: string, organizationId?: string | null }, orgId: string): Promise<string | null> {
    const sso = await (nodeRequire('./encryption.js') as Encryption).getOrCreateSSOUserDEKCompat(user.id, true);
    if (sso?.encryptionKey) return sso.encryptionKey;
    const memberOrg = user.organizationId || orgId;
    const policy = await (nodeRequire('../stores/encryptionPolicy.js') as Policy).resolvePolicy(memberOrg, { strict: true });
    if (policy.tier !== 'managed') return null;
    const dek = await (nodeRequire('./orgEscrow.js') as Escrow).getOrCreateUserDek(user.id, memberOrg);
    if (!dek) return null;
    try { return dek.toString('base64'); } finally { dek.fill(0); }
}
