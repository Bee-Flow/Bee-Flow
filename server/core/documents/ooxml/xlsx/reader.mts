/**
 * Read access to a workbook for the views (inspect, cells text, selection, grid, the
 * lines after an edit): the workbook part, the styles, the shared strings (read once,
 * on first use), the theme colours and the resolved cell looks.
 *
 *   const reader = new WorkbookReader(draft)        an XlsxDraft over the package (or an edit's draft)
 *   reader.envOf(scan)                              the value reader for one scanned sheet
 *   reader.looks.of(xfIndex)                        ./cellLook.mts
 *   reader.worksheet(name?)                         a worksheet by name (any case), or the first
 *                                                   visible one; a sentence when there is none
 */
import type { ReadEnv } from './cellRead.mts';
import { CellLooks } from './cellLook.mts';
import type { XlsxDraft } from './draft.mts';
import { readSharedStrings } from './sharedStrings.mts';
import type { SheetScan } from './sheetScan.mts';
import { StylesBook } from './styles.mts';
import { readThemeColors } from './themeColors.mts';
import { findSheet, readWorkbook, type SheetEntry, type WorkbookInfo } from './workbook.mts';

export type Worksheet = SheetEntry & { part: string };

export class WorkbookReader {
    readonly draft: XlsxDraft;
    readonly wb: WorkbookInfo;
    readonly styles: StylesBook | null;
    #strings: string[] | null = null;
    #looks: CellLooks | null = null;
    readonly #pending: { textAt(i: number): string | undefined } | null;

    /** `pending`: an edit's shared strings writer, so strings it has not written yet are read too. */
    constructor(draft: XlsxDraft, pending: { textAt(i: number): string | undefined } | null = null) {
        this.draft = draft;
        this.#pending = pending;
        this.wb = readWorkbook(draft);
        const stylesPart = this.wb.stylesPart;
        this.styles = stylesPart && draft.hasPart(stylesPart) ? new StylesBook(draft, stylesPart) : null;
    }

    stringAt(i: number): string | undefined {
        if (this.#pending) return this.#pending.textAt(i);
        if (!this.#strings) {
            const part = this.wb.sharedStringsPart;
            this.#strings = part && this.draft.hasPart(part) ? readSharedStrings(this.draft.text(part), part).items : [];
        }
        return this.#strings[i];
    }

    envOf(scan: SheetScan): ReadEnv {
        return { stringAt: (i) => this.stringAt(i), styles: this.styles, date1904: this.wb.date1904, shared: scan.shared };
    }

    get looks(): CellLooks {
        this.#looks ??= new CellLooks(this.styles, readThemeColors(this.draft, this.wb));
        return this.#looks;
    }

    /** A worksheet with cells by name, or (no name) the first visible one; else a sentence. */
    worksheet(name?: unknown): Worksheet | string {
        const { wb } = this;
        const entry = name === undefined || name === null || name === ''
            ? wb.sheets.find((s) => s.kind === 'worksheet' && s.state === 'visible') ?? wb.sheets.find((s) => s.kind === 'worksheet')
            : findSheet(wb, String(name));
        if (!entry) return `There is no sheet called "${String(name)}". The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.`;
        if (entry.kind !== 'worksheet' || !entry.part || !this.draft.hasPart(entry.part)) return `"${entry.name}" is a chart sheet or special sheet without cells.`;
        return entry as Worksheet;
    }
}
