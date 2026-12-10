/**
 * Styles and paragraph formatting of a Word document (docx.edit):
 *
 *   set_style                 a style's own w:rPr / w:pPr in word/styles.xml: changed once, every
 *                             paragraph of that style (and of styles based on it) follows
 *   apply_style               w:pStyle of the named paragraphs (left out for the default style)
 *   clear_direct_formatting   what paragraphs and their runs set themselves: fonts, sizes, colours,
 *                             character spacing, paragraph spacing and indents go, so the styles
 *                             decide; bold, italic, underline, hyperlinks and alignment are kept
 *                             unless `keep` says otherwise
 *   format_paragraph          w:pPr of the named paragraphs (alignment, spacing, indents, keep with next)
 *   format_runs               w:rPr of every text run of the named paragraphs; with `find`, of that text only
 *                             (./runSpans.mts splits a run where the text starts and ends)
 *
 * Only elements that change are written; a paragraph with nothing to clear stays byte-identical.
 */
import type { XmlElement } from '../xmlSpans.mts';
import { inHyperlink, refOf, textRuns } from './docFacts.mts';
import { count, paragraphProps, runProps, type WordEditContext, type WordOpHandler, type WordOpResult } from './formatContext.mts';
import { isEmpty, readParaSpec, readRunSpec, specWords, writePara, writeRun, type RunSpec } from './lookWrite.mts';
import type { DocxParagraph } from './model.mts';
import { WordArgs } from './opArgs.mts';
import { formatFound } from './runSpans.mts';
import { headingLevel } from './styles.mts';
import { findStyle, styleLabel, type StyleEntry } from './styleSheet.mts';
import { targetParagraphs } from './targets.mts';
import { wChild } from './wordXml.mts';

function noteParagraphs(ctx: WordEditContext, paragraphs: readonly DocxParagraph[]): string[] {
    for (const p of paragraphs) {
        ctx.changes.paragraphs.add(p);
        if (headingLevel(ctx.model.styles, p.styleId, wChild(p.el, 'pPr')) !== null) ctx.headings = true;
    }
    return paragraphs.map(refOf);
}

function styleProps(ctx: WordEditContext, entry: StyleEntry, name: 'w:rPr' | 'w:pPr', i: number) {
    const sheet = ctx.sheet;
    const at = { part: sheet.part as string, source: (sheet.doc as NonNullable<typeof sheet.doc>).source };
    const label = `style ${entry.style.id}`;
    const own = name === 'w:rPr' ? entry.rPr : entry.pPr;
    return own ? ctx.plan.patch(at, own, { label }) : ctx.plan.ensure(at, entry.el, name, i, { label });
}

export const setStyle: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const name = a.text('style', { required: true });
    const run = readRunSpec(a);
    const para = readParaSpec(a);
    if (a.error || !name) return { error: a.error as string };
    if (isEmpty(run) && isEmpty(para)) return a.refuse('give at least one property to change (font, size, color, bold, spaceAfter, ...).');
    const entry = ctx.sheet.doc ? findStyle(ctx.sheet, name) : undefined;
    if (!entry) {
        const known = [...ctx.sheet.entries.values()].filter((e) => e.style.type === 'paragraph').slice(0, 12).map((e) => e.style.id).join(', ');
        return a.refuse(`there is no style "${name}" in this document.${known ? ` Paragraph styles: ${known}.` : ''}`);
    }
    if (!isEmpty(run)) writeRun(styleProps(ctx, entry, 'w:rPr', i), run, i, ctx.sheet.theme);
    if (!isEmpty(para)) writePara(styleProps(ctx, entry, 'w:pPr', i), para, i);
    ctx.changes.styles.add(entry.style.id);
    if (headingLevel(ctx.model.styles, entry.style.id, undefined) !== null) ctx.headings = true;
    const users = ctx.model.body.paragraphs.filter((p) => (p.styleId ?? ctx.model.styles.defaultParagraph) === entry.style.id).length;
    return `Changed style ${styleLabel(entry, entry.style.id)}: ${specWords(run, para)}; ${count(users, 'body paragraph')} use it directly (and every style based on it follows).`;
};

export const applyStyle: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const name = a.text('style', { required: true });
    const paragraphs = name ? targetParagraphs(ctx, a) : undefined;
    if (a.error || !name || !paragraphs) return { error: a.error as string };
    const entry = findStyle(ctx.sheet, name, 'paragraph');
    if (!entry) return a.refuse(`there is no paragraph style "${name}". Styles in use are in office_inspect view "styles".`);
    const isDefault = entry.style.id === ctx.model.styles.defaultParagraph;
    for (const p of paragraphs) {
        const pPr = paragraphProps(ctx, p, i);
        if (isDefault) pPr?.removeChild('w:pStyle', i);
        else pPr?.child('w:pStyle', i)?.setAttribute('w:val', entry.style.id, i);
    }
    if (headingLevel(ctx.model.styles, entry.style.id, undefined) !== null) ctx.headings = true;
    return { summary: `Gave ${count(paragraphs.length, 'paragraph')} the style ${styleLabel(entry, entry.style.id)}.`, refs: noteParagraphs(ctx, paragraphs) };
};

const KEEP_VALUES = ['bold', 'italic', 'underline', 'hyperlink', 'highlight', 'align'] as const;
type Keep = typeof KEEP_VALUES[number];
const DEFAULT_KEEP: readonly Keep[] = ['bold', 'italic', 'underline', 'hyperlink', 'align'];

/** Run properties clear_direct_formatting removes (the toggles only when they are not kept). */
const RUN_CLEAR = ['w:rFonts', 'w:color', 'w:spacing', 'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs', 'w:shd'];
const KEPT_BY: Readonly<Record<string, readonly string[]>> = Object.freeze({
    bold: ['w:b', 'w:bCs'], italic: ['w:i', 'w:iCs'], underline: ['w:u'], highlight: ['w:highlight'],
});

function keepList(a: WordArgs): readonly Keep[] | undefined {
    const raw = a.op.keep;
    if (raw === undefined || raw === null) return DEFAULT_KEEP;
    if (!Array.isArray(raw) || !raw.every((k) => (KEEP_VALUES as readonly unknown[]).includes(k))) return a.fail(`"keep" must be a list of ${KEEP_VALUES.join(', ')}.`);
    return raw as Keep[];
}

function runRemovals(keep: readonly Keep[]): string[] {
    const out = [...RUN_CLEAR];
    for (const [what, names] of Object.entries(KEPT_BY)) if (!keep.includes(what as Keep)) out.push(...names);
    return out;
}

const local = (name: string): string => name.slice(name.indexOf(':') + 1);
const holdsAny = (el: XmlElement | undefined, names: readonly string[]): boolean => Boolean(el && names.some((n) => wChild(el, local(n))));

/** Remove `names` from a properties element through its patch, when it holds any of them. */
function clearIn(props: XmlElement | undefined, names: readonly string[], patchOf: () => ReturnType<typeof paragraphProps>, i: number): boolean {
    if (!holdsAny(props, names)) return false;
    const patch = patchOf();
    for (const name of names) patch?.removeChild(name, i);
    return true;
}

function clearParagraph(ctx: WordEditContext, p: DocxParagraph, keep: readonly Keep[], i: number): boolean {
    const pPr = wChild(p.el, 'pPr');
    const paraNames = ['w:spacing', 'w:ind', ...(keep.includes('align') ? [] : ['w:jc'])];
    const runNames = runRemovals(keep);
    let changed = clearIn(pPr, paraNames, () => paragraphProps(ctx, p, i), i);
    const mark = wChild(pPr, 'rPr');
    if (mark) changed = clearIn(mark, runNames, () => ctx.plan.patch({ part: p.story.part, source: p.story.doc.source }, mark, { label: `the paragraph mark of ${p.id}` }), i) || changed;
    for (const run of textRuns(p)) {
        if (keep.includes('hyperlink') && inHyperlink(run)) continue;
        changed = clearIn(wChild(run, 'rPr'), runNames, () => runProps(ctx, p.story, run, i, `a run of paragraph ${p.id}`), i) || changed;
    }
    return changed;
}

export const clearDirectFormatting: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const keep = keepList(a);
    const paragraphs = keep ? targetParagraphs(ctx, a, { all: true }) : undefined;
    if (a.error || !keep || !paragraphs) return { error: a.error as string };
    const changed = paragraphs.filter((p) => clearParagraph(ctx, p, keep, i));
    ctx.changes.cleared = true;
    const kept = keep.length ? `; kept ${keep.join(', ')}` : '';
    return { summary: `Removed direct fonts, sizes, colours, spacing and indents from ${count(changed.length, 'paragraph')} of ${paragraphs.length}${kept}. Their styles decide the look now.`, refs: noteParagraphs(ctx, changed) };
};

export const formatParagraph: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const para = readParaSpec(a);
    const paragraphs = targetParagraphs(ctx, a);
    if (a.error || !paragraphs) return { error: a.error as string };
    if (isEmpty(para)) return a.refuse('give at least one property to change (align, spaceBefore, spaceAfter, lineSpacing, indentLeft, ...).');
    for (const p of paragraphs) writePara(paragraphProps(ctx, p, i), para, i);
    return { summary: `Formatted ${count(paragraphs.length, 'paragraph')}: ${specWords({}, para)}.`, refs: noteParagraphs(ctx, paragraphs) };
};

/** format_runs with `find`: only that text in the named paragraphs (every body paragraph without a target). */
function formatFoundText(ctx: WordEditContext, a: WordArgs, run: RunSpec, i: number): WordOpResult {
    const find = a.text('find', { required: true });
    const matchCase = a.boolean('matchCase') === true;
    const wholeWord = a.boolean('wholeWord') === true;
    const paragraphs = find ? targetParagraphs(ctx, a, { all: true }) : undefined;
    if (a.error || !paragraphs || !find) return { error: a.error as string };
    const outcome = formatFound(ctx, paragraphs, { find, matchCase, wholeWord }, run, i);
    const look = specWords(run, {});
    if (!outcome.found) {
        const reason = `No text "${find}" in the ${count(paragraphs.length, 'paragraph')} named: nothing was formatted.`;
        ctx.plan.notChanged.push({ i, where: 'named paragraphs', text: find, reason });
        return reason;
    }
    const noun = outcome.found === 1 ? 'match' : 'matches';
    const summary = outcome.formatted === outcome.found
        ? `Formatted ${outcome.found} ${noun} of "${find}" (only that text, the rest of each paragraph as it was): ${look}.`
        : `Formatted ${outcome.formatted} of ${outcome.found} ${noun} of "${find}": ${look}; the others could not be changed (see notChanged).`;
    return { summary, refs: noteParagraphs(ctx, outcome.paragraphs) };
}

export const formatRuns: WordOpHandler = (ctx, op, i) => {
    const a = new WordArgs(op, i);
    const run = readRunSpec(a, { highlight: true });
    if (!a.error && isEmpty(run)) return a.refuse('give at least one property to change (font, size, color, bold, italic, underline, highlight).');
    if (op.find !== undefined) return formatFoundText(ctx, a, run, i);
    const paragraphs = targetParagraphs(ctx, a);
    if (a.error || !paragraphs) return { error: a.error as string };
    let runs = 0;
    for (const p of paragraphs) {
        for (const r of textRuns(p)) {
            writeRun(runProps(ctx, p.story, r, i, `a run of paragraph ${p.id}`), run, i, ctx.sheet.theme);
            runs += 1;
        }
    }
    return { summary: `Formatted the text of ${count(paragraphs.length, 'paragraph')} (${count(runs, 'run')}): ${specWords(run, {})}.`, refs: noteParagraphs(ctx, paragraphs) };
};
