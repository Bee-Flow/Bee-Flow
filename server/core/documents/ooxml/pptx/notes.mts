/**
 * set_notes: the speaker notes of one slide. A slide with a notes page gets the
 * text in that page's notes placeholder (./shapeText.mts keeps its formatting).
 * A slide without one gets a new notes page built on the presentation's notes
 * master: the slide image and notes placeholders that master defines, linked to
 * the slide and to the master. A presentation without a notes master is refused.
 */
import type { OoxmlPackage } from '../package.mts';
import { drawingRuns } from '../runText.mts';
import { escapeAttribute } from '../xmlSpans.mts';
import type { EditPlan } from '../docx/editPlan.mts';
import { PPTX_REL, readShapes, shapeTree, type PptxModel, type PptxSlide } from './model.mts';
import { newTextBody, paragraphSplices, textBlocker, textLength } from './shapeText.mts';

export const NOTES_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

function placeholderXml(id: number, name: string, type: string, idx: string | undefined, body: string): string {
    const locks = type === 'sldImg' ? '<a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/>' : '<a:spLocks noGrp="1"/>';
    const ph = `<p:ph type="${escapeAttribute(type)}"${idx ? ` idx="${escapeAttribute(idx)}"` : ''}/>`;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeAttribute(name)}"/><p:cNvSpPr>${locks}</p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr/>${body}</p:sp>`;
}

/** The XML of a new notes page with these paragraphs, its placeholders matching the notes master's. */
export function notesXml(pkg: OoxmlPackage, masterPart: string, texts: readonly string[]): string {
    const tree = shapeTree(pkg.readXml(masterPart));
    const masterShapes = tree ? readShapes(tree) : [];
    const idxOf = (type: string): string | undefined => masterShapes.find((s) => s.placeholder?.type === type)?.placeholder?.idx;
    const paragraphs = (texts.length ? texts : ['']).map((t) => `<a:p>${drawingRuns('a:', '', t)}</a:p>`).join('');
    const image = masterShapes.some((s) => s.placeholder?.type === 'sldImg') ? placeholderXml(2, 'Slide Image Placeholder 1', 'sldImg', idxOf('sldImg'), '') : '';
    const body = placeholderXml(3, 'Notes Placeholder 2', 'body', idxOf('body') ?? '1', `<p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody>`);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        + `<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`
        + `${image}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

function freeNotesName(pkg: OoxmlPackage): string {
    let n = 1;
    while (pkg.hasPart(`ppt/notesSlides/notesSlide${n}.xml`)) n += 1;
    return `ppt/notesSlides/notesSlide${n}.xml`;
}

/** Add a notes page for `slide` with these paragraphs; returns its part name. */
export function createNotes(pkg: OoxmlPackage, slide: PptxSlide, masterPart: string, texts: readonly string[]): string {
    const name = freeNotesName(pkg);
    pkg.addPart(name, notesXml(pkg, masterPart, texts), { contentType: NOTES_CONTENT_TYPE, relationship: { source: slide.part, type: PPTX_REL.notesSlide } });
    pkg.addRelationship(name, { type: PPTX_REL.notesMaster, target: masterPart });
    pkg.addRelationship(name, { type: PPTX_REL.slide, target: slide.part });
    return name;
}

/** Plan set_notes for operation i; the summary, or a sentence saying why not. */
export function planNotes(model: PptxModel, plan: EditPlan, slide: PptxSlide, text: string, i: number): string | { error: string } {
    const texts = text.split('\n');
    const label = `the notes of slide ${slide.number}`;
    const notes = slide.notes;
    if (!notes) {
        const master = model.notesMasterPart;
        if (!master) return { error: `This presentation has no notes master, so notes cannot be added to slide ${slide.number} here. Adding a note to any slide in PowerPoint once creates it.` };
        const conflict = plan.claim(slide.doc.root, i, label);
        if (conflict) return { error: conflict };
        plan.actions.push((pkg) => { createNotes(pkg, slide, master, texts); });
        return `Added notes to slide ${slide.number} (${textLength(texts)} characters).`;
    }
    const body = notes.body;
    if (!body) return { error: `The notes page of slide ${slide.number} has no notes text box, so its notes cannot be set here.` };
    const blocker = textBlocker(body.paragraphs);
    if (blocker) return { error: `The notes of slide ${slide.number} ${blocker}, so they cannot be replaced as a whole. Use replace_text with scope notes instead.` };
    for (const el of [body.el, ...body.paragraphs.map((p) => p.paragraph)]) {
        const conflict = plan.claim(el, i, label);
        if (conflict) return { error: conflict };
    }
    const source = notes.doc.source;
    plan.add(notes.part, body.txBody ? paragraphSplices(source, body.txBody, texts, body.paragraphs) : [newTextBody(source, body, texts)]);
    return `Set the notes of slide ${slide.number}.`;
}
