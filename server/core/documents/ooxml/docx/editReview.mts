/**
 * What a Word formatting edit did, read from the changed document (docx.edit result):
 *
 *   after     at most 20 compact lines in the styles view's words: the changed styles as they now
 *             resolve, the direct-formatting density after a clear, changed tables and page setup,
 *             changed paragraphs (one without a stable w14:paraId under its ordinal id, see
 *             paragraphLines), pictures
 *   changed   the refs the client outlines: stable paragraph refs and tables ("t2")
 */
import type { OoxmlPackage } from '../package.mts';
import { cm, densityOf, sectionFacts, tableFacts } from './docFacts.mts';
import type { WordChanges } from './formatContext.mts';
import { openDocx, type DocxModel } from './model.mts';
import { readStyleSheet, styleLabel, findStyle, type StyleSheet } from './styleSheet.mts';
import { paragraphLine, styleLine } from './stylesView.mts';

const MAX_LINES = 20;
const stable = (id: string): boolean => !id.includes('@');

export interface WordReview { after: string[]; changed: string[] }

function densityLine(model: DocxModel, sheet: StyleSheet): string {
    const d = densityOf(model, sheet.theme);
    const share = d.paragraphs ? Math.round((d.direct / d.paragraphs) * 100) : 0;
    return `direct formatting now: ${share}% of ${d.paragraphs} text paragraphs`;
}

function tableLines(model: DocxModel, sheet: StyleSheet, tables: ReadonlySet<number>): string[] {
    return tableFacts(model).filter((t) => tables.has(t.index)).map((t) => {
        const style = t.styleId ? styleLabel(findStyle(sheet, t.styleId), t.styleId) : 'no style';
        return `${t.ref} ${t.rows}×${t.columns} ${style}${t.directBorders ? ' +direct borders' : ''}`;
    });
}

function sectionLines(model: DocxModel, sections: ReadonlySet<number>): string[] {
    return sectionFacts(model).filter((s) => sections.has(s.number)).map((s) => {
        const m = s.margins;
        return `page s${s.number}: ${s.sizeName ?? 'custom'} ${s.landscape ? 'landscape' : 'portrait'}, margins l${cm(m.left)} t${cm(m.top)} r${cm(m.right)} b${cm(m.bottom)}, text width ${cm(s.textWidth)}`;
    });
}

/**
 * The changed paragraphs as they now read. A paragraph without a stable id is named by its place, read in the
 * changed document under the id of the version before; the office_edit answer gives those ids the new version's
 * hash, or leaves the line out when paragraphs moved (integrations/officeEditAnswer.mts withNewParagraphIds).
 */
function paragraphLines(model: DocxModel, sheet: StyleSheet, ids: readonly string[], room: number): string[] {
    const known = ids.map((id) => model.paragraphs.get(id)).filter((p) => p !== undefined);
    const lines = known.slice(0, Math.max(0, room)).map((p) => paragraphLine(model, sheet, p, false));
    const rest = ids.length - lines.length;
    if (rest > 0) lines.push(`+${rest} more changed paragraphs${ids.some((id) => !stable(id)) ? ' (their ids change with this version: inspect again for ids)' : ''}`);
    return lines;
}

export function reviewWordEdit(pkg: OoxmlPackage, changes: WordChanges): WordReview {
    const model = openDocx(pkg);
    const sheet = readStyleSheet(model);
    const ids = [...changes.paragraphs].map((p) => p.id);
    const head = [
        ...[...changes.styles].map((id) => `style ${styleLine(sheet, id)}`),
        ...(changes.cleared ? [densityLine(model, sheet)] : []),
        ...tableLines(model, sheet, changes.tables),
        ...sectionLines(model, changes.sections),
        ...changes.notes,
    ];
    const after = [...head, ...paragraphLines(model, sheet, ids, MAX_LINES - head.length - 1)].slice(0, MAX_LINES);
    const changed = [...ids.filter(stable).map((id) => `p:${id}`), ...[...changes.tables].map((n) => `t${n}`)];
    return { after, changed: changed.slice(0, 500) };
}
