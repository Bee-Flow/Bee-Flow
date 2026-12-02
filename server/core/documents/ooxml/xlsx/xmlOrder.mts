/**
 * The child order of the SpreadsheetML elements this package inserts into. Excel refuses
 * (and offers to repair) a part whose children are out of their schema order, so a new
 * <cols>, <mergeCells> or <calcPr> goes before the first existing sibling that must follow it
 * (insertInOrder, from ../xmlOrder.mts).
 *
 *   WORKSHEET_ORDER / WORKBOOK_ORDER   the child order of <worksheet> and <workbook> (local names)
 *   XLSX_ORDERS                        the same as order tables, for orderIssues (../xmlOrder.mts)
 */
import { orderTable, type OrderTable } from '../xmlOrder.mts';

export { insertInOrder } from '../xmlOrder.mts';

export const WORKSHEET_ORDER = [
    'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'sheetCalcPr', 'sheetProtection',
    'protectedRanges', 'scenarios', 'autoFilter', 'sortState', 'dataConsolidate', 'customSheetViews', 'mergeCells',
    'phoneticPr', 'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup',
    'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing',
    'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts',
    'extLst',
];

export const WORKBOOK_ORDER = [
    'fileVersion', 'fileSharing', 'workbookPr', 'workbookProtection', 'bookViews', 'sheets', 'functionGroups',
    'externalReferences', 'definedNames', 'calcPr', 'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr',
    'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst',
];

const qualified = (names: readonly string[]): string[] => names.map((name) => `x:${name}`);

export const XLSX_ORDERS: readonly OrderTable[] = [
    orderTable(['x:worksheet'], qualified(WORKSHEET_ORDER)),
    orderTable(['x:workbook'], qualified(WORKBOOK_ORDER)),
];
