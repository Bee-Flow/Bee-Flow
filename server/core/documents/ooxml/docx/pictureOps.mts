/**
 * Pictures in a Word document (docx.edit). The image comes as plain data from the tool layer
 * (../pptx/media.mts ImageData); one word/media part is stored per distinct picture, and each part
 * that shows it (the document, a header) gets its own relationship.
 *
 *   insert_picture    a new paragraph holding an inline picture (w:drawing/wp:inline/pic:pic), after
 *                     a paragraph or first in the first section's default page header; a section
 *                     without any header gets a new header part. Width: as asked, else the
 *                     picture's own size at 96 dpi, never wider than the text.
 *   replace_picture   pic:blipFill/a:blip pointed at the new picture (written fresh, so an older effect
 *                     does not stay over it) with a:srcRect cropping it to the frame (wp:extent is
 *                     kept); fit-frame instead changes the frame's height to the picture's proportions
 */
import { cropToFill, writeCrop } from '../pptx/drawingXml.mts';
import { imageOf, type ImageData } from '../pptx/media.mts';
import { prefixOf } from '../runText.mts';
import { attributeValue, descendants, escapeAttribute, firstChild, insertAt, prefixFor, type XmlElement } from '../xmlSpans.mts';
import { EMU_PER_CM, pictureFacts, refOf, sectionFacts, type PictureFact } from './docFacts.mts';
import type { WordEditContext, WordOpHandler } from './formatContext.mts';
import type { DocxParagraph, DocxStory } from './model.mts';
import { WordArgs } from './opArgs.mts';
import { resolveRefs } from './refs.mts';
import { W_NS, WORD_REL } from './wordXml.mts';

const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const HEADER_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml';
const EMU_PER_PX = 9525;

function imageArg(a: WordArgs): ImageData | undefined {
    const image = imageOf(a.op.image);
    return 'error' in image ? a.fail(image.error) : image;
}

/** The next free wp:docPr id: above every one in the document's stories. */
function nextPictureId(ctx: WordEditContext): number {
    if (ctx.nextPictureId === undefined) {
        let highest = 0;
        for (const story of ctx.model.stories) {
            for (const el of descendants(story.doc.root, 'docPr', WP)) highest = Math.max(highest, Number(attributeValue(el, 'id')) || 0);
        }
        ctx.nextPictureId = highest + 1;
    }
    ctx.nextPictureId += 1;
    return ctx.nextPictureId - 1;
}

/** "w:" for the namespace bound at `el`, or the canonical prefix with a declaration to add (none for a new part, whose root declares them). */
function bound(el: XmlElement | null, uri: string, canonical: string): { p: string; declare: string } {
    if (!el) return { p: `${canonical}:`, declare: '' };
    const found = prefixFor(el, uri);
    if (found === undefined) return { p: `${canonical}:`, declare: ` xmlns:${canonical}="${uri}"` };
    return { p: found ? `${found}:` : '', declare: '' };
}

interface Placed { id: number; rId: string; cx: number; cy: number; name: string; descr: string }

/** The markup of a paragraph holding one inline picture, its namespaces declared where `at` lacks them. */
export function pictureParagraph(at: XmlElement | null, s: Placed, align: string | undefined): string {
    const w = bound(at, W_NS, 'w');
    const wp = bound(at, WP, 'wp');
    const r = bound(at, R, 'r');
    const a = `a:`;
    const ext = `cx="${s.cx}" cy="${s.cy}"`;
    const pPr = align ? `<${w.p}pPr><${w.p}jc ${w.p}val="${align}"/></${w.p}pPr>` : '';
    const graphic = `<a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="0" name="${escapeAttribute(s.name)}"/>`
        + `<pic:cNvPicPr><${a}picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><${a}blip${r.declare} ${r.p}embed="${s.rId}"/><${a}stretch><${a}fillRect/></${a}stretch></pic:blipFill>`
        + `<pic:spPr><${a}xfrm><${a}off x="0" y="0"/><${a}ext ${ext}/></${a}xfrm><${a}prstGeom prst="rect"><${a}avLst/></${a}prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    const inline = `<${wp.p}inline${wp.declare} distT="0" distB="0" distL="0" distR="0"><${wp.p}extent ${ext}/><${wp.p}effectExtent l="0" t="0" r="0" b="0"/>`
        + `<${wp.p}docPr id="${s.id}" name="${escapeAttribute(s.name)}" descr="${escapeAttribute(s.descr)}"/><${wp.p}cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${A}" noChangeAspect="1"/></${wp.p}cNvGraphicFramePr>${graphic}</${wp.p}inline>`;
    return `<${w.p}p${w.declare}>${pPr}<${w.p}r><${w.p}drawing>${inline}</${w.p}drawing></${w.p}r></${w.p}p>`;
}

/** The frame of a new picture: `widthCm`, else its own size at 96 dpi; never wider than `maxEmu`. */
function frameOf(image: ImageData, widthCm: number | undefined, maxEmu: number): { cx: number; cy: number } {
    const natural = image.widthPx * EMU_PER_PX;
    const cx = Math.round(Math.min(widthCm !== undefined ? widthCm * EMU_PER_CM : natural, maxEmu));
    return { cx, cy: Math.round(cx * (image.heightPx / image.widthPx)) };
}

function headerStory(ctx: WordEditContext): DocxStory | undefined {
    const name = ctx.model.sections[0]?.headers.find((h) => h.type === 'default')?.story;
    return name ? ctx.model.stories.find((s) => s.kind === 'header' && s.name === name) : undefined;
}

/** Where a new picture paragraph goes: at `offset` of `part`, or (offset null) as the content of a new header part. */
interface Where { part: string; at: XmlElement | null; offset: number | null; after: DocxParagraph | null; headerRel?: string }

/** A new header part for the first section (only when that section has no header at all). */
function newHeader(ctx: WordEditContext, a: WordArgs, i: number): Where | undefined {
    const first = sectionFacts(ctx.model)[0];
    if (!first) return a.fail('this document has no section to put a header in.');
    if (ctx.model.sections[0]?.headers.length) return a.fail('the first section has a header only for some pages; name a paragraph of it with "after" (ids from office_inspect view "overview").');
    const pkg = ctx.model.pkg;
    const part = ctx.plan.freePartName(pkg, 'word/header', '.xml');
    const at = { part: ctx.model.body.part, source: ctx.model.body.doc.source };
    const relId = ctx.plan.relationshipId(pkg, ctx.model.body.part);
    const sectPr = ctx.plan.patch(at, first.sectPr, { label: 'the page setup of section 1' });
    const w = prefixOf(first.sectPr);
    if (!sectPr.setChild('w:headerReference', `<${w}headerReference xmlns:r="${R}" ${w}type="default" r:id="${relId}"/>`, i)) return undefined;
    return { part, at: null, offset: null, after: null, headerRel: relId };
}

function whereTo(ctx: WordEditContext, a: WordArgs, i: number): Where | undefined {
    if (a.op.header === true || a.op.header === 'default') {
        const story = headerStory(ctx);
        const first = story?.paragraphs[0];
        if (story && first) return { part: story.part, at: first.el, offset: first.el.span.start, after: null };
        return newHeader(ctx, a, i);
    }
    const after = typeof a.op.after === 'string' ? resolveRefs(ctx.model, [a.op.after]) : null;
    const p = after?.paragraphs[0];
    if (!after || !p) return a.fail(after?.problems[0] ?? 'say where: "after":"p:<id>" (a paragraph) or "header":true.');
    if (p.fieldAfter) return a.fail(`paragraph ${p.id} is part of a table of contents or another field; put the picture after another paragraph.`);
    return { part: p.story.part, at: p.el, offset: p.el.span.end, after: p };
}

function textWidthEmu(ctx: WordEditContext): number {
    const s = sectionFacts(ctx.model)[0];
    return s ? Math.round((s.textWidth / 567) * EMU_PER_CM) : 16 * EMU_PER_CM;
}

export const insertPicture: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const image = imageArg(a);
    const width = a.cm('width', 60, 0.1);
    const align = a.oneOf('align', ['left', 'center', 'right'] as const);
    const where = image ? whereTo(ctx, a, i) : undefined;
    if (a.error || !image || !where) return { error: a.error as string };
    const rId = ctx.media.relationshipFor(where.part, image);
    const id = nextPictureId(ctx);
    const frame = frameOf(image, width, textWidthEmu(ctx));
    const name = `Bee Flow: picture ${id}`;
    const xml = pictureParagraph(where.at, { id, rId, ...frame, name, descr: image.name ?? '' }, align);
    if (where.offset === null) {
        const root = `<w:hdr xmlns:w="${W_NS}" xmlns:r="${R}" xmlns:wp="${WP}">${xml}</w:hdr>`;
        ctx.plan.addPart(ctx.model.pkg, where.part, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${root}`, {
            contentType: HEADER_TYPE, relationship: { source: ctx.model.body.part, type: WORD_REL.header, id: where.headerRel as string },
        });
    } else ctx.plan.add(where.part, [insertAt(where.offset, xml)]);
    const place = where.after ? `after ${refOf(where.after)}` : 'in the page header';
    ctx.changes.notes.push(`picture ${id} ${place}`);
    const cmText = (emu: number): string => (Math.round(emu / 36000) / 10).toString();
    return { summary: `Put ${image.name ?? 'the picture'} (${image.widthPx}×${image.heightPx}) ${place}, ${cmText(frame.cx)}×${cmText(frame.cy)} cm${align ? `, ${align}` : ''}, as picture ${id}.`, refs: where.after ? [refOf(where.after)] : [] };
};

function findPicture(ctx: WordEditContext, a: WordArgs): PictureFact | undefined {
    const pictures = pictureFacts(ctx.model);
    if (a.op.picture !== undefined && a.op.picture !== null) {
        const key = String(a.op.picture);
        const found = pictures.filter((p) => p.id === key || p.name === key);
        if (found.length === 1) return found[0];
        const list = pictures.slice(0, 10).map((p) => `${p.id}${p.name ? ` "${p.name}"` : ''}`).join(', ');
        return a.fail(found.length ? `${found.length} pictures are called "${key}"; name one by its id.` : `there is no picture "${key}". Pictures: ${list || 'none'}.`);
    }
    const r = resolveRefs(ctx.model, Array.isArray(a.op.refs) ? a.op.refs : [a.op.refs]);
    const p = r.paragraphs[0];
    const inside = p ? pictures.filter((x) => x.paragraph === p) : [];
    if (inside.length === 1) return inside[0];
    return a.fail(p ? `paragraph ${p.id} holds ${inside.length} pictures; name one with "picture" (its id).` : r.problems[0] ?? 'name the picture: "picture" (its id or name) or refs:["p:<id>"].');
}

/** Point the picture at `image`: a fresh a:blip, cropped to fill the frame (or the frame fitted to it). */
function refill(ctx: WordEditContext, target: PictureFact, image: ImageData, fit: 'fill-frame' | 'fit-frame', i: number): void {
    const story = ctx.model.stories.find((s) => s.part === target.part) as DocxStory;
    const at = { part: story.part, source: story.doc.source };
    const label = `picture ${target.id}`;
    const fill = ctx.plan.patch(at, firstChild(target.pic, 'blipFill', PIC) as XmlElement, { label });
    fill.child('a:blip', i, { fresh: true })?.setAttribute('r:embed', ctx.media.relationshipFor(story.part, image), i);
    const cy = fit === 'fit-frame' ? Math.round(target.cx * (image.heightPx / image.widthPx)) : target.cy;
    if (fit === 'fit-frame') resizeFrame(ctx, target, at, cy, i);
    writeCrop(fill, fit === 'fit-frame' ? { l: 0, t: 0, r: 0, b: 0 } : cropToFill(image.widthPx / image.heightPx, target.cx / cy), i);
    fill.child('a:stretch', i)?.child('a:fillRect', i);
    if (target.docPr && image.name) ctx.plan.patch(at, target.docPr, { label }).setAttribute('descr', image.name, i);
}

export const replacePicture: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const image = imageArg(a);
    const fit = a.oneOf('fit', ['fill-frame', 'fit-frame'] as const) ?? 'fill-frame';
    const target = image ? findPicture(ctx, a) : undefined;
    if (a.error || !image || !target) return { error: a.error as string };
    if (!firstChild(target.pic, 'blipFill', PIC) || !target.cx || !target.cy) return a.refuse(`picture ${target.id} has no frame to fill.`);
    refill(ctx, target, image, fit, i);
    if (target.paragraph) ctx.changes.paragraphs.add(target.paragraph);
    const how = fit === 'fill-frame' ? 'cropped to fill its frame' : 'its frame fitted to the picture';
    return { summary: `Replaced picture ${target.id} with ${image.name ?? 'the new image'} (${image.widthPx}×${image.heightPx}), ${how}.`, refs: target.paragraph ? [refOf(target.paragraph)] : [] };
};

/** fit-frame: the height of the frame (wp:extent and the picture's a:ext) to the new proportions. */
function resizeFrame(ctx: WordEditContext, target: PictureFact, at: { part: string; source: string }, cy: number, i: number): void {
    if (target.extent) ctx.plan.patch(at, target.extent, { label: `the frame of picture ${target.id}` }).setAttribute('cy', String(cy), i);
    const spPr = firstChild(target.pic, 'spPr', PIC);
    const xfrm = spPr ? firstChild(spPr, 'xfrm', A) : undefined;
    const ext = xfrm ? firstChild(xfrm, 'ext', A) : undefined;
    if (ext) ctx.plan.patch(at, ext, { label: `the size of picture ${target.id}` }).setAttribute('cy', String(cy), i);
}
