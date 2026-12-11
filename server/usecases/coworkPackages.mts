/**
 * A cowork as a signed package (Cowork 3.2): a template of the caller's organisation (./coworkTemplates.mts) written
 * out as one file, signed with the installation's hybrid key, ECDSA P-384 and ML-DSA-87 together (the receipt keyring,
 * core/cowork/receipts/receiptKey.mts; decision record 0051), and read back in on this or another installation. A
 * package signed before that with the installation's Ed25519 key still reads: its signature is checked the old way.
 *
 * Reading a package in never trusts what it says about itself:
 *
 *   - the signature must hold over its content, with the public key it names (a hybrid one: both halves, over a message
 *     that names the key); a package changed after it was signed is refused. The key says WHICH installation signed it; whether that installation is trusted is the reader's
 *     call, and the preview says plainly whether it was this one;
 *   - one installation holds many organisations and signs for all of them, so the signed content also carries a hash
 *     of the organisation it came from (`origin`): the preview says whether that was the reader's own organisation,
 *     another one, or (a file from before the field, or from another installation) not known;
 *   - its plan is cleaned again with the export sanitiser (no pinned output, no captured data, no connection, no
 *     approver, no app link), the same sweep saving a template applies: the file is not trusted to be cleaned;
 *   - its plan must have the fingerprint it was saved with, and what it may do is worked out again from the plan
 *     itself (templatePlanOf), never read from the file;
 *   - adding it makes a paused item with the plan unapproved (startFrom): its owner tries it on their own data and
 *     approves it like any plan. Nothing runs.
 *
 * A Hub listing would add its own co-signature next to the installation's; the field is there, and empty.
 */

import { createRequire } from 'node:module';
import { canonicalJson } from '../core/cowork/receipts/receiptHash.mts';
import { ED25519, HYBRID, hybridKeyIdOf, keyIdOf, receiptKeyring, type ReceiptKeyring, type SigningKey } from '../core/cowork/receipts/receiptKey.mts';
import { createHash, createPublicKey, sign, verify, createPrivateKey } from 'node:crypto';
import { defaultDeps, startFrom, templatePlanOf, type TemplateDeps, type TemplatePlan, type UsedTemplate } from './coworkTemplates.mts';
import type { CoworkTemplate } from '../stores/coworkTemplates.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export const PACKAGE_FORMAT = 'beeflow.cowork-package';
export const PACKAGE_VERSION = 1;
const MAX_TEXT = 20_000;

/** What a package carries and what its signature covers. */
export interface PackageContent {
    format: typeof PACKAGE_FORMAT;
    v: typeof PACKAGE_VERSION;
    title: string;
    brief: string;
    repeatInterval: string | null;
    definition: Record<string, unknown> | null;
    fingerprint: string | null;
    issuedAt: string;
    /** A hash of the organisation the template came from (originOf); absent in files from before it was signed in. */
    origin?: string;
}

/** A package signed before the keyring: Ed25519 over the canonical content. Read, never made any more. */
export interface Ed25519PackageSignature { algorithm: typeof ED25519; keyId: string; publicKeyPem: string; value: string }
/** ECDSA P-384 (SHA-384, DER) and ML-DSA-87 over `bf-cowork-package-v2\n<keyId>\n<canonical content>`; both must hold. */
export interface HybridPackageSignature {
    algorithm: typeof HYBRID; keyId: string; publicKeyPem: string; pqPublicKeyPem: string; value: string; pqValue: string;
}
export type PackageSignature = Ed25519PackageSignature | HybridPackageSignature;

export interface CoworkPackage extends PackageContent {
    signature: PackageSignature;
    /** A Hub listing's own signature over the same content; null until such a listing exists. */
    hubSignature: null;
}

export interface PackageDeps extends TemplateDeps {
    /** The installation's receipt keyring: its signing key signs packages, and every key in it says "signed here". */
    keyring: () => Promise<ReceiptKeyring>;
}

/** The domain of a hybrid package signature. */
export const PACKAGE_SIGNED_PREFIX = 'bf-cowork-package-v2';

const refuse = (status: number, message: string) => new HttpError(status, 'cowork_package_refused', message);
const packageDeps = (): PackageDeps => ({ ...defaultDeps(), keyring: () => receiptKeyring() });

/**
 * The organisation a package came from, as the signed content names it: a hash of its id under the signing key's id,
 * so the file does not carry the id itself and the same organisation reads differently under another key.
 */
export function originOf(organizationId: string, keyId: string): string {
    return createHash('sha256').update(`${PACKAGE_FORMAT}.origin\n${keyId}\n${organizationId}`).digest('hex');
}

/** The bytes a package's signature covers: its content as canonical JSON. */
function signedBytes(content: PackageContent): Buffer {
    return Buffer.from(canonicalJson(content), 'utf8');
}

/** What a hybrid key signs: the content, bound to the key's id so a signature cannot move to another key. */
function hybridMessage(content: PackageContent, keyId: string): Buffer {
    return Buffer.concat([Buffer.from(`${PACKAGE_SIGNED_PREFIX}\n${keyId}\n`, 'utf8'), signedBytes(content)]);
}

/** Both signatures of the installation's hybrid key over a package's content. */
function signPackage(content: PackageContent, key: SigningKey): HybridPackageSignature {
    const message = hybridMessage(content, key.keyId);
    return {
        algorithm: HYBRID, keyId: key.keyId, publicKeyPem: key.publicKeyPem, pqPublicKeyPem: key.pqPublicKeyPem,
        value: sign('sha384', message, createPrivateKey(key.privateKeyPem)).toString('base64url'),
        pqValue: sign(null, message, createPrivateKey(key.pqPrivateKeyPem)).toString('base64url'),
    };
}

/** A template of the caller's organisation as a signed package. */
export async function packageOf(userId: string, templateId: string, deps: PackageDeps = packageDeps(), now: Date = new Date()): Promise<CoworkPackage> {
    const user = await deps.getUser(userId);
    const orgId = user?.organizationId ? String(user.organizationId) : null;
    const template = orgId ? await deps.templates.get(templateId, orgId) : null;
    if (!orgId || !template) throw refuse(404, 'That template does not exist.');
    const key = (await deps.keyring()).signing;
    if (!key) throw refuse(409, 'This installation has no signing key (no MASTER_ENCRYPTION_KEY), so it cannot sign a package.');
    const content: PackageContent = {
        format: PACKAGE_FORMAT, v: PACKAGE_VERSION, title: template.title, brief: template.brief,
        repeatInterval: template.repeatInterval, definition: template.definition, fingerprint: template.fingerprint, issuedAt: now.toISOString(),
        origin: originOf(orgId, key.keyId),
    };
    return { ...content, signature: signPackage(content, key), hubSignature: null };
}

const str = (v: unknown, max = MAX_TEXT): string | null => (typeof v === 'string' && v.length <= max ? v : null);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The content of a file that claims to be a package, or the reason it is not one. Reads only known fields. */
/** The signature a file carries, read field by field, or null when it is not one this version knows. */
function signatureOf(sig: Record<string, unknown> | null): PackageSignature | null {
    if (!sig || !str(sig.publicKeyPem, 1000) || !str(sig.keyId, 64)) return null;
    const base = { keyId: sig.keyId as string, publicKeyPem: sig.publicKeyPem as string };
    if (sig.algorithm === ED25519) return str(sig.value, 200) ? { algorithm: ED25519, ...base, value: sig.value as string } : null;
    if (sig.algorithm !== HYBRID || !str(sig.pqPublicKeyPem, 5000) || !str(sig.value, 300) || !str(sig.pqValue, 8000)) return null;
    return { algorithm: HYBRID, ...base, pqPublicKeyPem: sig.pqPublicKeyPem as string, value: sig.value as string, pqValue: sig.pqValue as string };
}

function contentOf(file: unknown): { content: PackageContent; signature: PackageSignature } {
    if (!isObj(file) || file.format !== PACKAGE_FORMAT || file.v !== PACKAGE_VERSION) throw refuse(422, 'This is not a Cowork package this version can read.');
    const sig = signatureOf(isObj(file.signature) ? file.signature : null);
    const title = str(file.title, 200);
    const brief = str(file.brief);
    const issuedAt = str(file.issuedAt, 40);
    if (!title || brief === null || !issuedAt || !sig) {
        throw refuse(422, 'This package is incomplete.');
    }
    const content: PackageContent = {
        format: PACKAGE_FORMAT, v: PACKAGE_VERSION, title, brief,
        repeatInterval: str(file.repeatInterval, 40), definition: isObj(file.definition) ? file.definition : null,
        fingerprint: str(file.fingerprint, 128), issuedAt,
    };
    // Only when the file has one: a file from before the field was signed without it.
    const origin = str(file.origin, 64);
    if (origin) content.origin = origin;
    return { content, signature: sig };
}

/**
 * Does the signature hold over this content with the key it names, and does the key id match that key? A hybrid
 * signature holds only when both halves do.
 */
function signatureHolds(content: PackageContent, signature: PackageSignature): boolean {
    try {
        if (signature.algorithm === ED25519) {
            if (keyIdOf(signature.publicKeyPem) !== signature.keyId) return false;
            return verify(null, signedBytes(content), createPublicKey(signature.publicKeyPem), Buffer.from(signature.value, 'base64url'));
        }
        if (hybridKeyIdOf(signature.publicKeyPem, signature.pqPublicKeyPem) !== signature.keyId) return false;
        const ec = createPublicKey(signature.publicKeyPem);
        const pq = createPublicKey(signature.pqPublicKeyPem);
        if (ec.asymmetricKeyType !== 'ec' || ec.asymmetricKeyDetails?.namedCurve !== 'secp384r1' || pq.asymmetricKeyType !== 'ml-dsa-87') return false;
        const message = hybridMessage(content, signature.keyId);
        return verify('sha384', message, ec, Buffer.from(signature.value, 'base64url'))
            && verify(null, message, pq, Buffer.from(signature.pqValue, 'base64url'));
    } catch {
        return false;
    }
}

export interface PackagePreview {
    title: string;
    brief: string;
    repeatInterval: string | null;
    plan: TemplatePlan | null;
    signedBy: { keyId: string; thisInstallation: boolean; organisation: SignedOrganisation };
}

/** Whose organisation signed a package, as far as the reader can tell. */
export type SignedOrganisation = 'your_organisation' | 'another_organisation' | 'unknown';

/** The reader's own organisation only on this installation; a file without an origin is not known. */
function organisationOf(content: PackageContent, keyId: string, thisInstallation: boolean, readerOrgId: string | null): SignedOrganisation {
    if (!content.origin || !thisInstallation || !readerOrgId) return 'unknown';
    return content.origin === originOf(readerOrgId, keyId) ? 'your_organisation' : 'another_organisation';
}

/**
 * Read a package as `userId` sees it: refused when its signature does not hold; its plan cleaned again and what it may
 * do worked out again. A plan the cleaning changed no longer has its fingerprint, so it is shown and not attached.
 */
export async function previewPackage(userId: string, file: unknown, deps: PackageDeps = packageDeps()): Promise<{ preview: PackagePreview; template: CoworkTemplate }> {
    const { content, signature } = contentOf(file);
    if (!signatureHolds(content, signature)) throw refuse(422, 'The signature of this package does not hold: it was changed after it was signed, or it was never signed. It is not added.');
    const [ring, reader] = await Promise.all([deps.keyring(), deps.getUser(userId)]);
    // Any key of this installation's keyring: the hybrid key, or the Ed25519 key that signed packages before it.
    const thisInstallation = ring.keys.some((k) => k.keyId === signature.keyId);
    const template: CoworkTemplate = {
        id: `package:${signature.keyId}`, organizationId: '', createdBy: null, title: content.title, brief: content.brief,
        repeatInterval: content.repeatInterval, definition: content.definition ? deps.clean(content.definition).definition : null,
        fingerprint: content.fingerprint, createdAt: content.issuedAt,
    };
    const readerOrgId = reader?.organizationId ? String(reader.organizationId) : null;
    return {
        template,
        preview: {
            title: content.title, brief: content.brief, repeatInterval: content.repeatInterval,
            plan: templatePlanOf(template, deps.lookups),
            signedBy: { keyId: signature.keyId, thisInstallation, organisation: organisationOf(content, signature.keyId, thisInstallation, readerOrgId) },
        },
    };
}

/** Add a package as a new, paused item of the caller's, with its plan unapproved when it has no findings. */
export async function addPackage(userId: string, file: unknown, deps: PackageDeps = packageDeps()): Promise<UsedTemplate> {
    const { template } = await previewPackage(userId, file, deps);
    const user = await deps.getUser(userId);
    const orgId = user?.organizationId ? String(user.organizationId) : null;
    if (!orgId) throw refuse(409, 'A package is added within an organisation.');
    return startFrom(userId, orgId, { ...template, organizationId: orgId }, deps);
}
