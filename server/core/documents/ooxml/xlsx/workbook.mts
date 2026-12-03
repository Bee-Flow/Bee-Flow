/**
 * The workbook part of an .xlsx/.xlsm: its sheets in workbook order (with the part
 * that holds each), defined names, the date system, protection, and the parts the
 * workbook links to (shared strings, styles, calculation chain, external links,
 * pivot caches).
 *
 *   readWorkbook(draft)       WorkbookInfo, read from the draft's current texts
 *   findSheet(info, name)     a sheet by name, ignoring case (as Excel compares them)
 *   relTypeIs(type, suffix)   a relationship type by its last segment, in either the
 *                             transitional or the strict namespace
 */
import type { XlsxDraft } from './draft.mts';
import { attributeValue, childElements, firstChild, textContent, type XmlElement } from '../xmlSpans.mts';

export type SheetState = 'visible' | 'hidden' | 'veryHidden';
export type SheetKind = 'worksheet' | 'chartsheet' | 'dialogsheet' | 'macrosheet' | 'unknown';

export interface SheetEntry {
    name: string;
    sheetId: number;
    relId: string;
    state: SheetState;
    kind: SheetKind;
    /** The part holding the sheet; null when the relationship is missing. */
    part: string | null;
    /** 0-based position in the workbook (localSheetId of defined names). */
    index: number;
}

export interface DefinedName {
    name: string;
    /** The sheet index for a sheet-scoped name. */
    localSheetId: number | null;
    hidden: boolean;
    formula: string;
}

export interface WorkbookInfo {
    part: string;
    sheets: SheetEntry[];
    definedNames: DefinedName[];
    date1904: boolean;
    workbookProtected: boolean;
    sharedStringsPart: string | null;
    stylesPart: string | null;
    calcChainPart: string | null;
    externalLinkParts: string[];
    pivotCacheParts: string[];
}

export const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const OFFICE_REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL_TYPE_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

/** True when a relationship type ends in "/<suffix>". */
export function relTypeIs(type: string, suffix: string): boolean {
    return type.endsWith(`/${suffix}`);
}

function sheetState(value: string | undefined): SheetState {
    return value === 'hidden' || value === 'veryHidden' ? value : 'visible';
}

const KINDS: readonly SheetKind[] = ['worksheet', 'chartsheet', 'dialogsheet', 'macrosheet'];

function kindOf(type: string | undefined): SheetKind {
    if (!type) return 'unknown';
    return KINDS.find((k) => relTypeIs(type, k)) ?? (relTypeIs(type, 'xlMacrosheet') ? 'macrosheet' : 'unknown');
}

/** An r:id-style attribute in the relationships namespace, whatever its prefix. */
export function relIdOf(el: XmlElement): string | undefined {
    return el.attributes.find((a) => a.local === 'id' && (a.uri === OFFICE_REL_NS || a.uri.endsWith('/relationships')))?.value;
}

function readSheets(root: XmlElement, rels: Map<string, { type: string; partName: string | null }>): SheetEntry[] {
    const list = firstChild(root, 'sheets');
    if (!list) return [];
    return childElements(list, 'sheet').map((el, index) => {
        const relId = relIdOf(el) ?? '';
        const rel = rels.get(relId);
        return {
            name: attributeValue(el, 'name') ?? '',
            sheetId: Number(attributeValue(el, 'sheetId') ?? 0),
            relId,
            state: sheetState(attributeValue(el, 'state')),
            kind: kindOf(rel?.type),
            part: rel?.partName ?? null,
            index,
        };
    });
}

function readDefinedNames(root: XmlElement): DefinedName[] {
    const list = firstChild(root, 'definedNames');
    if (!list) return [];
    return childElements(list, 'definedName').map((el) => {
        const local = attributeValue(el, 'localSheetId');
        return {
            name: attributeValue(el, 'name') ?? '',
            localSheetId: local === undefined ? null : Number(local),
            hidden: attributeValue(el, 'hidden') === '1' || attributeValue(el, 'hidden') === 'true',
            formula: textContent(el),
        };
    });
}

function isTrue(value: string | undefined): boolean {
    return value === '1' || value === 'true';
}

export function readWorkbook(draft: XlsxDraft): WorkbookInfo {
    const part = draft.pkg.format.mainPart;
    const root = draft.xml(part).root;
    const rels = new Map<string, { type: string; partName: string | null }>();
    const relList = draft.relationships(part);
    const workbookPr = firstChild(root, 'workbookPr');
    for (const r of relList) rels.set(r.id, { type: r.type, partName: r.external ? null : r.partName });
    const first = (suffix: string): string | null => relList.find((r) => !r.external && relTypeIs(r.type, suffix))?.partName ?? null;
    const all = (suffix: string): string[] => relList.filter((r) => !r.external && relTypeIs(r.type, suffix) && r.partName).map((r) => r.partName as string);
    return {
        part,
        sheets: readSheets(root, rels),
        definedNames: readDefinedNames(root),
        date1904: isTrue(workbookPr ? attributeValue(workbookPr, 'date1904') : undefined),
        workbookProtected: Boolean(firstChild(root, 'workbookProtection')),
        sharedStringsPart: first('sharedStrings'),
        stylesPart: first('styles'),
        calcChainPart: first('calcChain'),
        externalLinkParts: all('externalLink'),
        pivotCacheParts: all('pivotCacheDefinition'),
    };
}

export function findSheet(info: WorkbookInfo, name: string): SheetEntry | undefined {
    const lower = name.toLowerCase();
    return info.sheets.find((s) => s.name.toLowerCase() === lower);
}
