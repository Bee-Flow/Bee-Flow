/**
 * Types for the vendored OPAQUE v2 key wrapping (index.mjs beside this file).
 *
 * The .mjs files and vectors.json here are byte-for-byte copies of server/shared/opaqueKeys,
 * written by scripts/gen-shared-mirror.mjs and checked by npm run lint:shared-mirror. This
 * declaration and vectors.d.mts are the only files here that are ours.
 */

export type RandomBytes = (length: number) => Uint8Array;
export type WrapPurpose = 'password-dek' | 'pin-dek' | 'recovery-dek';

export interface KeyEnvelope {
    v: 2;
    iv: string;
    authTag: string;
    data: string;
}

export const OPAQUE_SUITE: string;
export const ENVELOPE_VERSION: 2;
export const DEK_BYTES: number;
export const RECOVERY_KEY_BYTES: number;
export const RECOVERY_SALT_BYTES: number;
export const PURPOSES: Readonly<{ password: 'password-dek'; pin: 'pin-dek'; recovery: 'recovery-dek' }>;

export function toHex(bytes: Uint8Array): string;
export function fromHex(text: unknown): Uint8Array | null;
export function keyBytes(text: unknown): Uint8Array | null;
export function wrapKeyFromExport(exportKey: string, purpose: WrapPurpose): Uint8Array;
export function recoveryWrapKey(recoveryKey: Uint8Array, salt: Uint8Array): Uint8Array;
export function isV2Envelope(value: unknown): value is KeyEnvelope;
export function wrapDek(dek: Uint8Array, key: Uint8Array, purpose: WrapPurpose, random: RandomBytes): KeyEnvelope;
export function unwrapDek(envelope: unknown, key: Uint8Array, purpose: WrapPurpose): Uint8Array | null;
export function sealDekForSession(dek: Uint8Array, sessionKey: string, loginId: string, random: RandomBytes): KeyEnvelope;
export function openDekForSession(envelope: unknown, sessionKey: string, loginId: string): Uint8Array | null;
export function generateRecoveryKey(random: RandomBytes): { raw: Uint8Array; formatted: string };
export function formatRecoveryKey(raw: Uint8Array): string;
export function parseRecoveryKey(text: unknown): Uint8Array | null;
export function wipe(...buffers: Array<Uint8Array | null | undefined>): void;
