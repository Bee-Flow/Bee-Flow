/**
 * Inserting a child element where the schema wants it. Excel refuses (and offers to
 * repair) a part whose children are out of their schema order, so a new <cols>,
 * <mergeCells> or <calcPr> goes before the first existing sibling that must follow it.
 *
 *   insertInOrder(source, parent, local, xml, order)   a Splice; elements the order list
 *                                                     does not name are stepped over
 *   WORKSHEET_ORDER / WORKBOOK_ORDER                  the child order of <worksheet> and <workbook>
 */
import { childElements, type XmlElement } from '../xmlSpans.mts';
import { insertBefore, insertChild, type Splice } from '../xmlEdit.mts';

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

export function insertInOrder(source: string, parent: XmlElement, local: string, xml: string, order: readonly string[]): Splice {
    const rank = order.indexOf(local);
    for (const child of childElements(parent)) {
        const childRank = order.indexOf(child.local);
        if (childRank > rank) return insertBefore(child, xml);
    }
    return insertChild(source, parent, xml, 'end');
}
