/**
 * Relationships of an Office package: the "_rels/*.rels" parts that link a part to
 * the parts it uses (a workbook to its sheets, a slide to its images).
 *
 *   relsPartFor(source)                   "xl/workbook.xml" -> "xl/_rels/workbook.xml.rels"; '' (the
 *                                         package itself) -> "_rels/.rels"
 *   sourcePartOf(relsPart)                the inverse; null for a name that is no rels part
 *   resolveTarget(source, target)         a relative or absolute internal target as a part name,
 *                                         dot segments resolved; throws 'unsafe_relationship' for a
 *                                         target that leaves the package or is no plain part name
 *   relativeTarget(source, part)          the target to write for a link from `source` to `part`
 *   parseRelationships(text, source)      every Relationship with its element (spans)
 *   readRelationships(host, source)       the same, read from the package ([] without a rels part)
 *   addRelationship(host, source, rel)    a new Relationship with a fresh id; the rels part is
 *                                         created when missing; returns the id
 *   removeRelationship(host, source, id)  true when one was removed
 *   relationshipsTo(host, part)           every internal relationship in the package that targets `part`
 *
 * A relationship with TargetMode="External" points outside the package (a web
 * address, a file share, another workbook). It is reported with external: true
 * and partName null, and NOTHING here or anywhere in this engine fetches,
 * opens or resolves it: an external target can leak credentials (NTLM) or reach
 * internal hosts. targetPartOf refuses it.
 */
import { officeError, type OfficeFileError } from './errors.mts';
import { folderOf, partKey, partNameProblem } from './partNames.mts';
import {
    applySplices, attributeValue, childElements, escapeAttribute, insertChild, parseXml, removeNode,
    type XmlElement,
} from './xmlSpans.mts';

export const RELATIONSHIPS_CONTENT_TYPE = 'application/vnd.openxmlformats-package.relationships+xml';
export const RELATIONSHIPS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** Relationship types the format modules look up (transitional spelling). */
export const REL_TYPES = Object.freeze({
    officeDocument: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
    coreProperties: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
    extendedProperties: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
    customProperties: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties',
    digitalSignatureOrigin: 'http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin',
    vbaProject: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject',
    image: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
    hyperlink: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
});

/** The strict-conformance spelling of the officeDocument relationship type. */
export const STRICT_OFFICE_DOCUMENT = 'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument';

export interface Relationship {
    id: string;
    type: string;
    /** As written in the rels part. */
    target: string;
    external: boolean;
    /** The resolved part name for an internal target; null for an external one. */
    partName: string | null;
    /** The source part ('' for the package). */
    source: string;
    /** The <Relationship> element, for splices on the rels part. */
    element: XmlElement;
}

/** What the relationship functions need of a package (OoxmlPackage implements it). */
export interface RelsHost {
    resolvePart(name: string): string | undefined;
    partNames(): string[];
    readText(name: string): string;
    replaceText(name: string, text: string): void;
    addPart(name: string, data: string | Buffer, options: { contentType: string }): unknown;
}

export interface NewRelationship {
    type: string;
    /** A part name (resolved to a relative target) for an internal link, the address as given for an external one. */
    target: string;
    targetMode?: 'Internal' | 'External';
    /** A fixed id; a fresh "rIdN" when left out. */
    id?: string;
}

export function relsPartFor(source: string): string {
    if (source === '') return '_rels/.rels';
    const folder = folderOf(source);
    const file = source.slice(folder ? folder.length + 1 : 0);
    return `${folder ? `${folder}/` : ''}_rels/${file}.rels`;
}

export function sourcePartOf(relsPart: string): string | null {
    if (!relsPart.toLowerCase().endsWith('.rels')) return null;
    const folder = folderOf(relsPart);
    const segments = folder.split('/');
    if (segments[segments.length - 1]?.toLowerCase() !== '_rels') return null;
    const file = relsPart.slice(folder.length + 1, -'.rels'.length);
    const parent = segments.slice(0, -1).join('/');
    if (file === '') return parent === '' ? '' : null;
    return parent ? `${parent}/${file}` : file;
}

function unsafe(detail: string): OfficeFileError {
    return officeError('unsafe_relationship', detail);
}

function hasScheme(target: string): boolean {
    const colon = target.indexOf(':');
    if (colon < 0) return false;
    const slash = target.indexOf('/');
    return slash < 0 || colon < slash;
}

function checkTargetText(target: string): void {
    if (!target) throw unsafe('empty target');
    if (target.startsWith('//') || hasScheme(target)) throw unsafe('target names another location');
    if (target.includes('\\') || target.includes('?') || target.includes('#')) throw unsafe('target is not a plain part name');
}

/** The part an internal target names, seen from `source`. */
export function resolveTarget(source: string, target: string): string {
    checkTargetText(target);
    const base = target.startsWith('/') ? [] : folderOf(source).split('/').filter(Boolean);
    const out = [...base];
    for (const segment of (target.startsWith('/') ? target.slice(1) : target).split('/')) {
        if (segment === '.') continue;
        if (segment === '..') {
            if (!out.length) throw unsafe('target leaves the package');
            out.pop();
            continue;
        }
        out.push(segment);
    }
    const name = out.join('/');
    if (partNameProblem(name)) throw unsafe('target is not a valid part name');
    return name;
}

/** The relative target from `source` to `part` (both part names). */
export function relativeTarget(source: string, part: string): string {
    const from = folderOf(source).split('/').filter(Boolean);
    const to = part.split('/');
    let common = 0;
    while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1;
    return [...from.slice(common).map(() => '..'), ...to.slice(common)].join('/');
}

function relationshipsRoot(text: string, relsPart: string): { source: string; root: XmlElement } {
    const doc = parseXml(text, { partName: relsPart });
    if (doc.root.local !== 'Relationships') throw officeError('malformed_xml', `${relsPart}: root is not <Relationships>`);
    return { source: doc.source, root: doc.root };
}

function toRelationship(el: XmlElement, source: string): Relationship {
    const target = attributeValue(el, 'Target') ?? '';
    const external = attributeValue(el, 'TargetMode') === 'External';
    return {
        id: attributeValue(el, 'Id') ?? '',
        type: attributeValue(el, 'Type') ?? '',
        target,
        external,
        partName: external ? null : resolveTarget(source, target),
        source,
        element: el,
    };
}

export function parseRelationships(text: string, source: string): Relationship[] {
    const { root } = relationshipsRoot(text, relsPartFor(source));
    return childElements(root, 'Relationship').map((el) => toRelationship(el, source));
}

export function readRelationships(host: RelsHost, source: string): Relationship[] {
    const relsPart = host.resolvePart(relsPartFor(source));
    return relsPart ? parseRelationships(host.readText(relsPart), source) : [];
}

/** The part an internal relationship targets; refuses an external one. */
export function targetPartOf(rel: Relationship): string {
    if (rel.external || rel.partName === null) throw unsafe('external relationship');
    return rel.partName;
}

/** "rId<n>" one above the highest numbered id in use. */
export function freshRelationshipId(existing: Iterable<string>): string {
    const taken = new Set(existing);
    let highest = 0;
    for (const id of taken) {
        const n = id.startsWith('rId') ? Number(id.slice(3)) : Number.NaN;
        if (Number.isSafeInteger(n) && n > highest) highest = n;
    }
    let next = highest + 1;
    while (taken.has(`rId${next}`)) next += 1;
    return `rId${next}`;
}

function relationshipXml(root: XmlElement | null, id: string, rel: NewRelationship, target: string): string {
    const tag = root?.prefix ? `${root.prefix}:Relationship` : 'Relationship';
    const mode = rel.targetMode === 'External' ? ' TargetMode="External"' : '';
    return `<${tag} Id="${escapeAttribute(id)}" Type="${escapeAttribute(rel.type)}" Target="${escapeAttribute(target)}"${mode}/>`;
}

function emptyRels(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${RELATIONSHIPS_NS}"></Relationships>`;
}

export function addRelationship(host: RelsHost, source: string, rel: NewRelationship): string {
    const name = relsPartFor(source);
    const existingPart = host.resolvePart(name);
    const text = existingPart ? host.readText(existingPart) : emptyRels();
    const { source: xml, root } = relationshipsRoot(text, name);
    const ids = childElements(root, 'Relationship').map((el) => attributeValue(el, 'Id') ?? '');
    const id = rel.id ?? freshRelationshipId(ids);
    if (ids.includes(id)) throw officeError('part_exists', `relationship id ${id} in ${name}`);
    const target = rel.targetMode === 'External' ? rel.target : relativeTarget(source, resolveTarget('', rel.target));
    const next = applySplices(xml, [insertChild(xml, root, relationshipXml(root, id, rel, target), 'end')]);
    if (existingPart) host.replaceText(existingPart, next);
    else host.addPart(name, next, { contentType: RELATIONSHIPS_CONTENT_TYPE });
    return id;
}

export function removeRelationship(host: RelsHost, source: string, id: string): boolean {
    const relsPart = host.resolvePart(relsPartFor(source));
    if (!relsPart) return false;
    const { source: xml, root } = relationshipsRoot(host.readText(relsPart), relsPart);
    const el = childElements(root, 'Relationship').find((r) => attributeValue(r, 'Id') === id);
    if (!el) return false;
    host.replaceText(relsPart, applySplices(xml, [removeNode(el)]));
    return true;
}

/** Every internal relationship in the package whose target is `part`. */
export function relationshipsTo(host: RelsHost, part: string): Relationship[] {
    const key = partKey(part);
    const out: Relationship[] = [];
    for (const name of host.partNames()) {
        const source = sourcePartOf(name);
        if (source === null) continue;
        for (const rel of parseRelationships(host.readText(name), source)) {
            if (rel.partName !== null && partKey(rel.partName) === key) out.push(rel);
        }
    }
    return out;
}
