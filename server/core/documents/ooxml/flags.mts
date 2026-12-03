/**
 * The facts line of an Office file: what to know about it before touching it,
 * read from the package parts alone.
 *
 *   readFlags(pkg, { metadata? })   an OfficeFlags
 *
 *   macros          a VBA project or macro sheets are present (kept as they are, never read or run)
 *   signed          the package holds a digital signature (editing it would break it)
 *   protection      workbook structure, sheets, document editing restrictions, a modify password
 *   trackRevisions  Word is recording changes
 *   comments / trackedChanges   counts
 *   hidden          hidden and very hidden sheets, hidden slides, sheets with hidden rows or columns
 *   external        relationships that point outside the file (addresses, other files, linked
 *                   workbooks): listed, never followed
 *   embedded        OLE objects, embedded files, ActiveX controls
 *   personalMetadata  the file names people (author, company, comment authors ...)
 *
 * Detail that belongs to one format is read with cheap checks on the parts
 * (a sheet state, `show="0"` on a slide, `w:trackRevisions`), not with the format modules.
 */
import { contentTypeOf } from './contentTypes.mts';
import { holdsPersonalData, readMetadata, type OfficeMetadata } from './metadata.mts';
import { cleanText, TextBudget } from './metaText.mts';
import type { OfficeFamily, OfficeFormat, OoxmlPackage } from './package.mts';
import { scanPeople, type PeopleScan } from './peopleScan.mts';
import { parseRelationships, sourcePartOf } from './rels.mts';
import { sheetFlags, type SheetFlags } from './sheetFlags.mts';
import { attributeValue, childElements, firstChild, getAttributeNS, type XmlElement } from './xmlSpans.mts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface ExternalTarget {
    /** The part the relationship belongs to ('' for the package itself). */
    source: string;
    /** What kind of link it is ("hyperlink", "externalLinkPath", "oleObject", "image" ...). */
    kind: string;
    target: string;
}

export interface EmbeddedObject {
    part: string;
    kind: 'ole' | 'package' | 'activex' | 'other';
    size: number;
}

export interface OfficeFlags {
    format: OfficeFormat;
    family: OfficeFamily;
    template: boolean;
    macros: { present: boolean; parts: string[]; signed: boolean; formatAllowsMacros: boolean };
    signed: boolean;
    signatureParts: string[];
    protection: {
        workbookStructureLocked: boolean;
        protectedSheets: string[];
        /** Word's editing restriction ("readOnly", "forms", "comments", "trackedChanges") when enforced. */
        documentRestriction: string | null;
        presentationModifyPassword: boolean;
    };
    trackRevisionsOn: boolean;
    comments: { present: boolean; count: number };
    trackedChanges: { present: boolean; count: number };
    hidden: { sheets: Array<{ name: string; state: 'hidden' | 'veryHidden' }>; slides: number[]; sheetsWithHiddenRows: string[]; sheetsWithHiddenColumns: string[] };
    external: { targets: ExternalTarget[]; total: number; linkedWorkbooks: number; truncated: boolean };
    embedded: EmbeddedObject[];
    sensitivityLabels: string[];
    personalMetadata: boolean;
}

function isOff(value: string | undefined): boolean {
    return value === '0' || value === 'false' || value === 'off';
}

function lastSegment(type: string): string {
    return type.slice(type.lastIndexOf('/') + 1);
}

function externalTargets(pkg: OoxmlPackage, budget: TextBudget): OfficeFlags['external'] {
    const out: OfficeFlags['external'] = { targets: [], total: 0, linkedWorkbooks: 0, truncated: false };
    const types = pkg.contentTypes();
    for (const name of pkg.partNames()) {
        if ((contentTypeOf(types, name) ?? '').endsWith('spreadsheetml.externalLink+xml')) out.linkedWorkbooks += 1;
        const source = sourcePartOf(name);
        if (source === null) continue;
        for (const rel of parseRelationships(pkg.readText(name), source)) {
            if (!rel.external) continue;
            out.total += 1;
            if (budget.item('external')) out.targets.push({ source, kind: lastSegment(rel.type), target: budget.text(rel.target) });
        }
    }
    out.truncated = budget.truncated;
    return out;
}

function embeddedKind(part: string, folder: string): EmbeddedObject['kind'] {
    if (folder === 'activex') return 'activex';
    const ext = part.slice(part.lastIndexOf('.') + 1).toLowerCase();
    if (ext === 'bin' || ext === 'ole') return 'ole';
    return ['xlsx', 'xlsm', 'docx', 'docm', 'pptx', 'pptm'].includes(ext) ? 'package' : 'other';
}

function embeddedObjects(pkg: OoxmlPackage): EmbeddedObject[] {
    const out: EmbeddedObject[] = [];
    for (const part of pkg.partNames()) {
        const folders = part.toLowerCase().split('/').slice(0, -1);
        const folder = folders.includes('embeddings') ? 'embeddings' : folders.includes('activex') ? 'activex' : '';
        if (!folder || part.toLowerCase().endsWith('.rels')) continue;
        out.push({ part, kind: embeddedKind(part, folder), size: pkg.partInfo(part).size });
    }
    return out;
}

function macroFacts(pkg: OoxmlPackage): OfficeFlags['macros'] {
    const types = pkg.contentTypes();
    const parts: string[] = [];
    let signed = false;
    for (const part of pkg.partNames()) {
        const base = part.slice(part.lastIndexOf('/') + 1).toLowerCase();
        if (base.startsWith('vbaprojectsignature')) signed = true;
        else if (base === 'vbaproject.bin' || (contentTypeOf(types, part) ?? '').includes('macrosheet')) parts.push(part);
    }
    return { present: parts.length > 0, parts, signed, formatAllowsMacros: pkg.format.macroEnabled };
}

function signatureParts(pkg: OoxmlPackage): string[] {
    const parts = pkg.partNames().filter((name) => name.toLowerCase().startsWith('_xmlsignatures/') && !name.toLowerCase().endsWith('.rels'));
    const origin = pkg.relationships('').some((r) => r.type.endsWith('/digital-signature/origin'));
    return origin && parts.length === 0 ? ['_xmlsignatures/'] : parts;
}

function relatedPart(pkg: OoxmlPackage, source: string, typeSuffix: string): string | undefined {
    const rel = pkg.relationships(source).find((r) => !r.external && r.partName !== null && r.type.endsWith(typeSuffix));
    return rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
}

/** Word: whether changes are recorded and which editing restriction is enforced. */
function wordSettings(pkg: OoxmlPackage): { trackRevisions: boolean; restriction: string | null } {
    const part = relatedPart(pkg, pkg.format.mainPart, '/settings');
    if (!part) return { trackRevisions: false, restriction: null };
    const root = pkg.readXml(part).root;
    const track = firstChild(root, 'trackRevisions', W);
    const protection = firstChild(root, 'documentProtection', W);
    const enforcement = protection ? getAttributeNS(protection, W, 'enforcement')?.value : undefined;
    const enforced = enforcement !== undefined && !isOff(enforcement);
    return {
        trackRevisions: Boolean(track) && !isOff(track ? getAttributeNS(track, W, 'val')?.value : undefined),
        restriction: enforced && protection ? (getAttributeNS(protection, W, 'edit')?.value ?? 'readOnly') : null,
    };
}

function hiddenSlides(pkg: OoxmlPackage): number[] {
    const main = pkg.readXml(pkg.format.mainPart).root;
    const ids = firstChild(main, 'sldIdLst', P);
    const rels = new Map(pkg.relationships(pkg.format.mainPart).map((r) => [r.id, r.partName]));
    const out: number[] = [];
    (ids ? childElements(ids, 'sldId', P) : []).forEach((id: XmlElement, index: number) => {
        const part = rels.get(getAttributeNS(id, R, 'id')?.value ?? '');
        const resolved = part ? pkg.resolvePart(part) : undefined;
        if (resolved && isOff(attributeValue(pkg.readXml(resolved).root, 'show'))) out.push(index + 1);
    });
    return out;
}

function modifyPassword(pkg: OoxmlPackage): boolean {
    return Boolean(firstChild(pkg.readXml(pkg.format.mainPart).root, 'modifyVerifier', P));
}

export interface FlagsOptions {
    /** The metadata of the same package, when the caller has read it already. */
    metadata?: OfficeMetadata;
    /** The people scan of the same package, when the caller has made it already. */
    scan?: PeopleScan;
}

const NO_SHEETS: SheetFlags = { hiddenSheets: [], protectedSheets: [], workbookStructureLocked: false, sheetsWithHiddenRows: [], sheetsWithHiddenColumns: [] };

export async function readFlags(pkg: OoxmlPackage, options: FlagsOptions = {}): Promise<OfficeFlags> {
    const family = pkg.format.family;
    const people = options.scan ?? scanPeople(pkg);
    const metadata = options.metadata ?? await readMetadata(pkg, { images: false, scan: people });
    const sheets = family === 'spreadsheet' ? sheetFlags(pkg) : NO_SHEETS;
    const word = family === 'document' ? wordSettings(pkg) : { trackRevisions: false, restriction: null };
    const signatures = signatureParts(pkg);
    const slides = family === 'presentation' ? hiddenSlides(pkg) : [];
    return {
        format: pkg.format.format,
        family,
        template: pkg.format.template,
        macros: macroFacts(pkg),
        signed: signatures.length > 0,
        signatureParts: signatures,
        protection: {
            workbookStructureLocked: sheets.workbookStructureLocked,
            protectedSheets: sheets.protectedSheets,
            documentRestriction: word.restriction,
            presentationModifyPassword: family === 'presentation' && modifyPassword(pkg),
        },
        trackRevisionsOn: word.trackRevisions,
        comments: { present: people.comments > 0, count: people.comments },
        trackedChanges: { present: people.trackedChanges > 0, count: people.trackedChanges },
        hidden: { sheets: sheets.hiddenSheets, slides, sheetsWithHiddenRows: sheets.sheetsWithHiddenRows, sheetsWithHiddenColumns: sheets.sheetsWithHiddenColumns },
        external: externalTargets(pkg, new TextBudget()),
        embedded: embeddedObjects(pkg),
        sensitivityLabels: metadata.labels.map((l) => cleanText(l.name ?? l.id)),
        personalMetadata: holdsPersonalData(metadata.people),
    };
}
