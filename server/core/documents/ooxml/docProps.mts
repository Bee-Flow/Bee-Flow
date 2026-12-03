/**
 * The document property parts of an Office package, found through the package's
 * own relationships (never by a fixed name) and read as plain data.
 *
 *   core    docProps/core.xml    title, subject, creator, last modified by, dates, keywords ...
 *   app     docProps/app.xml     application, company, manager, template, page and word counts ...
 *   custom  docProps/custom.xml  named values, among them sensitivity labels (MSIP_Label_*)
 *   the classification label part (docMetadata/LabelInfo.xml), when the package has one
 *
 * Elements are matched by namespace and local name, so any prefix works. A
 * property part that is missing is simply not there; one that is damaged raises
 * the typed error of the package engine.
 */
import type { OoxmlPackage } from './package.mts';
import { toCount, type TextBudget } from './metaText.mts';
import { childElements, descendants, textContent, type XmlElement } from './xmlSpans.mts';

export const NS = Object.freeze({
    dc: 'http://purl.org/dc/elements/1.1/',
    dcterms: 'http://purl.org/dc/terms/',
    cp: 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties',
    app: 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties',
    custom: 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties',
    vt: 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes',
});

export type PropsKind = 'core' | 'app' | 'custom';

/** How an element of a property part is named: its namespace, local name and the prefix to write when one is added. */
export interface FieldSpec {
    uri: string;
    local: string;
    prefix: string;
}

export const CORE_FIELDS = Object.freeze({
    title: { uri: NS.dc, local: 'title', prefix: 'dc' },
    subject: { uri: NS.dc, local: 'subject', prefix: 'dc' },
    creator: { uri: NS.dc, local: 'creator', prefix: 'dc' },
    description: { uri: NS.dc, local: 'description', prefix: 'dc' },
    language: { uri: NS.dc, local: 'language', prefix: 'dc' },
    keywords: { uri: NS.cp, local: 'keywords', prefix: 'cp' },
    lastModifiedBy: { uri: NS.cp, local: 'lastModifiedBy', prefix: 'cp' },
    revision: { uri: NS.cp, local: 'revision', prefix: 'cp' },
    lastPrinted: { uri: NS.cp, local: 'lastPrinted', prefix: 'cp' },
    category: { uri: NS.cp, local: 'category', prefix: 'cp' },
    contentStatus: { uri: NS.cp, local: 'contentStatus', prefix: 'cp' },
    created: { uri: NS.dcterms, local: 'created', prefix: 'dcterms' },
    modified: { uri: NS.dcterms, local: 'modified', prefix: 'dcterms' },
} satisfies Record<string, FieldSpec>);

const APP_NAMES = [
    'Application', 'AppVersion', 'Company', 'Manager', 'Template', 'TotalTime', 'Pages', 'Words', 'Characters',
    'Paragraphs', 'Lines', 'Slides', 'Notes', 'HiddenSlides', 'HyperlinkBase',
] as const;

export const APP_FIELDS: Readonly<Record<(typeof APP_NAMES)[number], FieldSpec>> = Object.freeze(
    Object.fromEntries(APP_NAMES.map((name) => [name, { uri: NS.app, local: name, prefix: '' }])) as Record<(typeof APP_NAMES)[number], FieldSpec>,
);

export type CoreField = keyof typeof CORE_FIELDS;
export type AppField = keyof typeof APP_FIELDS;

/** The part a property relationship of the package points to; null when the package has none (or its target is missing). */
export function findPropsPart(pkg: OoxmlPackage, kind: PropsKind): string | null {
    const suffix = kind === 'core' ? '/core-properties' : kind === 'app' ? '/extended-properties' : '/custom-properties';
    for (const rel of pkg.relationships('')) {
        if (rel.external || rel.partName === null || !rel.type.endsWith(suffix)) continue;
        const part = pkg.resolvePart(rel.partName);
        if (part) return part;
    }
    return null;
}

/** The element of `root` that `spec` names (the first, when there are several). */
export function fieldElement(root: XmlElement, spec: FieldSpec): XmlElement | undefined {
    return childElements(root, spec.local, spec.uri)[0];
}

function readFields(pkg: OoxmlPackage, part: string | null, specs: Readonly<Record<string, FieldSpec>>, budget: TextBudget): Record<string, string> {
    const out: Record<string, string> = {};
    if (!part) return out;
    const root = pkg.readXml(part).root;
    for (const [key, spec] of Object.entries(specs)) {
        const el = fieldElement(root, spec);
        const value = el ? textContent(el) : '';
        if (value.trim() !== '') out[key] = budget.text(value);
    }
    return out;
}

export interface CoreProperties {
    title?: string;
    subject?: string;
    creator?: string;
    description?: string;
    language?: string;
    keywords?: string;
    lastModifiedBy?: string;
    revision?: string;
    lastPrinted?: string;
    category?: string;
    contentStatus?: string;
    created?: string;
    modified?: string;
}

export function readCore(pkg: OoxmlPackage, budget: TextBudget): CoreProperties {
    return readFields(pkg, findPropsPart(pkg, 'core'), CORE_FIELDS, budget) as CoreProperties;
}

export interface AppProperties {
    application?: string;
    appVersion?: string;
    company?: string;
    manager?: string;
    template?: string;
    hyperlinkBase?: string;
    totalTimeMinutes?: number;
    pages?: number;
    words?: number;
    characters?: number;
    paragraphs?: number;
    lines?: number;
    slides?: number;
    notes?: number;
    hiddenSlides?: number;
    titlesOfParts?: string[];
}

const APP_TEXT: ReadonlyArray<[AppField, keyof AppProperties]> = [
    ['Application', 'application'], ['AppVersion', 'appVersion'], ['Company', 'company'], ['Manager', 'manager'],
    ['Template', 'template'], ['HyperlinkBase', 'hyperlinkBase'],
];
const APP_COUNTS: ReadonlyArray<[AppField, keyof AppProperties]> = [
    ['TotalTime', 'totalTimeMinutes'], ['Pages', 'pages'], ['Words', 'words'], ['Characters', 'characters'],
    ['Paragraphs', 'paragraphs'], ['Lines', 'lines'], ['Slides', 'slides'], ['Notes', 'notes'], ['HiddenSlides', 'hiddenSlides'],
];

function titlesOfParts(root: XmlElement, budget: TextBudget): string[] | undefined {
    const titles = childElements(root, 'TitlesOfParts', NS.app)[0];
    if (!titles) return undefined;
    const out: string[] = [];
    for (const item of descendants(titles, 'lpstr', NS.vt)) {
        if (!budget.item('titles')) break;
        out.push(budget.text(textContent(item)));
    }
    return out;
}

export function readApp(pkg: OoxmlPackage, budget: TextBudget): AppProperties {
    const part = findPropsPart(pkg, 'app');
    if (!part) return {};
    const root = pkg.readXml(part).root;
    const raw = readFields(pkg, part, APP_FIELDS, budget);
    const out: AppProperties = {};
    for (const [from, to] of APP_TEXT) if (raw[from] !== undefined) (out as Record<string, unknown>)[to] = raw[from];
    for (const [from, to] of APP_COUNTS) {
        const n = toCount(raw[from]);
        if (n !== undefined) (out as Record<string, unknown>)[to] = n;
    }
    const titles = titlesOfParts(root, budget);
    if (titles) out.titlesOfParts = titles;
    return out;
}

export interface CustomProperty {
    name: string;
    /** The value type as the file names it ("lpwstr", "i4", "bool", "filetime" ...). */
    type: string;
    value: string;
}

export interface SensitivityLabel {
    /** The label's identifier (a GUID). */
    id: string;
    /** Where the label is recorded: custom properties ("custom") or the classification label part ("labelInfo"). */
    source: 'custom' | 'labelInfo';
    name?: string;
    enabled?: string;
    setDate?: string;
    method?: string;
    siteId?: string;
    /** Custom properties that make up the label (1 for the classification label part). */
    properties: number;
}

export interface CustomProperties {
    properties: CustomProperty[];
    labels: SensitivityLabel[];
    /** Custom properties in the part, labels included. */
    total: number;
}

const LABEL_PREFIX = 'MSIP_Label_';
const LABEL_FIELDS: Readonly<Record<string, keyof SensitivityLabel>> = {
    Name: 'name', Enabled: 'enabled', SetDate: 'setDate', Method: 'method', SiteId: 'siteId',
};

/** True for a custom property that belongs to a sensitivity label. */
export function isLabelProperty(name: string): boolean {
    return name.startsWith(LABEL_PREFIX) && name.indexOf('_', LABEL_PREFIX.length) > 0;
}

/** The label id and field of a label property name ("MSIP_Label_<id>_Name"). */
export function splitLabelName(name: string): { id: string; field: string } {
    const rest = name.slice(LABEL_PREFIX.length);
    const at = rest.indexOf('_');
    return { id: rest.slice(0, at), field: rest.slice(at + 1) };
}

function propertyType(el: XmlElement): string {
    return childElements(el)[0]?.local ?? '';
}

function addToLabel(labels: Map<string, SensitivityLabel>, name: string, value: string): void {
    const { id, field } = splitLabelName(name);
    const label = labels.get(id) ?? { id, source: 'custom' as const, properties: 0 };
    labels.set(id, label);
    label.properties += 1;
    const key = LABEL_FIELDS[field];
    if (key) (label as unknown as Record<string, unknown>)[key] = value;
}

export function readCustom(pkg: OoxmlPackage, budget: TextBudget): CustomProperties {
    const part = findPropsPart(pkg, 'custom');
    const out: CustomProperties = { properties: [], labels: [], total: 0 };
    if (!part) return out;
    const labels = new Map<string, SensitivityLabel>();
    for (const el of childElements(pkg.readXml(part).root, 'property', NS.custom)) {
        out.total += 1;
        const name = el.attributes.find((a) => a.name === 'name')?.value ?? '';
        const value = textContent(el);
        if (isLabelProperty(name)) {
            addToLabel(labels, name, budget.text(value));
        } else if (budget.item('custom')) {
            out.properties.push({ name: budget.text(name), type: propertyType(el), value: budget.text(value) });
        }
    }
    out.labels = [...labels.values()];
    return out;
}

/** The labels of the classification label part (docMetadata/LabelInfo.xml), found through the package relationships. */
export function readLabelInfo(pkg: OoxmlPackage, budget: TextBudget): SensitivityLabel[] {
    const rel = pkg.relationships('').find((r) => !r.external && r.partName !== null && r.type.endsWith('/classificationlabels'));
    const part = rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
    if (!part) return [];
    const out: SensitivityLabel[] = [];
    for (const el of childElements(pkg.readXml(part).root, 'label')) {
        if (!budget.item('labels')) break;
        const attr = (name: string): string | undefined => el.attributes.find((a) => a.name === name)?.value;
        const label: SensitivityLabel = { id: budget.text(attr('id') ?? ''), source: 'labelInfo', properties: 1 };
        const enabled = attr('enabled');
        if (enabled !== undefined) label.enabled = enabled;
        const method = attr('method');
        if (method !== undefined) label.method = budget.text(method);
        const siteId = attr('siteId');
        if (siteId !== undefined) label.siteId = budget.text(siteId);
        out.push(label);
    }
    return out;
}
