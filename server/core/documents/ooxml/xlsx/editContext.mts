/**
 * The state one xlsx edit call shares between its operations: the draft of part
 * texts (./draft.mts), the workbook as it currently reads, the shared strings and
 * styles writers, the sheets by name, and whether Excel has to recalculate the
 * workbook when it opens the result.
 *
 * An operation that cannot be done throws XlsxRefusal with a plain sentence; the
 * call then changes nothing (./edit.mts).
 */
import { OfficeFileError } from '../errors.mts';
import type { OoxmlPackage } from '../package.mts';
import { insertInOrder, WORKBOOK_ORDER } from './xmlOrder.mts';
import { XlsxDraft } from './draft.mts';
import { SharedStringsWriter } from './sharedStrings.mts';
import { scanSheet, type ScanOptions, type SheetScan } from './sheetScan.mts';
import { writeCachedResults } from './cachedResults.mts';
import type { CellRange } from './cellRef.mts';
import { StylesBook } from './styles.mts';
import { findSheet, readWorkbook, type SheetEntry, type WorkbookInfo } from './workbook.mts';
import { attributeValue, firstChild, setAttribute, walkXml } from '../xmlSpans.mts';

export class XlsxRefusal extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'XlsxRefusal';
    }
}

/** A refusal about an operation's arguments: answered with the operation's signature and an example. */
export class XlsxArgError extends XlsxRefusal {
    constructor(message: string) {
        super(message);
        this.name = 'XlsxArgError';
    }
}

/** A finding about the changed workbook, tied to cells ("Data!B5"). */
export interface XlsxIssue { ref: string; kind: string; detail: string }

export interface OpOutcome {
    summary: string;
    warnings?: string[];
    /** What the operation changed, in the ref grammar ("Data!B2:D9", "Data!B:D", "Data"). */
    refs?: string[];
    /** How the lines after the edit show the refs: their values read back, or `after` as given. */
    show?: 'values' | 'sheet';
    /** Lines the operation writes itself (show 'sheet'). */
    after?: string[];
    issues?: XlsxIssue[];
}

/** Ends a walk early; an OfficeFileError so the walker passes it through unchanged. */
class FoundFormula extends OfficeFileError {
    constructor() {
        super('invalid_job', 'stop', 'stop');
    }
}

/** True when a worksheet text holds a formula (stops at the first one). */
function sheetHasFormula(source: string): boolean {
    try {
        walkXml(source, { open: (el) => { if (el.local === 'f' && el.depth === 4) throw new FoundFormula(); } });
    } catch (err) {
        if (err instanceof FoundFormula) return true;
        throw err;
    }
    return false;
}

export class XlsxEditContext {
    readonly draft: XlsxDraft;
    readonly acknowledged: ReadonlySet<string>;
    /** Excel recalculates every formula when it opens the result (set by changes formulas may read). */
    recalc = false;
    #strings: SharedStringsWriter | null | undefined;
    #styles: StylesBook | null | undefined;
    #anyFormula: boolean | undefined;
    #workbook: WorkbookInfo | null = null;
    readonly #changedSheets = new Set<string>();
    /** Per worksheet part, the ranges operations wrote values or formulas into ('all': not told). */
    readonly #written = new Map<string, CellRange[] | 'all'>();

    /** sha256 -> part of the pictures the package already holds (a picture is stored once). */
    readonly media: ReadonlyMap<string, string>;
    /** sha256 -> part of the pictures this edit added. */
    readonly pictures = new Map<string, string>();

    constructor(pkg: OoxmlPackage, acknowledged: readonly string[] = [], media: ReadonlyMap<string, string> = new Map()) {
        this.draft = new XlsxDraft(pkg);
        this.acknowledged = new Set(acknowledged);
        this.media = media;
    }

    workbook(): WorkbookInfo {
        if (!this.#workbook) this.#workbook = readWorkbook(this.draft);
        return this.#workbook;
    }

    /** Called after the workbook part or its relationships changed. */
    workbookChanged(): void {
        this.#workbook = null;
    }

    /**
     * A worksheet by name (any case); without a name the workbook's only worksheet. Refuses a missing
     * sheet, a missing name in a workbook of several worksheets (naming them) and a sheet without cells.
     */
    sheet(name: unknown): SheetEntry & { part: string } {
        const wb = this.workbook();
        if (typeof name !== 'string' || !name) {
            const worksheets = wb.sheets.filter((s) => s.kind === 'worksheet');
            if (worksheets.length !== 1) throw new XlsxRefusal(`Say which sheet to change: ${worksheets.map((s) => `"${s.name}"`).join(', ')}.`);
            return this.sheet((worksheets[0] as SheetEntry).name);
        }
        const entry = findSheet(wb, name);
        if (!entry) throw new XlsxRefusal(`There is no sheet called "${name}". The sheets are: ${wb.sheets.map((s) => s.name).join(', ')}.`);
        if (entry.kind !== 'worksheet' || !entry.part || !this.draft.hasPart(entry.part)) {
            throw new XlsxRefusal(`"${entry.name}" is a ${entry.kind === 'chartsheet' ? 'chart sheet' : 'special sheet'} without cells, so it cannot be changed this way.`);
        }
        return entry as SheetEntry & { part: string };
    }

    scan(part: string, options: ScanOptions = {}): SheetScan {
        return scanSheet(this.draft.text(part), { ...options, partName: part });
    }

    strings(): SharedStringsWriter | null {
        if (this.#strings === undefined) {
            const part = this.workbook().sharedStringsPart;
            this.#strings = part && this.draft.hasPart(part) ? new SharedStringsWriter(this.draft, part) : null;
        }
        return this.#strings;
    }

    styles(): StylesBook | null {
        if (this.#styles === undefined) {
            const part = this.workbook().stylesPart;
            this.#styles = part && this.draft.hasPart(part) ? new StylesBook(this.draft, part) : null;
        }
        return this.#styles;
    }

    requireStyles(): StylesBook {
        const book = this.styles();
        if (!book) throw new XlsxRefusal('This workbook has no style information, so formatting cannot be added to it.');
        return book;
    }

    /** True when any worksheet of the workbook holds a formula. */
    hasAnyFormula(): boolean {
        if (this.#anyFormula === undefined) {
            this.#anyFormula = this.workbook().sheets.some((s) => s.kind === 'worksheet' && s.part && this.draft.hasPart(s.part) && sheetHasFormula(this.draft.text(s.part)));
        }
        return this.#anyFormula;
    }

    /**
     * Called by an operation that wrote values or formulas into the sheet in `part`, with the
     * ranges it wrote; without them every formula that can read the sheet is computed again.
     */
    valuesChanged(part: string, wroteFormula: boolean, ranges?: readonly CellRange[]): void {
        this.#changedSheets.add(part);
        const known = this.#written.get(part);
        if (!ranges || known === 'all') this.#written.set(part, 'all');
        else this.#written.set(part, [...(known ?? []), ...ranges]);
        if (wroteFormula) this.#anyFormula = true;
        if (wroteFormula || this.hasAnyFormula()) this.recalc = true;
    }

    /**
     * Pending shared strings written; when formulas have to be recalculated, the results the
     * edit made stale written again where the product can compute them, removed elsewhere
     * (./cachedResults.mts), and Excel told to recalculate. Returns the refs of the cells
     * whose stored result changed.
     */
    finish(): string[] {
        this.#strings?.flush();
        if (!this.recalc) return [];
        const moved = writeCachedResults(this.draft, this.workbook(), this.#changedSheets, { written: this.#written });
        this.#markRecalc();
        return moved;
    }

    /** calcChain removed (Excel rebuilds it) and fullCalcOnLoad set on calcPr. */
    #markRecalc(): void {
        const wb = this.workbook();
        if (wb.calcChainPart && this.draft.hasPart(wb.calcChainPart)) this.draft.removePart(wb.calcChainPart);
        const doc = this.draft.xml(wb.part);
        const calcPr = firstChild(doc.root, 'calcPr');
        if (calcPr) {
            if (attributeValue(calcPr, 'fullCalcOnLoad') !== '1') this.draft.splice(wb.part, [setAttribute(doc.source, calcPr, 'fullCalcOnLoad', '1')]);
            return;
        }
        const p = doc.root.prefix ? `${doc.root.prefix}:` : '';
        this.draft.splice(wb.part, [insertInOrder(doc.source, doc.root, 'calcPr', `<${p}calcPr fullCalcOnLoad="1"/>`, WORKBOOK_ORDER)]);
    }
}
