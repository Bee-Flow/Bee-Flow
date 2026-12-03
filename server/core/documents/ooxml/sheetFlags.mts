/**
 * Workbook facts read from the parts alone: which sheets are hidden or very
 * hidden, whether the workbook structure and which sheets are protected, and
 * which sheets hold hidden rows or columns. A sheet is read as a stream, so a
 * large one costs time, not a tree.
 */
import type { OoxmlPackage } from './package.mts';
import { childElements, firstChild, getAttributeNS, walkXml, type XmlElement } from './xmlSpans.mts';

const X_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface SheetFlags {
    hiddenSheets: Array<{ name: string; state: 'hidden' | 'veryHidden' }>;
    protectedSheets: string[];
    workbookStructureLocked: boolean;
    sheetsWithHiddenRows: string[];
    sheetsWithHiddenColumns: string[];
}

function isTrue(value: string | undefined): boolean {
    return value === '1' || value === 'true';
}

function attr(el: XmlElement, name: string): string | undefined {
    return el.attributes.find((a) => a.name === name)?.value;
}

interface SheetScan {
    protected: boolean;
    hiddenRows: boolean;
    hiddenColumns: boolean;
}

function scanSheet(pkg: OoxmlPackage, part: string): SheetScan {
    const out: SheetScan = { protected: false, hiddenRows: false, hiddenColumns: false };
    walkXml(pkg.readText(part), {
        open(el) {
            if (el.uri !== X_MAIN) return;
            if (el.depth === 1 && el.local === 'sheetProtection' && isTrue(attr(el, 'sheet'))) out.protected = true;
            if (el.depth === 2 && el.local === 'row' && isTrue(attr(el, 'hidden'))) out.hiddenRows = true;
            if (el.depth === 2 && el.local === 'col' && isTrue(attr(el, 'hidden'))) out.hiddenColumns = true;
        },
    }, { partName: part });
    return out;
}

export function sheetFlags(pkg: OoxmlPackage): SheetFlags {
    const out: SheetFlags = { hiddenSheets: [], protectedSheets: [], workbookStructureLocked: false, sheetsWithHiddenRows: [], sheetsWithHiddenColumns: [] };
    const root = pkg.readXml(pkg.format.mainPart).root;
    const protection = firstChild(root, 'workbookProtection', X_MAIN);
    out.workbookStructureLocked = Boolean(protection) && isTrue(protection ? attr(protection, 'lockStructure') : undefined);
    const parts = new Map(pkg.relationships(pkg.format.mainPart).map((r) => [r.id, r.partName]));
    const sheets = firstChild(root, 'sheets', X_MAIN);
    for (const sheet of sheets ? childElements(sheets, 'sheet', X_MAIN) : []) {
        const name = attr(sheet, 'name') ?? '';
        const state = attr(sheet, 'state');
        if (state === 'hidden' || state === 'veryHidden') out.hiddenSheets.push({ name, state });
        const target = parts.get(getAttributeNS(sheet, R, 'id')?.value ?? '');
        const part = target ? pkg.resolvePart(target) : undefined;
        if (!part) continue;
        const scan = scanSheet(pkg, part);
        if (scan.protected) out.protectedSheets.push(name);
        if (scan.hiddenRows) out.sheetsWithHiddenRows.push(name);
        if (scan.hiddenColumns) out.sheetsWithHiddenColumns.push(name);
    }
    return out;
}
