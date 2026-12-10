/**
 * The keys that sign Cowork run receipts and Cowork packages: a keyring per installation (decision record 0051, which
 * supersedes the key part of 0041).
 *
 *   - The signing key is a hybrid pair: ECDSA P-384 with SHA-384, and ML-DSA-87 (FIPS 204). A receipt carries both
 *     signatures, over the same message, and holds only when both do. Made the first time a receipt is signed.
 *     Packages (usecases/coworkPackages.mts) are signed with the same key, over a message of their own.
 *   - The Ed25519 key that signed receipts and packages before the keyring is kept, read-only, so what it signed keeps
 *     verifying. The keyring never makes one and never signs with it. `ed25519Key()` (which makes one when there is
 *     none) is left for tests that stand for an installation from before the keyring; the product does not call it.
 *
 * Every private half is a secret in the config store, sealed there under a key derived from MASTER_ENCRYPTION_KEY
 * (stores/configEncryption.js); when two replicas make one at the same moment, the one stored first wins and both use
 * it. The public halves are handed to anyone who wants to check a receipt outside Bee Flow.
 *
 * What a signature proves, and what not: a receipt signed with the installation's key was issued by this installation
 * and has not changed since. It does not protect against someone who holds both the database and the master key: they
 * can sign too. Without a master key there is no sealed secret, and receipts are issued unsigned (their chain still
 * holds).
 */

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../telemetry/log.js') as { warn: (m: string) => void };

/** The Ed25519 key from before the keyring (config store name unchanged, so existing installations keep theirs). */
export const RECEIPT_KEY_NAME = 'cowork_receipt_signing_key';
/** The hybrid signing key. */
export const HYBRID_KEY_NAME = 'cowork_receipt_signing_key_p384_mldsa87';

export const ED25519 = 'Ed25519';
export const HYBRID = 'ECDSA-P384-SHA384+ML-DSA-87';
export type ReceiptAlg = typeof ED25519 | typeof HYBRID;

/** The domain of a hybrid receipt signature: the message is `<prefix>\n<keyId>\n<hash>`. */
export const SIGNED_PREFIX = 'bf-cowork-receipt-v2';

export interface SecretStore {
    getSecret: (key: string) => Promise<string | null>;
    setSecretIfAbsent: (key: string, value: string) => Promise<string | null>;
}

/** The Ed25519 key with its private half (packages sign with it). */
export interface Ed25519Key { keyId: string; publicKeyPem: string; privateKeyPem: string }

/** The hybrid key that signs new receipts, private halves included. */
export interface SigningKey {
    alg: typeof HYBRID;
    keyId: string;
    /** ECDSA P-384, SPKI PEM. */
    publicKeyPem: string;
    /** ML-DSA-87, SPKI PEM. */
    pqPublicKeyPem: string;
    privateKeyPem: string;
    pqPrivateKeyPem: string;
}

/** A key as anyone may see it: what it is, whether it still signs, and its public halves. */
export interface PublicReceiptKey {
    keyId: string;
    alg: ReceiptAlg;
    /** `active` signs new receipts; `verify-only` only checks the receipts it signed before. */
    status: 'active' | 'verify-only';
    /** The classical half: Ed25519 or ECDSA P-384, SPKI PEM. */
    publicKeyPem: string;
    /** The ML-DSA-87 half, SPKI PEM; null for Ed25519. */
    pqPublicKeyPem: string | null;
}

export interface ReceiptKeyring {
    /** The key new receipts are signed with; null when none can be stored (no master key). */
    signing: SigningKey | null;
    /** Every key a receipt of this installation may carry, the verify-only ones first. */
    keys: PublicReceiptKey[];
}

/** What a receipt carries about its signature. */
export interface ReceiptSignature { alg: ReceiptAlg; keyId: string; signature: string; pqSignature: string | null }

/** The fields of a receipt a signature check reads. */
export interface SignedFields { hash: string; keyId: string | null; alg: string | null; signature: string | null; pqSignature: string | null }

const store = (): SecretStore => nodeRequire('../../../stores/configStore.js') as SecretStore;

const spkiDer = (pem: string): Buffer => createPublicKey(pem).export({ type: 'spki', format: 'der' });

/** The id of an Ed25519 public key: the first 16 hex characters of the sha256 of its SPKI form. */
export function keyIdOf(publicKeyPem: string): string {
    return createHash('sha256').update(spkiDer(publicKeyPem)).digest('hex').slice(0, 16);
}

/** The id of a hybrid key: the first 16 hex characters of the sha384 of both SPKI forms, P-384 first. */
export function hybridKeyIdOf(publicKeyPem: string, pqPublicKeyPem: string): string {
    return createHash('sha384').update(spkiDer(publicKeyPem)).update(spkiDer(pqPublicKeyPem)).digest('hex').slice(0, 16);
}

function parseEd25519(stored: string | null): Ed25519Key | null {
    if (!stored) return null;
    try {
        const k = JSON.parse(stored) as { publicKeyPem?: unknown; privateKeyPem?: unknown };
        if (typeof k.publicKeyPem !== 'string' || typeof k.privateKeyPem !== 'string') return null;
        return { keyId: keyIdOf(k.publicKeyPem), publicKeyPem: k.publicKeyPem, privateKeyPem: k.privateKeyPem };
    } catch {
        return null;
    }
}

const isP384 = (pem: string): boolean => {
    const k = createPublicKey(pem);
    return k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails?.namedCurve === 'secp384r1';
};

function parseHybrid(stored: string | null): SigningKey | null {
    if (!stored) return null;
    try {
        const k = JSON.parse(stored) as Record<string, unknown>;
        const { publicKeyPem, pqPublicKeyPem, privateKeyPem, pqPrivateKeyPem } = k;
        if (typeof publicKeyPem !== 'string' || typeof pqPublicKeyPem !== 'string' || typeof privateKeyPem !== 'string' || typeof pqPrivateKeyPem !== 'string') return null;
        if (!isP384(publicKeyPem) || createPublicKey(pqPublicKeyPem).asymmetricKeyType !== 'ml-dsa-87') return null;
        return { alg: HYBRID, keyId: hybridKeyIdOf(publicKeyPem, pqPublicKeyPem), publicKeyPem, pqPublicKeyPem, privateKeyPem, pqPrivateKeyPem };
    } catch {
        return null;
    }
}

const pemPair = (pair: { publicKey: KeyObject; privateKey: KeyObject }) => ({
    publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
});

function freshHybrid(): string {
    const ec = pemPair(generateKeyPairSync('ec', { namedCurve: 'P-384' }));
    const pq = pemPair(generateKeyPairSync('ml-dsa-87'));
    return JSON.stringify({ v: 1, alg: HYBRID, publicKeyPem: ec.publicKeyPem, privateKeyPem: ec.privateKeyPem, pqPublicKeyPem: pq.publicKeyPem, pqPrivateKeyPem: pq.privateKeyPem });
}

let cachedEd25519: Ed25519Key | null = null;
let cachedKeyring: ReceiptKeyring | null = null;

/** The installation's Ed25519 key, made when there is none; null when no key can be stored. Packages only. */
export async function ed25519Key(secrets: SecretStore = store()): Promise<Ed25519Key | null> {
    if (cachedEd25519) return cachedEd25519;
    try {
        let key = parseEd25519(await secrets.getSecret(RECEIPT_KEY_NAME));
        if (!key) key = parseEd25519(await secrets.setSecretIfAbsent(RECEIPT_KEY_NAME, JSON.stringify(pemPair(generateKeyPairSync('ed25519')))));
        cachedEd25519 = key;
        return key;
    } catch (e) {
        log.warn(`[Cowork] no Ed25519 installation key (${(e as Error).message})`);
        return null;
    }
}

/** The Ed25519 key if this installation has one; never makes one. */
async function existingEd25519(secrets: SecretStore): Promise<Ed25519Key | null> {
    try {
        return parseEd25519(await secrets.getSecret(RECEIPT_KEY_NAME));
    } catch {
        return null;
    }
}

async function hybridKey(secrets: SecretStore): Promise<SigningKey | null> {
    try {
        const key = parseHybrid(await secrets.getSecret(HYBRID_KEY_NAME));
        return key ?? parseHybrid(await secrets.setSecretIfAbsent(HYBRID_KEY_NAME, freshHybrid()));
    } catch (e) {
        log.warn(`[Cowork] no receipt signing key: receipts are issued unsigned (${(e as Error).message})`);
        return null;
    }
}

/** The public view of a key. */
export function publicOf(key: SigningKey | Ed25519Key, status: PublicReceiptKey['status']): PublicReceiptKey {
    return 'alg' in key
        ? { keyId: key.keyId, alg: HYBRID, status, publicKeyPem: key.publicKeyPem, pqPublicKeyPem: key.pqPublicKeyPem }
        : { keyId: key.keyId, alg: ED25519, status, publicKeyPem: key.publicKeyPem, pqPublicKeyPem: null };
}

/** The installation's keyring: the hybrid signing key (made when there is none) and the Ed25519 key, verify-only. */
export async function receiptKeyring(secrets: SecretStore = store()): Promise<ReceiptKeyring> {
    if (cachedKeyring) return cachedKeyring;
    const [legacy, signing] = await Promise.all([existingEd25519(secrets), hybridKey(secrets)]);
    const keys = [...(legacy ? [publicOf(legacy, 'verify-only')] : []), ...(signing ? [publicOf(signing, 'active')] : [])];
    const ring: ReceiptKeyring = { signing, keys };
    // Only a keyring that can sign is kept: one without a key asks again, so a master key set later is picked up.
    if (signing) cachedKeyring = ring;
    return ring;
}

/** The message a hybrid key signs for a receipt: bound to the key's id, so a signature cannot move to another key. */
export function signedMessage(keyId: string, hash: string): Buffer {
    return Buffer.from(`${SIGNED_PREFIX}\n${keyId}\n${hash}`, 'utf8');
}

/** Both signatures over a receipt's hash, base64url: ECDSA P-384 (DER), and ML-DSA-87. */
export function signReceiptHash(hash: string, key: SigningKey): ReceiptSignature {
    const message = signedMessage(key.keyId, hash);
    return {
        alg: HYBRID,
        keyId: key.keyId,
        signature: sign('sha384', message, createPrivateKey(key.privateKeyPem)).toString('base64url'),
        pqSignature: sign(null, message, createPrivateKey(key.pqPrivateKeyPem)).toString('base64url'),
    };
}

/** Does `signature` sign `hash` under this Ed25519 public key? Never throws. */
export function verifyHash(hash: string, signature: string, publicKeyPem: string): boolean {
    try {
        return verify(null, Buffer.from(hash, 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url'));
    } catch {
        return false;
    }
}

/** The algorithm a stored receipt was signed with: a signed row from before the column is Ed25519. */
export function algOf(r: Pick<SignedFields, 'alg' | 'signature'>): ReceiptAlg | null {
    if (r.alg === ED25519 || r.alg === HYBRID) return r.alg;
    return r.signature && !r.alg ? ED25519 : null;
}

/**
 * Does the receipt's signature hold under this key: the key it names, the algorithm of that key, and, for a hybrid
 * key, both signatures. Never throws.
 */
export function verifyReceiptSignature(r: SignedFields, key: PublicReceiptKey): boolean {
    if (!r.signature || r.keyId !== key.keyId || algOf(r) !== key.alg) return false;
    if (key.alg === ED25519) return verifyHash(r.hash, r.signature, key.publicKeyPem);
    if (!r.pqSignature || !key.pqPublicKeyPem) return false;
    try {
        const message = signedMessage(key.keyId, r.hash);
        return verify('sha384', message, createPublicKey(key.publicKeyPem), Buffer.from(r.signature, 'base64url'))
            && verify(null, message, createPublicKey(key.pqPublicKeyPem), Buffer.from(r.pqSignature, 'base64url'));
    } catch {
        return false;
    }
}

/** Tests: forget the cached keys. */
export function _forgetReceiptKey(): void {
    cachedEd25519 = null;
    cachedKeyring = null;
}
