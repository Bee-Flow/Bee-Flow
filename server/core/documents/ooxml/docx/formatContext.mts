/**
 * What every Word operation of one edit shares (./edit.mts): the document as read before the edit,
 * the plan the operations write into, the style sheet (parsed once, so every patch of styles.xml
 * shares its tree), the pictures being added, and a log of what changed for the review after the
 * edit (./editReview.mts).
 *
 * Also the patches every formatting operation writes through:
 *   paragraphProps(ctx, p, i)        the w:pPr of a paragraph (created first in it when missing)
 *   runProps(ctx, story, run, i)     the w:rPr of a run (created first in it when missing)
 */
import type { ElementPatch } from '../elementPatch.mts';
import type { OfficeFormatLimits } from '../limits.mts';
import type { MediaPlanner } from '../pptx/media.mts';
import type { XmlDocument, XmlElement } from '../xmlSpans.mts';
import type { EditPlan } from './editPlan.mts';
import type { DocxModel, DocxParagraph, DocxStory } from './model.mts';
import type { StyleSheet } from './styleSheet.mts';
import { wChild } from './wordXml.mts';

export interface WordChanges {
    /** Paragraphs whose look or style changed. */
    paragraphs: Set<DocxParagraph>;
    /** Styles whose definition changed (or that were added). */
    styles: Set<string>;
    /** 1-based body tables that changed. */
    tables: Set<number>;
    /** 1-based sections whose page setup changed. */
    sections: Set<number>;
    /** Refs added (a picture's paragraph id is not known before the file is read again). */
    notes: string[];
    /** The edit removed direct formatting (the review reports the density after it). */
    cleared: boolean;
}

export interface WordEditContext {
    model: DocxModel;
    plan: EditPlan;
    /** A heading's text or style changed (a table of contents shows the old one until updated). */
    headings: boolean;
    sheet: StyleSheet;
    media: MediaPlanner;
    limits: OfficeFormatLimits;
    changes: WordChanges;
    /** Parts other than the stories and styles (the theme), parsed once per edit. */
    docs: Map<string, XmlDocument>;
    /** Next free wp:docPr id (pictures are numbered across the whole document). */
    nextPictureId: number | undefined;
    /** Table styles this edit adds to styles.xml, by id. */
    addedStyles: Set<string>;
}

export function newWordChanges(): WordChanges {
    return { paragraphs: new Set(), styles: new Set(), tables: new Set(), sections: new Set(), notes: [], cleared: false };
}

/** What an operation answers: a summary (with the refs it touched) or a refusal. */
export type WordOpResult = string | { summary: string; refs?: string[] } | { error: string };
export type WordOpHandler = (ctx: WordEditContext, op: Record<string, unknown>, i: number) => WordOpResult;

/** A part's tree, parsed once per edit. */
export function docOf(ctx: WordEditContext, part: string): XmlDocument {
    const known = ctx.docs.get(part);
    if (known) return known;
    const doc = ctx.model.pkg.readXml(part);
    ctx.docs.set(part, doc);
    return doc;
}

const at = (story: DocxStory): { part: string; source: string } => ({ part: story.part, source: story.doc.source });

/** The patch of a paragraph's w:pPr; null after a conflict. */
export function paragraphProps(ctx: WordEditContext, p: DocxParagraph, i: number): ElementPatch | null {
    const label = `paragraph ${p.id}`;
    const pPr = wChild(p.el, 'pPr');
    return pPr ? ctx.plan.patch(at(p.story), pPr, { label }) : ctx.plan.ensure(at(p.story), p.el, 'w:pPr', i, { label });
}

/** The patch of a run's w:rPr; null after a conflict. */
export function runProps(ctx: WordEditContext, story: DocxStory, run: XmlElement, i: number, label: string): ElementPatch | null {
    const rPr = wChild(run, 'rPr');
    return rPr ? ctx.plan.patch(at(story), rPr, { label }) : ctx.plan.ensure(at(story), run, 'w:rPr', i, { label });
}

/** "7 paragraphs", "1 table". */
export function count(n: number, noun: string): string {
    return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
