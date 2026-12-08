/**
 * Wrapping a scope key to one member (./scopeKeys.mts): a hybrid key encapsulation, ML-KEM-1024 together with ECDH
 * on P-384, so a wrap stays closed as long as either of the two holds.
 *
 *   { enc, ss } = QSF_ml_kem1024_p384.encapsulate(memberPublicKey)
 *   k    = HKDF-SHA384(ss, salt = SHA384(enc), info = "bf-scope-grant-v1|" + kid + "|" + userId, 32 bytes)
 *   ct   = AES-256-GCM(k, iv12, scopeKey, aad = "bf-scope-grant-v1|" + kid + "|" + userId)     (tag appended)
 *   wrap = b64u(enc) + "." + b64u(iv) + "." + b64u(ct)
 *
 * Wrapping needs the member's public key only, so a member can be added while they are away. The key id and the
 * member are part of the key derivation and of the additional data: a wrap copied to another member's row or another
 * key's row does not open.
 */

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { QSF_ml_kem1024_p384 as KEM } from '@noble/post-quantum/hybrid.js';

export const KEM_ALG = 'QSF-ML-KEM-1024-P-384';
const LABEL = 'bf-scope-grant-v1';
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export interface KemKeyPair { kid: string; publicKey: Buffer; secretKey: Buffer }

/** The id of a public key: the first 16 hex characters of its SHA-384. */
export function kemKidOf(publicKey: Uint8Array): string {
    return createHash('sha384').update(publicKey).digest('hex').slice(0, 16);
}

/** A new key pair for one member. */
export function generateKemKeyPair(): KemKeyPair {
    const pair = KEM.keygen();
    const publicKey = Buffer.from(pair.publicKey);
    return { kid: kemKidOf(publicKey), publicKey, secretKey: Buffer.from(pair.secretKey) };
}

/** The public key a secret key belongs to (to check that a stored pair still fits). */
export function publicKeyOf(secretKey: Uint8Array): Buffer {
    return Buffer.from(KEM.getPublicKey(secretKey));
}

const context = (kid: string, userId: string): Buffer => Buffer.from(`${LABEL}|${kid}|${userId}`, 'utf8');

function wrapKey(sharedSecret: Uint8Array, enc: Uint8Array, kid: string, userId: string): Buffer {
    const salt = createHash('sha384').update(enc).digest();
    return Buffer.from(hkdfSync('sha384', sharedSecret, salt, context(kid, userId), KEY_LENGTH));
}

/** Wrap a scope key to a member's public key. */
export function wrapToMember({ scopeKey, publicKey, kid, userId }: { scopeKey: Buffer; publicKey: Uint8Array; kid: string; userId: string }): string {
    if (!Buffer.isBuffer(scopeKey) || scopeKey.length !== KEY_LENGTH) throw new TypeError('scope key must be a 32-byte Buffer');
    const { cipherText: enc, sharedSecret } = KEM.encapsulate(publicKey);
    const k = wrapKey(sharedSecret, enc, kid, userId);
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', k, iv, { authTagLength: TAG_LENGTH });
    cipher.setAAD(context(kid, userId));
    const ct = Buffer.concat([cipher.update(scopeKey), cipher.final(), cipher.getAuthTag()]);
    k.fill(0);
    return `${Buffer.from(enc).toString('base64url')}.${iv.toString('base64url')}.${ct.toString('base64url')}`;
}

/** Open a member's wrap with their secret key. Null when it does not open: another key, another member, or a changed value. */
export function unwrapForMember({ wrap, secretKey, kid, userId }: { wrap: string; secretKey: Uint8Array; kid: string; userId: string }): Buffer | null {
    const parts = typeof wrap === 'string' ? wrap.split('.') : [];
    if (parts.length !== 3) return null;
    const [enc, iv, ct] = parts.map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
    if (iv.length !== IV_LENGTH || ct.length !== KEY_LENGTH + TAG_LENGTH) return null;
    let k: Buffer | null = null;
    try {
        k = wrapKey(KEM.decapsulate(enc, secretKey), enc, kid, userId);
        const decipher = createDecipheriv('aes-256-gcm', k, iv, { authTagLength: TAG_LENGTH });
        decipher.setAAD(context(kid, userId));
        decipher.setAuthTag(ct.subarray(KEY_LENGTH));
        return Buffer.concat([decipher.update(ct.subarray(0, KEY_LENGTH)), decipher.final()]);
    } catch {
        return null;
    } finally {
        k?.fill(0);
    }
}
