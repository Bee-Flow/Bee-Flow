/**
 * The block the model reads when a person selected paragraphs or table cells of a Word document in
 * the file panel (the per-turn, volatile part of the prompt). Pure: the document in, text out.
 *
 *   describeSelection(model, refs, { file? }) -> { text, known, unknown, roles }
 *
 *   Selection (Report.docx v3 = latest; Word; sizes pt, lengths cm):
 *   p:1A2B0002 Normal "Revenue grew strongly at…" direct: Arial 12 #333333 · after 18
 *   p:1A2B0003 Normal in t1!A2 "North"
 *   styles: Normal: Calibri* 11 #000000 · after 8 line 1.08
 *   around: before p:1A2B0001 Heading1 "Annual report" · after p:1A2B0004 Normal "Closing…"
 *   same style elsewhere: Normal 12 more paragraphs
 *   Edit with target {refs:[…]} (format_paragraph, format_runs, apply_style); every Normal paragraph: set_style.
 *
 * Refs are those of ./refs.mts ("p:<id>", "t2", "t2!A1:B2"); one that names nothing is listed in
 * `unknown` and left out. The block holds file text, so the caller scans it like any file text.
 */
import { clip } from './paging.mts';
import { refOf } from './docFacts.mts';
import type { DocxModel, DocxParagraph } from './model.mts';
import { cellParagraphs, resolveRefs } from './refs.mts';
import { headingLevel } from './styles.mts';
import { readStyleSheet } from './styleSheet.mts';
import { cellLabel, paragraphLine, styleLine } from './stylesView.mts';
import { isInside, wChild } from './wordXml.mts';

export interface WordSelection {
    text: string;
    known: string[];
    unknown: string[];
    /** ref -> paragraph | heading | cell | table. */
    roles: Record<string, string>;
}

const MAX_LINES = 12;

function roleOf(model: DocxModel, ref: string): string {
    if (ref.startsWith('t')) return ref.includes('!') ? 'cell' : 'table';
    const r = resolveRefs(model, [ref]).paragraphs[0];
    return r && headingLevel(model.styles, r.styleId, wChild(r.el, 'pPr')) !== null ? 'heading' : 'paragraph';
}

function neighbour(model: DocxModel, p: DocxParagraph | undefined, step: -1 | 1, selected: ReadonlySet<DocxParagraph>): string {
    if (!p) return '';
    const list = p.story.paragraphs;
    for (let at = list.indexOf(p) + step; at >= 0 && at < list.length; at += step) {
        const q = list[at] as DocxParagraph;
        if (selected.has(q) || !q.pt.text.trim()) continue;
        return `${step < 0 ? 'before' : 'after'} ${refOf(q)} ${q.styleId ?? model.styles.defaultParagraph ?? 'Normal'} "${clip(q.pt.text, 30)}"`;
    }
    return '';
}

function sameStyleElsewhere(model: DocxModel, styles: readonly string[], selected: ReadonlySet<DocxParagraph>): string {
    const fallback = model.styles.defaultParagraph ?? 'Normal';
    const parts = styles.map((id) => {
        const others = model.body.paragraphs.filter((p) => !selected.has(p) && p.pt.text.trim() && (p.styleId ?? fallback) === id).length;
        return `${id} ${others} more paragraph${others === 1 ? '' : 's'}`;
    });
    return parts.length ? `same style elsewhere: ${parts.join(' · ')}` : '';
}

/** The selected paragraphs in document order: named ones, cells' and whole tables' paragraphs. */
function selectedParagraphs(model: DocxModel, refs: readonly string[]): { paragraphs: DocxParagraph[]; unknown: string[] } {
    const r = resolveRefs(model, refs);
    const tables = r.tables.flatMap((n) => model.body.paragraphs.filter((p) => isInside(p.el, model.tables[n - 1])));
    return { paragraphs: [...new Set([...r.paragraphs, ...cellParagraphs(model, r.cells), ...tables])], unknown: r.unknown };
}

export function describeSelection(model: DocxModel, refs: readonly string[], options: { file?: string } = {}): WordSelection {
    const unique = [...new Set(refs.filter((r) => typeof r === 'string' && r.trim()).map((r) => r.trim()))];
    const { paragraphs, unknown } = selectedParagraphs(model, unique);
    const known = unique.filter((r) => !unknown.includes(r));
    const roles = Object.fromEntries(known.map((ref) => [ref, roleOf(model, ref)]));
    if (!paragraphs.length) return { text: '', known, unknown, roles };
    const sheet = readStyleSheet(model);
    const selected = new Set(paragraphs);
    const styles = [...new Set(paragraphs.map((p) => p.styleId ?? model.styles.defaultParagraph ?? 'Normal'))].slice(0, 4);
    const lines = paragraphs.slice(0, MAX_LINES).map((p) => paragraphLine(model, sheet, p, false, 40));
    if (paragraphs.length > MAX_LINES) lines.push(`+${paragraphs.length - MAX_LINES} more paragraphs`);
    const around = [neighbour(model, paragraphs[0], -1, selected), neighbour(model, paragraphs[paragraphs.length - 1], 1, selected)].filter(Boolean);
    const target = known.length <= 6 ? JSON.stringify(known) : `[${known.slice(0, 6).map((r) => JSON.stringify(r)).join(',')},…]`;
    const inCells = paragraphs.some((p) => cellLabel(model, p)) ? ', format_table for cells' : '';
    const text = [
        `Selection (${options.file ? `${clip(options.file, 80)}; ` : ''}Word; sizes pt, lengths cm):`,
        ...lines,
        `styles: ${styles.map((id) => styleLine(sheet, id)).join(' | ')}`,
        around.length ? `around: ${around.join(' · ')}` : '',
        sameStyleElsewhere(model, styles, selected),
        `Edit with target {refs:${target}} (format_paragraph, format_runs, apply_style${inCells}); every ${styles[0]} paragraph at once: set_style.`,
    ].filter(Boolean).join('\n');
    return { text, known, unknown, roles };
}
