/**
 * A Word document read for inspect and edit: its stories (the body, every header
 * and footer, footnotes and endnotes), their paragraphs with a stable id and the
 * reader's text (../runText.mts), the body tables, the sections with their
 * headers and footers, the styles, and whether track changes is on.
 *
 * Paragraph ids: the paragraph's w14:paraId when it has one that is unique in the
 * document, else "p<n>@<hash>" (n counts the story's paragraphs from 1; header,
 * footer and note stories put their name in front: "header1:p2@<hash>"), where
 * <hash> is the first 8 hex digits of the package hash. An ordinal id is valid
 * only for the exact bytes it was read from, so an id from an older version is
 * refused instead of pointing at the wrong paragraph.
 */
import { OfficeFileError } from '../errors.mts';
import type { OoxmlPackage } from '../package.mts';
import { FieldTracker, readParagraph, type ParagraphText } from '../runText.mts';
import { descendants, getAttributeNS, type XmlDocument, type XmlElement } from '../xmlSpans.mts';
import { readStyles, type WordStyles } from './styles.mts';
import { inFallback, isOn, storyParagraphs, W14_NS, W_NS, wAncestor, wAttr, wChild, WORD_REL } from './wordXml.mts';

export type StoryKind = 'body' | 'header' | 'footer' | 'footnotes' | 'endnotes';

export interface DocxStory {
    kind: StoryKind;
    part: string;
    /** '' for the body, else the part's file name without extension ("header1"). */
    name: string;
    doc: XmlDocument;
    paragraphs: DocxParagraph[];
    /** Field types in this story, one entry per field ("PAGE", "TOC"). */
    fieldTypes: string[];
}

export interface DocxParagraph {
    id: string;
    story: DocxStory;
    el: XmlElement;
    pt: ParagraphText;
    styleId: string | null;
    /** A field that spans paragraphs (a table of contents) is open where the paragraph starts / ends. */
    fieldBefore: boolean;
    fieldAfter: boolean;
}

export interface DocxSection {
    number: number;
    headers: Array<{ type: string; story: string }>;
    footers: Array<{ type: string; story: string }>;
}

export interface DocxModel {
    pkg: OoxmlPackage;
    hash8: string;
    body: DocxStory;
    stories: DocxStory[];
    paragraphs: Map<string, DocxParagraph>;
    byElement: Map<XmlElement, DocxParagraph>;
    styles: WordStyles;
    stylesPart: string | undefined;
    trackRevisions: boolean;
    sections: DocxSection[];
    /** Body tables in document order (nested tables included). */
    tables: XmlElement[];
    commentsPart: string | undefined;
}

const STORY_RELS: ReadonlyArray<[StoryKind, string]> = [
    ['header', WORD_REL.header], ['footer', WORD_REL.footer], ['footnotes', WORD_REL.footnotes], ['endnotes', WORD_REL.endnotes],
];

function unsupported(): OfficeFileError {
    return new OfficeFileError('unsupported_format', 'This Word file is saved in the Strict Open XML format, which cannot be changed here. Save it as a normal Word document (.docx) and try again.', 'strict');
}

function baseName(part: string): string {
    const file = part.slice(part.lastIndexOf('/') + 1);
    const dot = file.lastIndexOf('.');
    return dot > 0 ? file.slice(0, dot) : file;
}

/** A separator or continuation note: Word's own, not text the person wrote. */
function inSpecialNote(p: XmlElement): boolean {
    const note = wAncestor(p, 'footnote') ?? wAncestor(p, 'endnote');
    return Boolean(note && wAttr(note, 'type'));
}

function readStory(pkg: OoxmlPackage, kind: StoryKind, part: string): DocxStory {
    const doc = pkg.readXml(part);
    if (doc.root.uri !== W_NS) throw unsupported();
    const story: DocxStory = { kind, part, name: kind === 'body' ? '' : baseName(part), doc, paragraphs: [], fieldTypes: [] };
    const fields = new FieldTracker();
    for (const el of storyParagraphs(doc.root)) {
        if (inSpecialNote(el)) continue;
        const fieldBefore = fields.inField;
        const pt = readParagraph(el, 'word', fields);
        const style = wChild(wChild(el, 'pPr'), 'pStyle');
        story.paragraphs.push({ id: '', story, el, pt, styleId: style ? wAttr(style, 'val') ?? null : null, fieldBefore, fieldAfter: fields.inField });
    }
    story.fieldTypes = fields.instructions;
    return story;
}

function assignIds(model: Pick<DocxModel, 'stories' | 'hash8' | 'paragraphs' | 'byElement'>): void {
    const counts = new Map<string, number>();
    for (const story of model.stories) {
        for (const p of story.paragraphs) {
            const paraId = getAttributeNS(p.el, W14_NS, 'paraId')?.value;
            if (paraId) counts.set(paraId.toUpperCase(), (counts.get(paraId.toUpperCase()) ?? 0) + 1);
        }
    }
    for (const story of model.stories) {
        story.paragraphs.forEach((p, i) => {
            const paraId = getAttributeNS(p.el, W14_NS, 'paraId')?.value?.toUpperCase();
            const prefix = story.name ? `${story.name}:` : '';
            p.id = paraId && counts.get(paraId) === 1 ? paraId : `${prefix}p${i + 1}@${model.hash8}`;
            model.paragraphs.set(p.id, p);
            model.byElement.set(p.el, p);
        });
    }
}

function readSections(body: XmlElement, storyOf: (relId: string | undefined) => string | undefined): DocxSection[] {
    const sections: DocxSection[] = [];
    for (const sectPr of descendants(body, 'sectPr', W_NS)) {
        if (inFallback(sectPr) || (sectPr.parent?.local !== 'pPr' && sectPr.parent?.local !== 'body')) continue;
        const refs = (local: string): Array<{ type: string; story: string }> => sectPr.children
            .filter((c): c is XmlElement => c.kind === 'element' && c.uri === W_NS && c.local === local)
            .map((ref) => ({ type: wAttr(ref, 'type') ?? 'default', story: storyOf(getAttributeNS(ref, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')?.value) ?? '' }))
            .filter((ref) => ref.story !== '');
        sections.push({ number: sections.length + 1, headers: refs('headerReference'), footers: refs('footerReference') });
    }
    return sections;
}

function trackRevisionsOn(pkg: OoxmlPackage, part: string | undefined): boolean {
    if (!part) return false;
    const root = pkg.readXml(part).root;
    return isOn(wChild(root, 'trackRevisions'));
}

/** Read the document; throws OfficeFileError for a package that is no Word document this module reads. */
export function openDocx(pkg: OoxmlPackage): DocxModel {
    if (pkg.format.family !== 'document') throw new OfficeFileError('unsupported_format', 'This file is not a Word document.', pkg.format.format);
    if (pkg.format.strict) throw unsupported();
    const main = pkg.format.mainPart;
    const rels = pkg.relationships(main).filter((r) => !r.external && r.partName && pkg.hasPart(r.partName));
    const partOf = (type: string): string | undefined => rels.find((r) => r.type === type)?.partName ?? undefined;
    const body = readStory(pkg, 'body', main);
    const stories = [body];
    for (const [kind, type] of STORY_RELS) {
        for (const rel of rels.filter((r) => r.type === type)) stories.push(readStory(pkg, kind, pkg.resolvePart(rel.partName as string) as string));
    }
    const stylesPart = partOf(WORD_REL.styles);
    const model: DocxModel = {
        pkg, hash8: pkg.sourceHash.slice(0, 8), body, stories, paragraphs: new Map(), byElement: new Map(),
        styles: readStyles(pkg, stylesPart), stylesPart, trackRevisions: trackRevisionsOn(pkg, partOf(WORD_REL.settings)),
        sections: [], tables: [...descendants(body.doc.root, 'tbl', W_NS)].filter((t) => !inFallback(t)),
        commentsPart: partOf(WORD_REL.comments),
    };
    const storyByRel = new Map(rels.map((r) => [r.id, stories.find((s) => s.part === pkg.resolvePart(r.partName as string))?.name]));
    model.sections = readSections(body.doc.root, (id) => (id ? storyByRel.get(id) : undefined));
    assignIds(model);
    return model;
}

/** The paragraph with this id, or a sentence saying why there is none. */
export function findParagraph(model: DocxModel, id: unknown): DocxParagraph | string {
    if (typeof id !== 'string' || !id) return 'A paragraphId is needed (from the outline of the document).';
    const found = model.paragraphs.get(id) ?? model.paragraphs.get(id.toUpperCase());
    if (found) return found;
    const at = id.lastIndexOf('@');
    if (at > 0 && id.slice(at + 1) !== model.hash8) return `Paragraph ${id} belongs to another version of this document. Inspect the document again to get the current paragraph ids.`;
    const form = id.includes('@') || id.length === 8 ? '' : ' Paragraphs are named "p:<id>" (or the bare id) as office_inspect and the selection print them, such as "p:1A2B0005" or "p:p3@1a2b3c4d".';
    return `There is no paragraph ${id} in this document. Inspect the document again to get the current paragraph ids.${form}`;
}
