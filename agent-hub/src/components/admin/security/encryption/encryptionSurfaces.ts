import type { EncryptionTier } from './EncryptionStatus';

/**
 * What is encrypted, under which key, and whether the server can read it: the honest list behind the tier card.
 * "Automations allowed" is escrow: the server then holds a key for the scope, so background work (automations, apps,
 * meeting transcription) can read it. Without it, on zero-knowledge, only a signed-in member's own session can.
 */

/** Can the server read it on zero-knowledge: never, only where automations are allowed (escrow), or always. */
export type ServerRead = 'no' | 'escrow' | 'always';

export interface EncryptionSurface {
    id: string;
    /** Under zero-knowledge. On Managed the server holds the organisation key, so it can always read. */
    zk: ServerRead;
    /** Encrypted at all once the organisation has a tier (the knowledge base never is: it must be searchable). */
    encrypted: boolean;
}

export const ENCRYPTION_SURFACES: readonly EncryptionSurface[] = [
    { id: 'chats', zk: 'no', encrypted: true },
    { id: 'documents', zk: 'escrow', encrypted: true },
    { id: 'projects', zk: 'escrow', encrypted: true },
    { id: 'apps', zk: 'escrow', encrypted: true },
    { id: 'columns', zk: 'escrow', encrypted: true },
    { id: 'files', zk: 'no', encrypted: true },
    { id: 'meetings', zk: 'escrow', encrypted: true },
    { id: 'automations', zk: 'escrow', encrypted: true },
    { id: 'cowork', zk: 'escrow', encrypted: true },
    { id: 'kb', zk: 'always', encrypted: false },
];

/** What the server can do with a surface at this tier. */
export function serverReadAt(tier: EncryptionTier, surface: EncryptionSurface): ServerRead | 'plain' {
    if (!surface.encrypted) return 'always';
    if (tier === 'none') return 'plain';
    return tier === 'managed' ? 'always' : surface.zk;
}
