/**
 * Upload a file a person owns: sealed under their own key (the scope `ud`, security/scopeSeal.mts) when the owner is
 * known, as it was when there is none (an anonymous caller has no key to seal under). Readers do not change:
 * storageStore.streamFile opens a sealed object (./sealedObjects.mts).
 */

import type { ScopeTarget } from '../../security/scopeSeal.mts';
import type { PlainFile } from './sealedObjects.mts';

type Metadata = Record<string, string> | null;
export interface OwnerStorage {
    uploadFile(key: string, buffer: Buffer, contentType: string, metadata?: Metadata): Promise<unknown>;
    uploadSealedFile(key: string, buffer: Buffer, contentType: string, scope: ScopeTarget, metadata?: Metadata): Promise<unknown>;
}

export const hasOwner = (userId: string | null | undefined): userId is string => !!userId && userId !== 'anonymous';

export function uploadForOwner(
    storage: OwnerStorage, userId: string | null | undefined, { key, buffer, contentType }: PlainFile, metadata: Metadata = null,
): Promise<unknown> {
    return hasOwner(userId)
        ? storage.uploadSealedFile(key, buffer, contentType, { type: 'ud', id: userId }, metadata)
        : storage.uploadFile(key, buffer, contentType, metadata);
}
