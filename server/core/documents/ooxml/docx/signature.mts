/**
 * Digitally signed packages (an _xmlsignatures origin linked from the package).
 * Any change breaks the signature, so an edit of a signed Word or PowerPoint
 * file is refused unless it carries the 'signature_removed' acknowledgement;
 * with it, the edited copy leaves the signature parts out (a signature that no
 * longer matches is worse than none). A macro project's own signature lives
 * inside vbaProject.bin, which no edit touches.
 */
import type { OoxmlPackage } from '../package.mts';
import { REL_TYPES } from '../rels.mts';

export const SIGNED_REFUSAL = 'This file is digitally signed, and changing it removes the signature. Ask the person whether that is fine; if so, repeat the edit with acknowledge ["signature_removed"].';
export const SIGNATURE_REMOVED = 'The digital signature was removed from the changed copy, because a signature only holds for the file exactly as it was signed. The original keeps its signature.';

/** The signature origin part and the signatures it links to; empty for an unsigned package. */
export function signatureParts(pkg: OoxmlPackage): { origin: string | undefined; signatures: string[] } {
    const rel = pkg.relationships('').find((r) => r.type === REL_TYPES.digitalSignatureOrigin && r.partName);
    const origin = rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
    if (!origin) return { origin: undefined, signatures: [] };
    const signatures = pkg.relationships(origin).flatMap((r) => (r.partName && pkg.hasPart(r.partName) ? [pkg.resolvePart(r.partName) as string] : []));
    return { origin, signatures };
}

/** Remove the signature parts, their relationships and content types. */
export function dropSignature(pkg: OoxmlPackage): void {
    const { origin, signatures } = signatureParts(pkg);
    for (const part of signatures) pkg.removePart(part);
    if (origin) pkg.removePart(origin);
}

/** Whether the package is signed, and the refusal when the edit does not acknowledge losing that. */
export function signatureState(pkg: OoxmlPackage, acknowledged: readonly string[]): { signed: boolean; refusal: string | null } {
    const signed = signatureParts(pkg).origin !== undefined;
    return { signed, refusal: signed && !acknowledged.includes('signature_removed') ? SIGNED_REFUSAL : null };
}
