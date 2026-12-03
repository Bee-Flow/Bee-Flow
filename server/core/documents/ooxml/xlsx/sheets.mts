/**
 * add_sheet    { name, rows?: [[v, ...], ...] }   a new worksheet after the last sheet, with
 *                                               the rows written from A1 down
 * rename_sheet { sheet, name }                  the sheet renamed, and every formula, defined
 *                                               name, chart series, table formula, pivot source
 *                                               and internal hyperlink that names it rewritten
 *
 * Sheet names follow Excel's rules: 1 to 31 characters, none of : \ / ? * [ ], not
 * starting or ending with an apostrophe, not "History", and unique ignoring case.
 */
import { appendRows } from './appendRows.mts';
import { XlsxRefusal, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { sheetRef } from './sheetRef.mts';
import { rewriteFormulaSites } from './formulaSites.mts';
import { renameSheetInFormula } from './formulaRewrite.mts';
import { findSheet, OFFICE_REL_NS, REL_TYPE_BASE, SPREADSHEET_NS } from './workbook.mts';
import { escapeAttribute, firstChild, insertChild, prefixFor, setAttribute, childElements } from '../xmlSpans.mts';

const FORBIDDEN = ':\\/?*[]';
const WORKSHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

/** The sentence that says why `name` cannot be a sheet name, or null. */
export function sheetNameProblem(name: unknown): string | null {
    if (typeof name !== 'string' || !name.trim()) return 'A sheet needs a name.';
    if (name.length > 31) return `"${name}" is longer than the 31 characters a sheet name may have.`;
    for (const ch of name) if (FORBIDDEN.includes(ch) || ch.charCodeAt(0) < 0x20) return `A sheet name cannot contain ${ch === ' ' ? 'that character' : ch}; Excel does not allow : \\ / ? * [ or ].`;
    if (name.startsWith("'") || name.endsWith("'")) return 'A sheet name cannot start or end with an apostrophe.';
    if (name.toLowerCase() === 'history') return '"History" is a name Excel keeps for itself.';
    return null;
}

function assertNewName(ctx: XlsxEditContext, name: unknown, except?: string): string {
    const problem = sheetNameProblem(name);
    if (problem) throw new XlsxRefusal(problem);
    const existing = findSheet(ctx.workbook(), name as string);
    if (existing && existing.name !== except) throw new XlsxRefusal(`There is already a sheet called "${existing.name}".`);
    return name as string;
}

function freePartName(ctx: XlsxEditContext): string {
    for (let n = 1; ; n += 1) {
        const name = `xl/worksheets/sheet${n}.xml`;
        if (!ctx.draft.hasPart(name)) return name;
    }
}

function emptySheetXml(): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        + `<worksheet xmlns="${SPREADSHEET_NS}" xmlns:r="${OFFICE_REL_NS}">`
        + '<dimension ref="A1"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>'
        + '<sheetData/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
}

export function addSheet(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    if (ctx.draft.pkg.format.strict) throw new XlsxRefusal('This workbook is saved in the "Strict Open XML" format, where adding sheets is not supported.');
    const name = assertNewName(ctx, args.name);
    const wb = ctx.workbook();
    const part = freePartName(ctx);
    const relId = ctx.draft.addPart(part, emptySheetXml(), { contentType: WORKSHEET_TYPE, relationship: { source: wb.part, type: `${REL_TYPE_BASE}worksheet` } }) as string;
    const doc = ctx.draft.xml(wb.part);
    const sheets = firstChild(doc.root, 'sheets');
    if (!sheets) throw new XlsxRefusal('This workbook has no list of sheets to add to.');
    const p = doc.root.prefix ? `${doc.root.prefix}:` : '';
    const rel = prefixFor(sheets, OFFICE_REL_NS);
    const relAttr = rel ? `${rel}:id="${relId}"` : `xmlns:r="${OFFICE_REL_NS}" r:id="${relId}"`;
    const sheetId = Math.max(0, ...wb.sheets.map((s) => s.sheetId)) + 1;
    ctx.draft.splice(wb.part, [insertChild(doc.source, sheets, `<${p}sheet name="${escapeAttribute(name)}" sheetId="${sheetId}" ${relAttr}/>`, 'end')]);
    ctx.workbookChanged();
    const rows = args.rows;
    if (Array.isArray(rows) && rows.length) appendRows(ctx, { sheet: name, rows });
    else if (rows !== undefined && !Array.isArray(rows)) throw new XlsxRefusal('"rows" must be a list of rows.');
    const count = Array.isArray(rows) ? rows.length : 0;
    return { summary: `Added the sheet "${name}"${count ? ` with ${count} row${count === 1 ? '' : 's'}` : ''}.`, refs: [sheetRef(name)], show: 'sheet', after: [] };
}

export function renameSheet(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const entry = ctx.sheet(args.sheet);
    const name = assertNewName(ctx, args.name, entry.name);
    if (name === entry.name) return { summary: `The sheet is already called "${name}".` };
    const wb = ctx.workbook();
    const doc = ctx.draft.xml(wb.part);
    const sheets = firstChild(doc.root, 'sheets');
    const el = sheets ? childElements(sheets, 'sheet')[entry.index] : undefined;
    if (!el) throw new XlsxRefusal(`The sheet "${entry.name}" could not be found in the workbook.`);
    ctx.draft.splice(wb.part, [setAttribute(doc.source, el, 'name', name)]);
    const from = entry.name;
    const report = rewriteFormulaSites(ctx.draft, wb, {
        formula: (text) => renameSheetInFormula(text, from, name),
        sheetName: (sheet) => (sheet.toLowerCase() === from.toLowerCase() ? name : null),
    });
    ctx.workbookChanged();
    const warnings = report.unreadable ? [`${report.unreadable} formula${report.unreadable === 1 ? '' : 's'} could not be read and ${report.unreadable === 1 ? 'was' : 'were'} left as ${report.unreadable === 1 ? 'it was' : 'they were'}; check whether they name the old sheet.`] : [];
    return { summary: `Renamed the sheet "${from}" to "${name}"${report.formulas ? `; ${report.formulas} formula${report.formulas === 1 ? '' : 's'} and references updated` : ''}.`, warnings, refs: [sheetRef(name)], show: 'sheet', after: [] };
}
