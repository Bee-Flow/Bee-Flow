/**
 * What storage knows of a sealed object without the key machinery (./sealedObjects.mts): the metadata marker, the
 * plaintext length, and the codec that seals and opens the bytes. The codec is installed at boot
 * (boot/lateBoundPorts.js, from security/scopeSeal.mts), so storage never imports the scope keys: those reach the
 * user stores, and the user stores reach storage.
 *
 *   metadata  bf-sealed = 'e2', bf-plain-length = <bytes of the plaintext>
 */

import type { ScopeTarget } from '../../security/scopeSeal.mts';

export const SEALED_META = 'bf-sealed';
export const PLAIN_LENGTH_META = 'bf-plain-length';

type Metadata = Record<string, string> | null | undefined;

export interface SealedObjectCodec {
    seal: (scope: ScopeTarget, key: string, plaintext: Buffer) => Promise<Buffer>;
    open: (key: string, stored: Buffer) => Promise<Buffer>;
}

let installed: SealedObjectCodec | null = null;

export function setSealedObjectCodec(next: SealedObjectCodec | null): void {
    installed = next;
}

/** The installed codec. Without one, a sealed object can be neither written nor read: never a silent clear copy. */
export function sealedObjectCodec(): SealedObjectCodec {
    if (!installed) throw new Error('sealed storage objects: no codec installed (require boot/lateBoundPorts in this entry point)');
    return installed;
}

export function isSealedObject(metadata: Metadata): boolean {
    return !!metadata && metadata[SEALED_META] === 'e2';
}

/** The length a reader sees: the plaintext's for a sealed object, the stored one otherwise. */
export function plainLength(metadata: Metadata, storedLength: number): number {
    if (!isSealedObject(metadata)) return storedLength;
    const n = Number(metadata?.[PLAIN_LENGTH_META]);
    return Number.isFinite(n) && n >= 0 ? n : storedLength;
}
