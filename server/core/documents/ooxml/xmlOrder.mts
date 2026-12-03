/**
 * The order the schema demands for the children of an element. Office refuses (and
 * offers to repair) a part whose children are out of their schema order, so a new
 * child goes before the first existing sibling that must follow it, and a rebuilt
 * element (./elementPatch.mts) writes its new children in that order.
 *
 *   insertInOrder(source, parent, local, xml, order)   a Splice; `order` lists local names, elements it
 *                                                     does not name are stepped over (SpreadsheetML)
 *   orderTable(parents, entries)                      a table: canonical names ("a:ln") in schema order; an
 *                                                     entry { choice } is an exclusive choice (setting one
 *                                                     member removes the others), { any } members that share
 *                                                     a rank and may repeat in any order
 *   SCHEMA_ORDERS / orderFor(el)                      the DrawingML, PresentationML and WordprocessingML tables
 *   rankOf(table, uri, local) / choiceOf(table, uri, local)
 *   insertInSchemaOrder(source, parent, { uri, local }, xml, table?)   insertInOrder by namespace and table
 *   orderIssues(root, tables)                         every pair of children out of order below `root`
 *   splitName(canonical)                              "a:ln" -> { uri, local, prefix }
 *
 * Canonical prefixes (NS): a DrawingML, p PresentationML, w WordprocessingML, r relationships,
 * pic DrawingML picture, wp Word drawing, x SpreadsheetML. A table matches by namespace URI, so a
 * part that binds another prefix to the same namespace is ordered the same way.
 */
import { childElements, type XmlElement } from './xmlSpans.mts';
import { insertBefore, insertChild, type Splice } from './xmlEdit.mts';

export const NS: Readonly<Record<string, string>> = {
    a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
    p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
    w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
    wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    x: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    mc: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
    m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
};

export interface QName { prefix: string; uri: string; local: string }

/** "a:ln" -> its canonical prefix, namespace and local name; a name without a prefix has no namespace. */
export function splitName(canonical: string): QName {
    const colon = canonical.indexOf(':');
    if (colon < 0) return { prefix: '', uri: '', local: canonical };
    const prefix = canonical.slice(0, colon);
    const uri = NS[prefix];
    if (uri === undefined) throw new Error(`xmlOrder: unknown canonical prefix in "${canonical}"`);
    return { prefix, uri, local: canonical.slice(colon + 1) };
}

export function nameKey(uri: string, local: string): string {
    return `${uri} ${local}`;
}

export type OrderEntry = string | { choice: readonly string[] } | { any: readonly string[] };

export interface OrderTable {
    /** Canonical names of the elements this table orders ("p:spPr"). */
    parents: readonly string[];
    /** nameKey -> rank; members of a choice or an `any` group share a rank. */
    ranks: ReadonlyMap<string, number>;
    /** nameKey -> the canonical names of its exclusive choice. */
    choices: ReadonlyMap<string, readonly string[]>;
}

export function orderTable(parents: readonly string[], entries: readonly OrderEntry[]): OrderTable {
    const ranks = new Map<string, number>();
    const choices = new Map<string, readonly string[]>();
    entries.forEach((entry, rank) => {
        const names = typeof entry === 'string' ? [entry] : 'choice' in entry ? entry.choice : entry.any;
        for (const name of names) {
            const { uri, local } = splitName(name);
            ranks.set(nameKey(uri, local), rank);
            if (typeof entry !== 'string' && 'choice' in entry) choices.set(nameKey(uri, local), entry.choice);
        }
    });
    return { parents, ranks, choices };
}

/** The rank of a child in `table`, or -1 when the table does not name it. */
export function rankOf(table: OrderTable, uri: string, local: string): number {
    return table.ranks.get(nameKey(uri, local)) ?? -1;
}

/** The exclusive choice a child belongs to (canonical names, itself included), if any. */
export function choiceOf(table: OrderTable, uri: string, local: string): readonly string[] | undefined {
    return table.choices.get(nameKey(uri, local));
}

/* ---------------------------------------------------------------- DrawingML */

const FILL = { choice: ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill'] };
const EFFECT = { choice: ['a:effectLst', 'a:effectDag'] };
const COLOR = { choice: ['a:scrgbClr', 'a:srgbClr', 'a:hslClr', 'a:sysClr', 'a:schemeClr', 'a:prstClr'] };

/** CT_ShapeProperties. */
const SHAPE_PROPERTIES = orderTable(['p:spPr', 'pic:spPr', 'a:spPr'], [
    'a:xfrm', { choice: ['a:custGeom', 'a:prstGeom'] }, FILL, 'a:ln', EFFECT, 'a:scene3d', 'a:sp3d', 'a:extLst',
]);

/** CT_GroupShapeProperties. */
const GROUP_SHAPE_PROPERTIES = orderTable(['p:grpSpPr', 'a:grpSpPr'], ['a:xfrm', FILL, EFFECT, 'a:scene3d', 'a:extLst']);

/** CT_GroupTransform2D and CT_Transform2D. */
const TRANSFORM = orderTable(['a:xfrm', 'p:xfrm'], ['a:off', 'a:ext', 'a:chOff', 'a:chExt']);

/** CT_LineProperties. */
const LINE = orderTable(['a:ln'], [
    { choice: ['a:noFill', 'a:solidFill', 'a:gradFill', 'a:pattFill'] },
    { choice: ['a:prstDash', 'a:custDash'] },
    { choice: ['a:round', 'a:bevel', 'a:miter'] },
    'a:headEnd', 'a:tailEnd', 'a:extLst',
]);

/** CT_TextCharacterProperties (a run, a paragraph's default and end-of-paragraph run). */
const CHARACTER = orderTable(['a:rPr', 'a:defRPr', 'a:endParaRPr'], [
    'a:ln', FILL, EFFECT, 'a:highlight', { choice: ['a:uLnTx', 'a:uLn'] }, { choice: ['a:uFillTx', 'a:uFill'] },
    'a:latin', 'a:ea', 'a:cs', 'a:sym', 'a:hlinkClick', 'a:hlinkMouseOver', 'a:rtl', 'a:extLst',
]);

/** CT_TextParagraphProperties (a paragraph, and the levels of a list style). */
const PARAGRAPH = orderTable(['a:pPr', 'a:defPPr', ...Array.from({ length: 9 }, (_, n) => `a:lvl${n + 1}pPr`)], [
    'a:lnSpc', 'a:spcBef', 'a:spcAft',
    { choice: ['a:buClrTx', 'a:buClr'] },
    { choice: ['a:buSzTx', 'a:buSzPct', 'a:buSzPts'] },
    { choice: ['a:buFontTx', 'a:buFont'] },
    { choice: ['a:buNone', 'a:buAutoNum', 'a:buChar', 'a:buBlip'] },
    'a:tabLst', 'a:defRPr', 'a:extLst',
]);

/** CT_TextBodyProperties. */
const BODY = orderTable(['a:bodyPr'], [
    'a:prstTxWarp', { choice: ['a:noAutofit', 'a:normAutofit', 'a:spAutoFit'] }, 'a:scene3d',
    { choice: ['a:sp3d', 'a:flatTx'] }, 'a:extLst',
]);

/** CT_TextBody, CT_TextParagraph, CT_RegularTextRun. */
const TEXT_BODY = orderTable(['p:txBody', 'a:txBody'], ['a:bodyPr', 'a:lstStyle', 'a:p']);
const TEXT_PARAGRAPH = orderTable(['a:p'], ['a:pPr', { any: ['a:r', 'a:br', 'a:fld'] }, 'a:endParaRPr']);
const TEXT_RUN = orderTable(['a:r'], ['a:rPr', 'a:t']);
const TEXT_FIELD = orderTable(['a:fld'], ['a:rPr', 'a:pPr', 'a:t']);
const TEXT_BREAK = orderTable(['a:br'], ['a:rPr']);

/** CT_BlipFillProperties (a fill, and the picture of p:pic / pic:pic). */
const BLIP_FILL = orderTable(['a:blipFill', 'p:blipFill', 'pic:blipFill'], [
    'a:blip', 'a:srcRect', { choice: ['a:tile', 'a:stretch'] },
]);

/** CT_TextSpacing (a:lnSpc, a:spcBef, a:spcAft): a percentage or points. */
const TEXT_SPACING = orderTable(['a:lnSpc', 'a:spcBef', 'a:spcAft'], [{ choice: ['a:spcPct', 'a:spcPts'] }]);

const SOLID_FILL = orderTable(['a:solidFill'], [COLOR]);

/** CT_Color: a slot of a theme's colour scheme (a:dk1 ... a:folHlink) holds one colour. */
const COLOR_SLOT = orderTable(
    ['a:dk1', 'a:lt1', 'a:dk2', 'a:lt2', 'a:accent1', 'a:accent2', 'a:accent3', 'a:accent4', 'a:accent5', 'a:accent6', 'a:hlink', 'a:folHlink'],
    [COLOR],
);

/* ---------------------------------------------------------------- PresentationML */

/** CT_Shape, CT_Picture and their non-visual properties. */
const SHAPE = orderTable(['p:sp'], ['p:nvSpPr', 'p:spPr', 'p:style', 'p:txBody', 'p:extLst']);
const PICTURE = orderTable(['p:pic'], ['p:nvPicPr', 'p:blipFill', 'p:spPr', 'p:style', 'p:extLst']);
const NV_SHAPE = orderTable(['p:nvSpPr'], ['p:cNvPr', 'p:cNvSpPr', 'p:nvPr']);
const NV_PICTURE = orderTable(['p:nvPicPr'], ['p:cNvPr', 'p:cNvPicPr', 'p:nvPr']);

/** CT_CommonSlideData, CT_Background, CT_BackgroundProperties. */
const COMMON_SLIDE_DATA = orderTable(['p:cSld'], ['p:bg', 'p:spTree', 'p:custDataLst', 'p:controls', 'p:extLst']);
const BACKGROUND = orderTable(['p:bg'], [{ choice: ['p:bgPr', 'p:bgRef'] }]);
const BACKGROUND_PROPERTIES = orderTable(['p:bgPr'], [FILL, EFFECT, 'p:extLst']);

/** CT_Slide (a slide; layouts and masters add their own children after p:clrMapOvr / p:clrMap). */
const SLIDE = orderTable(['p:sld'], ['p:cSld', 'p:clrMapOvr', 'p:transition', 'p:timing', 'p:extLst']);

/* ---------------------------------------------------------------- WordprocessingML */

/** CT_RPr (EG_RPrBase as the sequence Word writes, then the change record). */
const RUN_PROPERTIES = orderTable(['w:rPr'], [
    'w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:smallCaps', 'w:strike', 'w:dstrike',
    'w:outline', 'w:shadow', 'w:emboss', 'w:imprint', 'w:noProof', 'w:snapToGrid', 'w:vanish', 'w:webHidden',
    'w:color', 'w:spacing', 'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs', 'w:highlight', 'w:u', 'w:effect',
    'w:bdr', 'w:shd', 'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang', 'w:eastAsianLayout',
    'w:specVanish', 'w:oMath', 'w:rPrChange',
]);

/** CT_PPr (CT_PPrBase, then the paragraph mark's run properties, a section break and the change record). */
const PARAGRAPH_PROPERTIES = orderTable(['w:pPr'], [
    'w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr', 'w:widowControl', 'w:numPr',
    'w:suppressLineNumbers', 'w:pBdr', 'w:shd', 'w:tabs', 'w:suppressAutoHyphens', 'w:kinsoku', 'w:wordWrap',
    'w:overflowPunct', 'w:topLinePunct', 'w:autoSpaceDE', 'w:autoSpaceDN', 'w:bidi', 'w:adjustRightInd',
    'w:snapToGrid', 'w:spacing', 'w:ind', 'w:contextualSpacing', 'w:mirrorIndents', 'w:suppressOverlap', 'w:jc',
    'w:textDirection', 'w:textAlignment', 'w:textboxTightWrap', 'w:outlineLvl', 'w:divId', 'w:cnfStyle',
    'w:rPr', 'w:sectPr', 'w:pPrChange',
]);

/** CT_SectPr. */
const SECTION_PROPERTIES = orderTable(['w:sectPr'], [
    { any: ['w:headerReference', 'w:footerReference'] }, 'w:footnotePr', 'w:endnotePr', 'w:type', 'w:pgSz',
    'w:pgMar', 'w:paperSrc', 'w:pgBorders', 'w:lnNumType', 'w:pgNumType', 'w:cols', 'w:formProt', 'w:vAlign',
    'w:noEndnote', 'w:titlePg', 'w:textDirection', 'w:bidi', 'w:rtlGutter', 'w:docGrid', 'w:printerSettings',
    'w:sectPrChange',
]);

/** CT_TblPr. */
const TABLE_PROPERTIES = orderTable(['w:tblPr'], [
    'w:tblStyle', 'w:tblpPr', 'w:tblOverlap', 'w:bidiVisual', 'w:tblStyleRowBandSize', 'w:tblStyleColBandSize',
    'w:tblW', 'w:jc', 'w:tblCellSpacing', 'w:tblInd', 'w:tblBorders', 'w:shd', 'w:tblLayout', 'w:tblCellMar',
    'w:tblLook', 'w:tblCaption', 'w:tblDescription', 'w:tblPrChange',
]);

/** Range markup that may stand between the blocks of a body, a cell or a table (EG_RangeMarkupElements and friends). */
const W_RANGE_MARKUP = [
    'w:bookmarkStart', 'w:bookmarkEnd', 'w:moveFromRangeStart', 'w:moveFromRangeEnd', 'w:moveToRangeStart', 'w:moveToRangeEnd',
    'w:commentRangeStart', 'w:commentRangeEnd', 'w:customXmlInsRangeStart', 'w:customXmlInsRangeEnd', 'w:customXmlDelRangeStart',
    'w:customXmlDelRangeEnd', 'w:customXmlMoveFromRangeStart', 'w:customXmlMoveFromRangeEnd', 'w:customXmlMoveToRangeStart',
    'w:customXmlMoveToRangeEnd', 'w:proofErr', 'w:permStart', 'w:permEnd', 'w:ins', 'w:del', 'w:moveFrom', 'w:moveTo',
];

/** CT_P: the properties first, then any mix of runs and inline markup (EG_PContent). */
const W_PARAGRAPH = orderTable(['w:p'], ['w:pPr', {
    any: [
        ...W_RANGE_MARKUP, 'w:r', 'w:hyperlink', 'w:fldSimple', 'w:sdt', 'w:customXml', 'w:smartTag', 'w:dir', 'w:bdo', 'w:subDoc',
        'm:oMath', 'm:oMathPara', 'mc:AlternateContent',
    ],
}]);

/** CT_R: the properties first, then any mix of run content (EG_RunInnerContent). */
const W_RUN = orderTable(['w:r'], ['w:rPr', {
    any: [
        'w:br', 'w:t', 'w:contentPart', 'w:delText', 'w:instrText', 'w:delInstrText', 'w:noBreakHyphen', 'w:softHyphen', 'w:dayShort',
        'w:monthShort', 'w:yearShort', 'w:dayLong', 'w:monthLong', 'w:yearLong', 'w:annotationRef', 'w:footnoteRef', 'w:endnoteRef',
        'w:separator', 'w:continuationSeparator', 'w:sym', 'w:pgNum', 'w:cr', 'w:tab', 'w:object', 'w:pict', 'w:fldChar', 'w:ruby',
        'w:footnoteReference', 'w:endnoteReference', 'w:commentReference', 'w:drawing', 'w:ptab', 'w:lastRenderedPageBreak',
        'mc:AlternateContent',
    ],
}]);

/** CT_Style. */
const W_STYLE = orderTable(['w:style'], [
    'w:name', 'w:aliases', 'w:basedOn', 'w:next', 'w:link', 'w:autoRedefine', 'w:hidden', 'w:uiPriority', 'w:semiHidden',
    'w:unhideWhenUsed', 'w:qFormat', 'w:locked', 'w:personal', 'w:personalCompose', 'w:personalReply', 'w:rsid', 'w:pPr', 'w:rPr',
    'w:tblPr', 'w:trPr', 'w:tcPr', 'w:tblStylePr',
]);

/** CT_DocDefaults and its two holders. */
const W_DOC_DEFAULTS = orderTable(['w:docDefaults'], ['w:rPrDefault', 'w:pPrDefault']);
const W_RPR_DEFAULT = orderTable(['w:rPrDefault'], ['w:rPr']);
const W_PPR_DEFAULT = orderTable(['w:pPrDefault'], ['w:pPr']);

/**
 * CT_Tbl: the properties, the grid, then the rows. Range markup (bookmarks, comment ranges) may stand
 * before the properties and between rows, so it has no rank here and is stepped over.
 */
const W_TABLE = orderTable(['w:tbl'], ['w:tblPr', 'w:tblGrid', { any: ['w:tr', 'w:customXml', 'w:sdt'] }]);

/** CT_Tc: the properties, then the cell's blocks. */
const W_CELL = orderTable(['w:tc'], ['w:tcPr', { any: [...W_RANGE_MARKUP, 'w:p', 'w:tbl', 'w:sdt', 'w:customXml', 'w:altChunk'] }]);

/** CT_TcPr. */
const W_CELL_PROPERTIES = orderTable(['w:tcPr'], [
    'w:cnfStyle', 'w:tcW', 'w:gridSpan', 'w:hMerge', 'w:vMerge', 'w:tcBorders', 'w:shd', 'w:noWrap', 'w:tcMar', 'w:textDirection',
    'w:tcFitText', 'w:vAlign', 'w:hideMark', 'w:headers', 'w:cellIns', 'w:cellDel', 'w:cellMerge', 'w:tcPrChange',
]);

/** CT_TblBorders and CT_TcBorders (left/right in the transitional files Word writes, start/end in strict ones). */
const W_TABLE_BORDERS = orderTable(['w:tblBorders'], [
    'w:top', { any: ['w:left', 'w:start'] }, 'w:bottom', { any: ['w:right', 'w:end'] }, 'w:insideH', 'w:insideV',
]);
const W_CELL_BORDERS = orderTable(['w:tcBorders'], [
    'w:top', { any: ['w:left', 'w:start'] }, 'w:bottom', { any: ['w:right', 'w:end'] }, 'w:insideH', 'w:insideV', 'w:tl2br', 'w:tr2bl',
]);

/** Every table above, by the canonical names of the elements they order. */
export const SCHEMA_ORDERS: readonly OrderTable[] = [
    SHAPE_PROPERTIES, GROUP_SHAPE_PROPERTIES, TRANSFORM, LINE, CHARACTER, PARAGRAPH, BODY, TEXT_BODY, TEXT_PARAGRAPH,
    TEXT_RUN, TEXT_FIELD, TEXT_BREAK, BLIP_FILL, TEXT_SPACING, SOLID_FILL, COLOR_SLOT, SHAPE, PICTURE, NV_SHAPE, NV_PICTURE, COMMON_SLIDE_DATA, BACKGROUND,
    BACKGROUND_PROPERTIES, SLIDE, RUN_PROPERTIES, PARAGRAPH_PROPERTIES, SECTION_PROPERTIES, TABLE_PROPERTIES,
    W_PARAGRAPH, W_RUN, W_STYLE, W_DOC_DEFAULTS, W_RPR_DEFAULT, W_PPR_DEFAULT, W_TABLE, W_CELL, W_CELL_PROPERTIES, W_TABLE_BORDERS,
    W_CELL_BORDERS,
];

/** nameKey of a parent -> its table, over `tables`. */
export function tablesByParent(tables: readonly OrderTable[]): Map<string, OrderTable> {
    const out = new Map<string, OrderTable>();
    for (const table of tables) {
        for (const parent of table.parents) {
            const { uri, local } = splitName(parent);
            out.set(nameKey(uri, local), table);
        }
    }
    return out;
}

const BY_PARENT = tablesByParent(SCHEMA_ORDERS);

/** The order table of an element (by namespace and local name), if one is known. */
export function orderFor(el: { uri: string; local: string }): OrderTable | undefined {
    return BY_PARENT.get(nameKey(el.uri, el.local));
}

/* ---------------------------------------------------------------- inserting and checking */

export function insertInOrder(source: string, parent: XmlElement, local: string, xml: string, order: readonly string[]): Splice {
    const rank = order.indexOf(local);
    for (const child of childElements(parent)) {
        const childRank = order.indexOf(child.local);
        if (childRank > rank) return insertBefore(child, xml);
    }
    return insertChild(source, parent, xml, 'end');
}

/** A new child (`xml`, an element called `name`) inserted where `table` (default: the parent's own) puts it. */
export function insertInSchemaOrder(source: string, parent: XmlElement, name: { uri: string; local: string }, xml: string, table = orderFor(parent)): Splice {
    if (!table) return insertChild(source, parent, xml, 'end');
    const rank = rankOf(table, name.uri, name.local);
    if (rank < 0) throw new Error(`xmlOrder: <${name.local}> is not a child the table of <${parent.name}> knows`);
    for (const child of childElements(parent)) {
        if (rankOf(table, child.uri, child.local) > rank) return insertBefore(child, xml);
    }
    return insertChild(source, parent, xml, 'end');
}

export interface OrderIssue {
    /** Qualified names from the root down to the parent, without positions ("p:sld/p:cSld/p:spTree/p:sp/p:spPr"). */
    path: string;
    /** The child that comes too late... */
    early: string;
    /** ...after this one, which the schema puts after it. */
    late: string;
}

/** Every child that follows a sibling the schema puts after it, below and including `root`. */
export function orderIssues(root: XmlElement, tables: ReadonlyMap<string, OrderTable> = BY_PARENT): OrderIssue[] {
    const out: OrderIssue[] = [];
    const visit = (el: XmlElement, path: string): void => {
        const table = tables.get(nameKey(el.uri, el.local));
        if (table) {
            let highest: XmlElement | null = null;
            let highestRank = -1;
            for (const child of childElements(el)) {
                const rank = rankOf(table, child.uri, child.local);
                if (rank < 0) continue;
                if (highest && rank < highestRank) out.push({ path, early: child.name, late: highest.name });
                if (rank > highestRank) {
                    highestRank = rank;
                    highest = child;
                }
            }
        }
        for (const child of childElements(el)) visit(child, `${path}/${child.name}`);
    };
    visit(root, root.name);
    return out;
}
