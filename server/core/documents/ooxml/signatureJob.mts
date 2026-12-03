/**
 * The 'package.signature' worker job: whether a package is digitally signed,
 * and on request the same package without its signature parts.
 *
 *   args    { remove?: boolean }
 *   result  { signed: boolean, format: OfficeFormat }
 *
 * With `remove` on a signed package the signature origin and its signatures
 * are dropped (./docx/signature.mts dropSignature) and the package is written
 * back; otherwise nothing changes. The chat's edit tool runs this before the
 * format and metadata edits, so the rule for signed files is applied once
 * for every format.
 */
import type { OfficeFormat, OoxmlPackage } from './package.mts';
import { dropSignature, signatureParts } from './docx/signature.mts';

export function run(pkg: OoxmlPackage, args: unknown): { result: { signed: boolean; format: OfficeFormat }; changed: boolean } {
    const signed = signatureParts(pkg).origin !== undefined;
    const remove = !!args && typeof args === 'object' && (args as { remove?: unknown }).remove === true;
    const result = { signed, format: pkg.format.format };
    if (!signed || !remove) return { result, changed: false };
    dropSignature(pkg);
    return { result, changed: true };
}
