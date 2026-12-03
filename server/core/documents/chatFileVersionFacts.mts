// What a version card (the card office_edit, a restore or a made PDF leaves) says about its copy beyond its
// name, storage key and number, read defensively: the card comes from a stored message. chatFiles.mts turns
// such a card into a file of the conversation with these facts.
import type { ChatFile } from './chatFiles.mts';
import { qualityFrom } from './pdfQuality.mts';

/** What a card of a changed copy says about it (integrations/officeFileTools.mts). */
export interface OfficeOfLike {
    name?: unknown;
    version?: unknown;
    derivedFrom?: { name?: unknown; version?: unknown } | null;
    line?: unknown;
    storageKey?: unknown;
    format?: unknown;
    packageHash?: unknown;
    lastChange?: unknown;
    built?: { documentId?: unknown; fingerprint?: unknown; versionId?: unknown } | null;
    facts?: unknown;
    quality?: unknown;
}

type BuiltFacts = Pick<ChatFile, 'built' | 'facts' | 'quality'>;

/** A made PDF's facts: which document at which state (and revision) it was built from, what was checked, its numbers. */
function builtFacts(officeOf: OfficeOfLike): BuiltFacts {
    const out: BuiltFacts = {};
    const built = officeOf.built;
    if (built && typeof built.documentId === 'string' && typeof built.fingerprint === 'string') {
        out.built = { documentId: built.documentId, fingerprint: built.fingerprint, ...(typeof built.versionId === 'string' && built.versionId ? { versionId: built.versionId } : {}) };
    }
    if (typeof officeOf.facts === 'string' && officeOf.facts) out.facts = officeOf.facts.slice(0, 400);
    const quality = qualityFrom(officeOf.quality);
    if (quality) out.quality = quality;
    return out;
}

/** What a version card says about its copy beyond name, key and number. */
export function versionFacts(officeOf: OfficeOfLike): Pick<ChatFile, 'format' | 'packageHash' | 'derivedFrom' | 'lastChange' | 'line'> & BuiltFacts {
    const out: Pick<ChatFile, 'format' | 'packageHash' | 'derivedFrom' | 'lastChange' | 'line'> & BuiltFacts = builtFacts(officeOf);
    const from = officeOf.derivedFrom;
    if (typeof officeOf.format === 'string') out.format = officeOf.format;
    if (typeof officeOf.packageHash === 'string') out.packageHash = officeOf.packageHash;
    if (from && typeof from.name === 'string' && typeof from.version === 'number') out.derivedFrom = { name: from.name, version: from.version };
    if (typeof officeOf.lastChange === 'string' && officeOf.lastChange) out.lastChange = officeOf.lastChange.slice(0, 200);
    if (typeof officeOf.line === 'string' && officeOf.line && officeOf.line.toLowerCase() !== String(officeOf.name).toLowerCase()) out.line = officeOf.line.slice(0, 500);
    return out;
}
