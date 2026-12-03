/**
 * What an Office file says about itself and about the people behind it, as plain
 * data. Nothing in the package is changed, run or fetched.
 *
 *   readMetadata(pkg, { images?, coordinates? })   an OfficeMetadata
 *
 * The result is split so a caller can show only what it needs:
 *   document  not personal: title, subject, dates, application, page and word counts ...
 *   people    names and accounts: creator, last modified by, company, manager, the template
 *             path, and everyone who wrote a comment or made a tracked change
 *   custom    the custom properties (values can hold anything, so treat them as personal)
 *   labels    sensitivity labels
 *   images    pictures inside the file that carry metadata (camera, date, whether a position is recorded)
 *
 * Sources: docProps/core.xml, docProps/app.xml and docProps/custom.xml (found through the
 * package relationships), the people recorded in the content (./peopleScan.mts) and the
 * metadata blocks of embedded JPEG, PNG and TIFF files (core/media/exifFacts.mts).
 * Lists are capped by OFFICE_INSPECT_MAX_ROWS and text by OFFICE_INSPECT_MAX_CHARS;
 * `truncated` says when something was left out.
 */
import { readImageFacts } from '../../media/exifFacts.mts';
import { contentTypeOf } from './contentTypes.mts';
import {
    readApp, readCore, readCustom, readLabelInfo,
    type AppProperties, type CoreProperties, type CustomProperty, type SensitivityLabel,
} from './docProps.mts';
import { TextBudget } from './metaText.mts';
import type { OfficeFormat, OoxmlPackage } from './package.mts';
import { scanPeople, type NameHit, type NameRole, type PeopleScan } from './peopleScan.mts';

export interface DocumentFacts extends Omit<AppProperties, 'company' | 'manager' | 'template'>,
    Omit<CoreProperties, 'creator' | 'lastModifiedBy'> {}

export interface NamedCount {
    name: string;
    /** How many places in the file carry this name. */
    count: number;
}

export interface PersonAccount {
    name?: string;
    initials?: string;
    userId?: string;
    providerId?: string;
}

export interface PeopleFacts {
    creator?: string;
    lastModifiedBy?: string;
    company?: string;
    manager?: string;
    /** Path or address of the template the file was made from (can hold a user name). */
    template?: string;
    commentAuthors: NamedCount[];
    commentInitials: string[];
    trackedChangeAuthors: NamedCount[];
    /** Other names: the workbook's file-sharing user, editors named in permissions, revision log users. */
    otherNames: Array<NamedCount & { role: NameRole }>;
    /** The people lists Office keeps (accounts behind comments and changes). */
    accounts: PersonAccount[];
}

export interface ImageMetadata {
    part: string;
    format: string;
    width: number;
    height: number;
    hasExif: boolean;
    hasXmp: boolean;
    hasIptc: boolean;
    make?: string;
    model?: string;
    software?: string;
    artist?: string;
    capturedAt?: string;
    gpsPresent: boolean;
    latitude?: number;
    longitude?: number;
}

export interface OfficeMetadata {
    format: OfficeFormat;
    document: DocumentFacts;
    people: PeopleFacts;
    custom: { properties: CustomProperty[]; total: number };
    labels: SensitivityLabel[];
    images: { total: number; withMetadata: ImageMetadata[] };
    /** True when a list or a text was cut to the caps. */
    truncated: boolean;
}

export interface MetadataOptions {
    /** Read the metadata of embedded images (default true). */
    images?: boolean;
    /** Include the coordinates of images that record a position (default false: only that one does). */
    coordinates?: boolean;
    /** The people scan of the same package, when the caller has made it already. */
    scan?: PeopleScan;
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/tiff']);

function countByName(hits: NameHit[], role: NameRole, budget: TextBudget, list: string): NamedCount[] {
    const counts = new Map<string, number>();
    for (const h of hits) if (h.role === role && h.value !== '') counts.set(h.value, (counts.get(h.value) ?? 0) + 1);
    const out: NamedCount[] = [];
    for (const [name, count] of counts) {
        if (!budget.item(list)) break;
        out.push({ name: budget.text(name), count });
    }
    return out;
}

function otherNames(hits: NameHit[], budget: TextBudget): PeopleFacts['otherNames'] {
    const roles: NameRole[] = ['workbook_user', 'permission_editor', 'revision_user'];
    return roles.flatMap((role) => countByName(hits, role, budget, 'otherNames').map((n) => ({ ...n, role })));
}

function distinctInitials(hits: NameHit[], budget: TextBudget): string[] {
    const set = new Set(hits.filter((h) => h.role === 'comment_initials' && h.value !== '').map((h) => h.value));
    return [...set].filter(() => budget.item('initials')).map((v) => budget.text(v));
}

function accountsOf(persons: ReturnType<typeof scanPeople>['persons'], budget: TextBudget): PersonAccount[] {
    const out: PersonAccount[] = [];
    for (const p of persons) {
        if (!budget.item('accounts')) break;
        const account: PersonAccount = {};
        if (p.name !== undefined) account.name = budget.text(p.name);
        if (p.initials !== undefined) account.initials = budget.text(p.initials);
        if (p.userId !== undefined) account.userId = budget.text(p.userId);
        if (p.providerId !== undefined) account.providerId = budget.text(p.providerId);
        out.push(account);
    }
    return out;
}

function splitProps(core: CoreProperties, app: AppProperties): { document: DocumentFacts; named: Pick<PeopleFacts, 'creator' | 'lastModifiedBy' | 'company' | 'manager' | 'template'> } {
    const { creator, lastModifiedBy, ...coreRest } = core;
    const { company, manager, template, ...appRest } = app;
    const named: Pick<PeopleFacts, 'creator' | 'lastModifiedBy' | 'company' | 'manager' | 'template'> = {};
    if (creator !== undefined) named.creator = creator;
    if (lastModifiedBy !== undefined) named.lastModifiedBy = lastModifiedBy;
    if (company !== undefined) named.company = company;
    if (manager !== undefined) named.manager = manager;
    if (template !== undefined) named.template = template;
    return { document: { ...coreRest, ...appRest }, named };
}

async function imageMetadata(pkg: OoxmlPackage, options: MetadataOptions, budget: TextBudget): Promise<OfficeMetadata['images']> {
    const out: OfficeMetadata['images'] = { total: 0, withMetadata: [] };
    if (options.images === false) return out;
    const types = pkg.contentTypes();
    for (const part of pkg.partNames()) {
        if (!IMAGE_TYPES.has(contentTypeOf(types, part) ?? '')) continue;
        out.total += 1;
        if (!budget.item('images')) continue;
        const facts = await readImageFacts(await pkg.readBytes(part), { coordinates: options.coordinates === true });
        if (!facts || !(facts.hasExif || facts.hasXmp || facts.hasIptc)) continue;
        const item: ImageMetadata = {
            part, format: facts.format, width: facts.width, height: facts.height, hasExif: facts.hasExif, hasXmp: facts.hasXmp,
            hasIptc: facts.hasIptc, gpsPresent: facts.gps.present,
        };
        for (const key of ['make', 'model', 'software', 'artist', 'capturedAt'] as const) {
            if (facts[key] !== undefined) item[key] = budget.text(facts[key] as string);
        }
        if (facts.gps.latitude !== undefined) item.latitude = facts.gps.latitude;
        if (facts.gps.longitude !== undefined) item.longitude = facts.gps.longitude;
        out.withMetadata.push(item);
    }
    return out;
}

/** True when the people part of a result names anyone or anything personal. */
export function holdsPersonalData(people: PeopleFacts): boolean {
    return Boolean(
        people.creator || people.lastModifiedBy || people.company || people.manager || people.template
        || people.commentAuthors.length || people.trackedChangeAuthors.length || people.otherNames.length || people.accounts.length,
    );
}

export async function readMetadata(pkg: OoxmlPackage, options: MetadataOptions = {}): Promise<OfficeMetadata> {
    // One budget per section, so a very long custom property cannot use up the room of the people list.
    const [docBudget, customBudget, peopleBudget, imageBudget] = [new TextBudget(), new TextBudget(), new TextBudget(), new TextBudget()];
    const { document, named } = splitProps(readCore(pkg, docBudget), readApp(pkg, docBudget));
    const custom = readCustom(pkg, customBudget);
    const scan = options.scan ?? scanPeople(pkg);
    const people: PeopleFacts = {
        ...named,
        commentAuthors: countByName(scan.hits, 'comment_author', peopleBudget, 'commentAuthors'),
        commentInitials: distinctInitials(scan.hits, peopleBudget),
        trackedChangeAuthors: countByName(scan.hits, 'tracked_author', peopleBudget, 'trackedChangeAuthors'),
        otherNames: otherNames(scan.hits, peopleBudget),
        accounts: accountsOf(scan.persons, peopleBudget),
    };
    const labels = [...custom.labels, ...readLabelInfo(pkg, customBudget)];
    const images = await imageMetadata(pkg, options, imageBudget);
    return {
        format: pkg.format.format,
        document,
        people,
        custom: { properties: custom.properties, total: custom.total },
        labels,
        images,
        truncated: [docBudget, customBudget, peopleBudget, imageBudget].some((b) => b.truncated),
    };
}
