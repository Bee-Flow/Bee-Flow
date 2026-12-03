/**
 * The people an Office file names inside its content: who wrote comments, who
 * made tracked changes, and the people lists Office keeps for them.
 *
 *   Word        w:author on tracked changes and comments, w:initials on comments, w:ed on
 *               editing permissions, the people part (word/people.xml)
 *   Excel       comment authors, the persons part of threaded comments, revision headers,
 *               the user name of the workbook's file sharing
 *   PowerPoint  comment authors (older and newer kind)
 *
 * Parts are found by their content type. Every place that holds a name is
 * returned as a hit with the span of its value, so the same scan serves reading
 * (metadata.mts) and renaming (personalInfo.mts). Parts are read as a stream, so
 * a large document part costs time, not a tree.
 */
import { contentTypeOf } from './contentTypes.mts';
import type { OoxmlPackage } from './package.mts';
import { decodeXmlText, sliceOf, walkXml, type Span, type XmlElement } from './xmlSpans.mts';

export type NameRole =
    | 'comment_author' | 'comment_initials' | 'tracked_author' | 'permission_editor'
    | 'person_name' | 'person_initials' | 'person_user_id' | 'person_provider'
    | 'workbook_user' | 'revision_user';

export interface NameHit {
    part: string;
    role: NameRole;
    /** The decoded value. */
    value: string;
    /** The raw value in the part text (between the quotes of an attribute, or the element content). */
    span: Span;
}

export interface PersonRecord {
    part: string;
    name?: string;
    initials?: string;
    userId?: string;
    providerId?: string;
}

export interface PeopleScan {
    hits: NameHit[];
    /** Word people parts: lists of names and account ids that Word rebuilds when needed. */
    peopleParts: string[];
    persons: PersonRecord[];
    comments: number;
    trackedChanges: number;
    commentParts: string[];
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml';
const X_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const X_PERSONS = 'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments';
const P_MAIN = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const P_AUTHORS = 'http://schemas.microsoft.com/office/powerpoint/2018/8/main';

type Kind =
    | 'word_text' | 'word_people' | 'xlsx_comments' | 'xlsx_persons' | 'xlsx_revisions' | 'workbook'
    | 'pptx_cm_authors' | 'pptx_authors' | 'pptx_comments';

const OX = 'application/vnd.openxmlformats-officedocument.';
const KINDS: ReadonlyMap<string, Kind> = new Map<string, Kind>([
    [`${OX}wordprocessingml.document.main+xml`, 'word_text'],
    [`${OX}wordprocessingml.template.main+xml`, 'word_text'],
    ['application/vnd.ms-word.document.macroEnabled.main+xml', 'word_text'],
    ['application/vnd.ms-word.template.macroEnabledTemplate.main+xml', 'word_text'],
    [`${OX}wordprocessingml.header+xml`, 'word_text'],
    [`${OX}wordprocessingml.footer+xml`, 'word_text'],
    [`${OX}wordprocessingml.footnotes+xml`, 'word_text'],
    [`${OX}wordprocessingml.endnotes+xml`, 'word_text'],
    [`${OX}wordprocessingml.comments+xml`, 'word_text'],
    [`${OX}wordprocessingml.people+xml`, 'word_people'],
    [`${OX}spreadsheetml.comments+xml`, 'xlsx_comments'],
    ['application/vnd.ms-excel.person+xml', 'xlsx_persons'],
    [`${OX}spreadsheetml.revisionHeaders+xml`, 'xlsx_revisions'],
    [`${OX}spreadsheetml.sheet.main+xml`, 'workbook'],
    [`${OX}spreadsheetml.template.main+xml`, 'workbook'],
    ['application/vnd.ms-excel.sheet.macroEnabled.main+xml', 'workbook'],
    ['application/vnd.ms-excel.template.macroEnabled.main+xml', 'workbook'],
    [`${OX}presentationml.commentAuthors+xml`, 'pptx_cm_authors'],
    ['application/vnd.ms-powerpoint.authors+xml', 'pptx_authors'],
    [`${OX}presentationml.comments+xml`, 'pptx_comments'],
    ['application/vnd.ms-powerpoint.comments+xml', 'pptx_comments'],
]);

const COMMENT_CONTENT_TYPES = new Set([
    `${OX}wordprocessingml.comments+xml`, `${OX}spreadsheetml.comments+xml`, 'application/vnd.ms-excel.threadedcomments+xml',
    `${OX}presentationml.comments+xml`, 'application/vnd.ms-powerpoint.comments+xml',
]);

interface Ctx {
    part: string;
    source: string;
    scan: PeopleScan;
}

/** The attribute with this namespace ('' = no prefix) and local name. */
function attrOf(el: XmlElement, uri: string, local: string): { value: string; valueSpan: Span } | undefined {
    return el.attributes.find((a) => a.uri === uri && a.local === local && a.prefix !== 'xmlns');
}

function hit(ctx: Ctx, role: NameRole, value: string, span: Span): void {
    ctx.scan.hits.push({ part: ctx.part, role, value, span });
}

/** Adds a hit for the attribute when the element has it; returns its value. */
function attrHit(ctx: Ctx, el: XmlElement, uri: string, local: string, role: NameRole): string | undefined {
    const attr = attrOf(el, uri, local);
    if (!attr) return undefined;
    hit(ctx, role, attr.value, attr.valueSpan);
    return attr.value;
}

function wordText(ctx: Ctx, el: XmlElement): void {
    if (el.uri !== W) return;
    const comment = el.local === 'comment';
    const author = attrHit(ctx, el, W, 'author', comment ? 'comment_author' : 'tracked_author');
    if (comment) {
        ctx.scan.comments += 1;
        attrHit(ctx, el, W, 'initials', 'comment_initials');
    } else if (author !== undefined) {
        ctx.scan.trackedChanges += 1;
    }
    if (el.local === 'permStart') attrHit(ctx, el, W, 'ed', 'permission_editor');
}

function wordPeople(ctx: Ctx, el: XmlElement): void {
    if (el.uri !== W15) return;
    if (el.local === 'person') {
        const name = attrHit(ctx, el, W15, 'author', 'person_name');
        ctx.scan.persons.push({ part: ctx.part, ...(name !== undefined ? { name } : {}) });
    } else if (el.local === 'presenceInfo') {
        const person = ctx.scan.persons[ctx.scan.persons.length - 1];
        const userId = attrHit(ctx, el, W15, 'userId', 'person_user_id');
        const providerId = attrHit(ctx, el, W15, 'providerId', 'person_provider');
        if (person && userId !== undefined) person.userId = userId;
        if (person && providerId !== undefined) person.providerId = providerId;
    }
}

interface PersonElement {
    uri: string;
    local: string;
    nameAttr: string;
    initialsAttr: string | null;
}

function personList(ctx: Ctx, el: XmlElement, spec: PersonElement): void {
    if (el.uri !== spec.uri || el.local !== spec.local) return;
    const record: PersonRecord = { part: ctx.part };
    const name = attrHit(ctx, el, '', spec.nameAttr, 'person_name');
    if (name !== undefined) record.name = name;
    if (spec.initialsAttr) {
        const initials = attrHit(ctx, el, '', spec.initialsAttr, 'person_initials');
        if (initials !== undefined) record.initials = initials;
    }
    const userId = attrHit(ctx, el, '', 'userId', 'person_user_id');
    if (userId !== undefined) record.userId = userId;
    const providerId = attrHit(ctx, el, '', 'providerId', 'person_provider');
    if (providerId !== undefined) record.providerId = providerId;
    ctx.scan.persons.push(record);
}

function legacyPptAuthor(ctx: Ctx, el: XmlElement): void {
    if (el.uri !== P_MAIN || el.local !== 'cmAuthor') return;
    const name = attrHit(ctx, el, '', 'name', 'comment_author');
    const initials = attrHit(ctx, el, '', 'initials', 'comment_initials');
    ctx.scan.persons.push({ part: ctx.part, ...(name !== undefined ? { name } : {}), ...(initials !== undefined ? { initials } : {}) });
}

type Handlers = { open?: (ctx: Ctx, el: XmlElement) => void; close?: (ctx: Ctx, el: XmlElement) => void };

const HANDLERS: Readonly<Record<Kind, Handlers>> = {
    word_text: { open: wordText },
    word_people: { open: wordPeople },
    xlsx_comments: {
        open: (ctx, el) => { if (el.uri === X_MAIN && el.local === 'comment') ctx.scan.comments += 1; },
        close: (ctx, el) => {
            if (el.uri !== X_MAIN || el.local !== 'author' || el.selfClosing) return;
            hit(ctx, 'comment_author', decodeXmlText(sliceOf(ctx.source, el.inner)), el.inner);
        },
    },
    xlsx_persons: { open: (ctx, el) => personList(ctx, el, { uri: X_PERSONS, local: 'person', nameAttr: 'displayName', initialsAttr: null }) },
    xlsx_revisions: { open: (ctx, el) => { if (el.local === 'header') attrHit(ctx, el, '', 'userName', 'revision_user'); } },
    workbook: { open: (ctx, el) => { if (el.uri === X_MAIN && el.local === 'fileSharing') attrHit(ctx, el, '', 'userName', 'workbook_user'); } },
    pptx_cm_authors: { open: legacyPptAuthor },
    pptx_authors: { open: (ctx, el) => personList(ctx, el, { uri: P_AUTHORS, local: 'author', nameAttr: 'name', initialsAttr: 'initials' }) },
    pptx_comments: { open: (ctx, el) => { if (el.local === 'cm') ctx.scan.comments += 1; } },
};

/** Every name the package's content holds, with where each sits. */
export function scanPeople(pkg: OoxmlPackage): PeopleScan {
    const scan: PeopleScan = { hits: [], peopleParts: [], persons: [], comments: 0, trackedChanges: 0, commentParts: [] };
    const types = pkg.contentTypes();
    for (const part of pkg.partNames()) {
        const type = contentTypeOf(types, part);
        const kind = type ? KINDS.get(type) : undefined;
        if (type && COMMENT_CONTENT_TYPES.has(type)) scan.commentParts.push(part);
        if (!kind) continue;
        if (kind === 'word_people') scan.peopleParts.push(part);
        if (kind === 'workbook' && part !== pkg.format.mainPart) continue;
        const source = pkg.readText(part);
        const ctx: Ctx = { part, source, scan };
        const { open, close } = HANDLERS[kind];
        walkXml(source, {
            open: open ? (el) => open(ctx, el) : undefined,
            close: close ? (el) => close(ctx, el) : undefined,
        }, { partName: part });
    }
    return scan;
}
