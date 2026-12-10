/**
 * format_runs with `find`: the look of a piece of text inside paragraphs ("make the labels bold": "Aan:" in
 * "Aan: Alle collega's"), not of whole paragraphs. Every match of `find` in the reader's text of the named
 * paragraphs is formatted on its own:
 *
 *   - a run the match covers whole gets the look on its own w:rPr (as format_runs does for a paragraph);
 *   - a run the match covers in part is split where the match starts and ends: the run itself keeps the match
 *     and gets the look, copies of it with its own w:rPr in front of and behind it keep the rest of its text.
 *     Only a run that holds nothing but one piece of text is split; a match inside a run with a tab, a break or
 *     another object in it is reported in notChanged, as is a second match in a run already split.
 *
 *   formatFound(ctx, paragraphs, find, run, i) → { found, formatted, paragraphs }
 */
import { blockedBy, prefixOf, wordRunContent, type ParagraphText, type TextPiece } from '../runText.mts';
import { insertAfter, insertBefore } from '../xmlEdit.mts';
import { sliceOf, type XmlElement } from '../xmlSpans.mts';
import { excerpt } from './editPlan.mts';
import { runProps, type WordEditContext } from './formatContext.mts';
import { writeRun, type RunSpec } from './lookWrite.mts';
import type { DocxParagraph } from './model.mts';
import { BOUNDARY_REASONS, findAll } from './replaceText.mts';
import { wChild } from './wordXml.mts';

export interface FindArgs { find: string; matchCase: boolean; wholeWord: boolean }
export interface FoundOutcome { found: number; formatted: number; paragraphs: DocxParagraph[] }

type Span = { start: number; end: number };

const SHARED_RUN = 'The text shares its run with a tab, a line break or another object: format the whole paragraph, or the text around it, instead.';
const SECOND_IN_RUN = 'An earlier match in the same piece of text is formatted in this edit: format this one in a next edit.';

/** The pieces of one run, in order. */
const piecesOf = (pt: ParagraphText, run: XmlElement): TextPiece[] => pt.pieces.filter((p) => p.run === run);
const endOf = (piece: TextPiece): number => piece.start + piece.text.length;

/** The runs a span touches, each with the part of the span inside it. */
function runsIn(pt: ParagraphText, span: Span): Array<{ run: XmlElement; from: number; to: number; whole: boolean }> {
    const out: Array<{ run: XmlElement; from: number; to: number; whole: boolean }> = [];
    for (const piece of pt.pieces) {
        if (piece.start >= span.end || endOf(piece) <= span.start || out.some((r) => r.run === piece.run)) continue;
        const pieces = piecesOf(pt, piece.run);
        const runStart = (pieces[0] as TextPiece).start;
        const runEnd = endOf(pieces[pieces.length - 1] as TextPiece);
        const from = Math.max(span.start, runStart);
        const to = Math.min(span.end, runEnd);
        out.push({ run: piece.run, from, to, whole: from === runStart && to === runEnd });
    }
    return out;
}

/** A run that holds one piece of text and nothing else: it can be cut in three. */
function splittable(pt: ParagraphText, run: XmlElement): boolean {
    const pieces = piecesOf(pt, run);
    return run.local === 'r' && pieces.length === 1 && (pieces[0] as TextPiece).kind === 'text' && (pt.runOthers.get(run) ?? 0) === 0;
}

/** A copy of `run` with its own properties, holding `text`. */
function runCopy(source: string, run: XmlElement, text: string): string {
    const prefix = prefixOf(run);
    const rPr = wChild(run, 'rPr');
    return `<${prefix}r>${rPr ? sliceOf(source, rPr.span) : ''}${wordRunContent(prefix, text)}</${prefix}r>`;
}

interface Job { ctx: WordEditContext; p: DocxParagraph; look: RunSpec; i: number; split: Set<XmlElement> }

/** Cut `run` so that [from, to) of the paragraph's text is a run of its own, and give that run the look. */
function splitAndFormat(job: Job, run: XmlElement, from: number, to: number): string | null {
    const { ctx, p, i } = job;
    const at = { part: p.story.part, source: p.story.doc.source, pt: p.pt, where: `paragraph ${p.id}` };
    const piece = piecesOf(p.pt, run)[0] as TextPiece;
    const before = p.pt.text.slice(piece.start, from);
    const after = p.pt.text.slice(to, endOf(piece));
    for (const cut of [{ start: piece.start, end: from }, { start: to, end: endOf(piece) }]) {
        if (cut.end <= cut.start) continue;
        const planned = ctx.plan.replace(at, { ...cut, text: '' }, i);
        if (planned === 'overlap') return 'An earlier operation already replaces part of this text.';
        if (planned) return planned;
    }
    const source = p.story.doc.source;
    const inserts = [...(before ? [insertBefore(run, runCopy(source, run, before))] : []), ...(after ? [insertAfter(run, runCopy(source, run, after))] : [])];
    ctx.plan.add(p.story.part, inserts);
    writeRun(runProps(ctx, p.story, run, i, `a run of paragraph ${p.id}`), job.look, i, ctx.sheet.theme);
    job.split.add(run);
    return null;
}

/** Format one match; why not, as a sentence, or null when it is formatted. */
function formatMatch(job: Job, m: Span): string | null {
    const { ctx, p, i } = job;
    const blocked = blockedBy(p.pt, m.start, m.end);
    if (blocked) return BOUNDARY_REASONS[blocked];
    const runs = runsIn(p.pt, m);
    const partial = runs.filter((r) => !r.whole);
    if (runs.some((r) => job.split.has(r.run))) return SECOND_IN_RUN;
    if (partial.some((r) => !splittable(p.pt, r.run))) return SHARED_RUN;
    const planned = ctx.plan.replacements.get(p.el)?.items ?? [];
    if (ctx.plan.claims.has(p.el) || partial.some(({ run }) => {
        const piece = piecesOf(p.pt, run)[0] as TextPiece;
        return planned.some(({ start, end }) => start < endOf(piece) && piece.start < end);
    })) return 'An earlier operation rewrites this text. Format the exact wording in the next edit.';
    for (const r of runs) {
        if (!r.whole) {
            const refused = splitAndFormat(job, r.run, r.from, r.to);
            if (refused) return refused;
            continue;
        }
        writeRun(runProps(ctx, p.story, r.run, i, `a run of paragraph ${p.id}`), job.look, i, ctx.sheet.theme);
        job.split.add(r.run);
    }
    return null;
}

/** Give every match of `find` in `paragraphs` the look; what could not change goes to the plan's notChanged. */
export function formatFound(ctx: WordEditContext, paragraphs: readonly DocxParagraph[], args: FindArgs, look: RunSpec, i: number): FoundOutcome {
    const outcome: FoundOutcome = { found: 0, formatted: 0, paragraphs: [] };
    const split = new Set<XmlElement>();
    for (const p of paragraphs) {
        const matches = findAll(p.pt.text, args.find, args);
        outcome.found += matches.length;
        let changed = false;
        for (const m of matches) {
            const why = formatMatch({ ctx, p, look, i, split }, m);
            if (why) ctx.plan.notChanged.push({ i, where: `paragraph ${p.id}`, text: excerpt(p.pt.text, m.start, m.end), reason: why });
            else {
                outcome.formatted += 1;
                changed = true;
            }
        }
        if (changed) outcome.paragraphs.push(p);
    }
    return outcome;
}
