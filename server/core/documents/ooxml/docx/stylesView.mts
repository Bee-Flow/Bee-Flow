/**
 * office_inspect view "styles" of a Word document, as compact text lines (sizes in pt, lengths in cm):
 *
 *   without refs / from   a summary: pages per section, theme fonts and colours, the document
 *                         defaults, the paragraph and character styles in use with what they
 *                         resolve to, tables with their style, direct-formatting density, the
 *                         most common direct looks, pictures
 *   refs:["p:…", "p:A..p:B", "t2", "t2!A1:D1"] or from:"<id>"
 *                         one line per paragraph: ref, style, text, its direct formatting; then the
 *                         styles those paragraphs use. fields: "text" (whole text), "format" (default)
 *
 *   stylesView(model, { refs?, from?, fields?, cursor? }) -> { view: 'styles', text, nextCursor }
 *
 * Paragraph lines are paged at 90% of OFFICE_INSPECT_MAX_CHARS; nextCursor is the index of the
 * next line (pass it back with the same refs / from).
 */
import { clip, cursorIndex, inspectCaps } from './paging.mts';
import { paraText, readParaLook, readRunLook, runText, type RunLook } from './look.mts';
import type { DocxModel, DocxParagraph } from './model.mts';
import { cellParagraphs, columnLetter, resolveRefs } from './refs.mts';
import { headingLevel } from './styles.mts';
import { characterRun, findStyle, readStyleSheet, resolvedPara, resolvedRun, styleLabel, type StyleSheet } from './styleSheet.mts';
import { cm, densityOf, directOf, pictureFacts, refOf, sectionFacts, tableFacts, type Density, type SectionFact } from './docFacts.mts';
import { isInside, wChild } from './wordXml.mts';

export interface StylesViewArgs { refs?: unknown; from?: unknown; fields?: unknown; cursor?: unknown }

const pct = (n: number, of: number): string => `${of ? Math.round((n / of) * 100) : 0}%`;

function sectionLine(s: SectionFact, label: string): string {
    const m = s.margins;
    const size = `${s.sizeName ?? 'custom'} ${s.landscape ? 'landscape' : 'portrait'} ${cm(s.width)}×${cm(s.height)}`;
    return `${label}: ${size}, margins l${cm(m.left)} t${cm(m.top)} r${cm(m.right)} b${cm(m.bottom)}, header ${cm(m.header)} footer ${cm(m.footer)}, text width ${cm(s.textWidth)}`;
}

function pageLines(model: DocxModel): string[] {
    const sections = sectionFacts(model);
    const key = (s: SectionFact): string => sectionLine(s, '');
    if (sections.length > 1 && sections.every((s) => key(s) === key(sections[0] as SectionFact))) return [sectionLine(sections[0] as SectionFact, `pages (${sections.length} sections)`)];
    return sections.map((s) => sectionLine(s, `page s${s.number}`));
}

function themeLine(sheet: StyleSheet): string {
    const { theme } = sheet;
    const colors = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']
        .filter((slot) => theme.colors[slot]).map((slot) => `${slot}#${theme.colors[slot]}`).join(' ');
    if (!theme.major && !theme.minor && !colors) return 'theme: none';
    return `theme fonts ${theme.major ?? '?'}/${theme.minor ?? '?'} (headings/body; * marks a theme font below)${colors ? `; ${colors}` : ''}`;
}

function usage(model: DocxModel): { paragraphs: Map<string, number>; characters: Map<string, number> } {
    const paragraphs = new Map<string, number>();
    const characters = new Map<string, number>();
    const fallback = model.styles.defaultParagraph ?? 'Normal';
    for (const p of model.body.paragraphs) {
        if (!p.pt.text.trim()) continue;
        const id = p.styleId ?? fallback;
        paragraphs.set(id, (paragraphs.get(id) ?? 0) + 1);
        for (const run of new Set(p.pt.pieces.map((x) => x.run))) {
            const rStyle = wChild(wChild(run, 'rPr'), 'rStyle');
            const val = rStyle ? rStyle.attributes.find((a) => a.local === 'val')?.value : undefined;
            if (val) characters.set(val, (characters.get(val) ?? 0) + 1);
        }
    }
    return { paragraphs, characters };
}

/** "Heading1 "heading 1" ×6: Calibri Light* 16 #2F5496 · before 12 keepNext". */
export function styleLine(sheet: StyleSheet, id: string, count?: number): string {
    const label = styleLabel(sheet.entries.get(id), id);
    const run = runText(resolvedRun(sheet, id));
    const para = paraText(resolvedPara(sheet, id));
    return `${label}${count ? ` ×${count}` : ''}: ${run || '(app defaults)'}${para ? ` · ${para}` : ''}${sheet.entries.has(id) ? '' : ' (not defined)'}`;
}

const top = (counts: Map<string, number>, n: number): Array<[string, number]> => [...counts].sort((a, b) => b[1] - a[1]).slice(0, n);

function densityLine(d: Density): string {
    const k = d.byKind;
    const kinds = (['font', 'size', 'color', 'spacing', 'indent'] as const).map((x) => `${x === 'color' ? 'colour' : x} ${pct(k[x], d.paragraphs)}`).join(', ');
    return `direct formatting: ${pct(d.direct, d.paragraphs)} of ${d.paragraphs} text paragraphs (${kinds}); align set directly ${pct(k.align, d.paragraphs)}; bold in ${k.bold}, italic in ${k.italic} (kept by clear_direct_formatting)`;
}

function commonLooks(model: DocxModel, sheet: StyleSheet): string {
    const counts = new Map<string, number>();
    for (const p of model.body.paragraphs) {
        const look = dominant(directOf(p, sheet.theme).runs.map((r) => ({ look: { ...r.look, bold: undefined, italic: undefined }, chars: r.chars })));
        const text = look ? runText(look) : '';
        if (text) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    const list = top(counts, 4).map(([look, n]) => `${look} (${n} paragraphs)`);
    return list.length ? `most common direct looks: ${list.join(' · ')}` : '';
}

/** The look most characters have, or undefined. */
export function dominant(runs: ReadonlyArray<{ look: RunLook; chars: number }>): RunLook | undefined {
    const weight = new Map<string, { look: RunLook; chars: number }>();
    for (const r of runs) {
        const key = runText(r.look);
        if (!key) continue;
        const known = weight.get(key) ?? { look: r.look, chars: 0 };
        known.chars += r.chars;
        weight.set(key, known);
    }
    return [...weight.values()].sort((a, b) => b.chars - a.chars)[0]?.look;
}

/** "t1 3×2 no style +direct borders 15.9 wide"; tables that read the same are one item ("t1-t6 3×2 …"). */
function tablesLine(model: DocxModel, sheet: StyleSheet): string {
    const groups: Array<{ first: string; last: string; text: string }> = [];
    for (const t of tableFacts(model)) {
        const style = t.styleId ? styleLabel(findStyle(sheet, t.styleId), t.styleId) : 'no style';
        const text = `${t.rows}×${t.columns} ${style}${t.directBorders ? ' +direct borders' : ''}${t.width ? ` ${cm(t.width)} wide` : ''}`;
        const last = groups[groups.length - 1];
        if (last && last.text === text) last.last = t.ref;
        else groups.push({ first: t.ref, last: t.ref, text });
    }
    if (!groups.length) return '';
    const items = groups.slice(0, 12).map((g) => `${g.first}${g.last !== g.first ? ` to ${g.last}` : ''} ${g.text}`);
    return `tables: ${items.join(' · ')}${groups.length > 12 ? ` · +${groups.length - 12} more` : ''}`;
}

function picturesLine(model: DocxModel): string {
    const pictures = pictureFacts(model);
    if (!pictures.length) return '';
    const items = pictures.slice(0, 8).map((pic) => {
        const where = pic.paragraph ? refOf(pic.paragraph) : pic.part;
        const size = `${Math.round(pic.cx / 36000) / 10}×${Math.round(pic.cy / 36000) / 10}`;
        return `picture ${pic.id}${pic.name ? ` "${clip(pic.name, 30)}"` : ''} ${pic.inline ? 'inline' : 'floating'} ${size} in ${where}`;
    });
    return `pictures: ${items.join(' · ')}${pictures.length > 8 ? ` · +${pictures.length - 8}` : ''}`;
}

function summary(model: DocxModel, sheet: StyleSheet): string {
    const used = usage(model);
    const defaults = `${runText(readRunLook(sheet.defaultRPr, sheet.theme)) || 'app defaults'}${paraText(readParaLook(sheet.defaultPPr)) ? ` · ${paraText(readParaLook(sheet.defaultPPr))}` : ''}`;
    const characters = top(used.characters, 6).map(([id, n]) => `${id} ×${n} (${runText(characterRun(sheet, id)) || 'no look'})`);
    return [
        `word ${model.body.paragraphs.length} body paragraphs, ${model.tables.length} tables; sizes pt, lengths cm`,
        ...pageLines(model),
        themeLine(sheet),
        `defaults: ${defaults}`,
        'paragraph styles in use:',
        ...top(used.paragraphs, 14).map(([id, n]) => ` ${styleLine(sheet, id, n)}`),
        characters.length ? `character styles in use: ${characters.join(' · ')}` : '',
        tablesLine(model, sheet),
        densityLine(densityOf(model, sheet.theme)),
        commonLooks(model, sheet),
        picturesLine(model),
        'Per paragraph: refs:["p:<id>"] or ["p:<id>..p:<id>"] (ids from view "outline"), or from:"<id>".',
    ].filter(Boolean).join('\n');
}

export function cellLabel(model: DocxModel, p: DocxParagraph): string {
    const tc = p.el.parent?.local === 'tc' ? p.el.parent : null;
    if (!tc) return '';
    const table = model.tables.findIndex((t) => t === tc.parent?.parent) + 1;
    const tr = tc.parent;
    const row = tr?.parent ? tr.parent.children.filter((c) => c.kind === 'element' && c.local === 'tr').indexOf(tr) + 1 : 0;
    const column = tr ? tr.children.filter((c) => c.kind === 'element' && c.local === 'tc').indexOf(tc) + 1 : 0;
    return table > 0 && row > 0 && column > 0 ? ` in t${table}!${columnLetter(column)}${row}` : '';
}

/** One line for a paragraph: ref, style, heading level, text (cut to `clipAt` characters unless 0), its direct formatting. */
export function paragraphLine(model: DocxModel, sheet: StyleSheet, p: DocxParagraph, fullText: boolean, clipAt = 60): string {
    const id = p.styleId ?? model.styles.defaultParagraph ?? 'Normal';
    const level = headingLevel(model.styles, p.styleId, wChild(p.el, 'pPr'));
    const direct = directOf(p, sheet.theme);
    const runLook = dominant(direct.runs);
    const mixed = new Set(direct.runs.map((r) => runText(r.look)).filter(Boolean)).size > 1 ? ' (mixed)' : '';
    const own = [runLook ? `${runText(runLook)}${mixed}` : '', paraText(direct.para)].filter(Boolean).join(' · ');
    const text = fullText ? p.pt.text : clip(p.pt.text, clipAt);
    return `${refOf(p)} ${id}${level ? ` H${level}` : ''}${cellLabel(model, p)} "${text}"${own ? ` direct: ${own}` : ''}`;
}

function scopedParagraphs(model: DocxModel, args: StylesViewArgs): { paragraphs: DocxParagraph[]; unknown: string[] } {
    if (typeof args.from === 'string' && args.from) {
        const r = resolveRefs(model, [args.from]);
        const first = r.paragraphs[0];
        return { paragraphs: first ? first.story.paragraphs.slice(first.story.paragraphs.indexOf(first)) : [], unknown: r.unknown };
    }
    const refs = Array.isArray(args.refs) ? args.refs : typeof args.refs === 'string' ? [args.refs] : [];
    const r = resolveRefs(model, refs);
    const tableCells = r.tables.flatMap((n) => tableParagraphs(model, n));
    return { paragraphs: [...new Set([...r.paragraphs, ...cellParagraphs(model, r.cells), ...tableCells])], unknown: r.unknown };
}

function tableParagraphs(model: DocxModel, n: number): DocxParagraph[] {
    const tbl = model.tables[n - 1];
    return tbl ? model.body.paragraphs.filter((p) => isInside(p.el, tbl)) : [];
}

function detail(model: DocxModel, sheet: StyleSheet, args: StylesViewArgs): { text: string; nextCursor: string | null } {
    const { paragraphs, unknown } = scopedParagraphs(model, args);
    const fullText = Array.isArray(args.fields) && args.fields.includes('text');
    const budget = Math.max(2000, Math.floor(inspectCaps().maxChars * 0.9) || Number.MAX_SAFE_INTEGER);
    const lines: string[] = [];
    let chars = 0;
    let at = cursorIndex(args.cursor);
    for (; at < paragraphs.length; at += 1) {
        const line = paragraphLine(model, sheet, paragraphs[at] as DocxParagraph, fullText);
        if (lines.length && chars + line.length > budget) break;
        lines.push(line);
        chars += line.length + 1;
    }
    const styles = [...new Set(paragraphs.map((p) => p.styleId ?? model.styles.defaultParagraph ?? 'Normal'))].slice(0, 8);
    const footer = [
        styles.length ? `styles: ${styles.map((id) => styleLine(sheet, id)).join(' | ')}` : '',
        unknown.length ? `unknown refs: ${unknown.join(', ')}` : '',
    ].filter(Boolean);
    return { text: [...lines, ...footer].join('\n') || 'No paragraphs named.', nextCursor: at < paragraphs.length ? String(at) : null };
}

export function stylesView(model: DocxModel, args: StylesViewArgs = {}): { view: 'styles'; text: string; nextCursor: string | null } {
    const sheet = readStyleSheet(model);
    const scoped = (Array.isArray(args.refs) && args.refs.length > 0) || (typeof args.refs === 'string' && args.refs !== '') || (typeof args.from === 'string' && args.from !== '');
    if (!scoped) return { view: 'styles', text: summary(model, sheet), nextCursor: null };
    return { view: 'styles', ...detail(model, sheet, args) };
}
