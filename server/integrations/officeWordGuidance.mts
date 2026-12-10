/**
 * What office_inspect and office_edit tell the model about Word documents (./officeFileToolDefs.mts
 * puts these in when a .docx is in the conversation). Common operations carry a compact signature,
 * rare ones only their name: a wrong call is answered with the full signature and an example
 * (core/documents/ooxml/docx/opArgs.mts).
 */

export const WORD_INSPECT_VIEW = 'Word "outline" (paragraphs with ids, tables) and "styles": without refs a summary (pages, theme, the styles in use and how they look, tables, how much formatting is set directly on paragraphs, pictures); with refs:["p:<id>", "p:<id>..p:<id>", "t2"] one line per paragraph.';

export const WORD_EDIT_BLOCK = 'Word: styles, fonts, sizes, colours, spacing, alignment, page size and margins, table styles and pictures are all changed HERE. '
    + 'Name paragraphs by ref "p:<id>" (ids from view "outline" or "styles"), a range "p:<id>..p:<id>", a table "t2", cells "t2!A1:D1"; many at once with match:{style:"Normal"}|{heading:1|"any"}|{all:true}. '
    + 'Text: replace_text {find, replace, matchCase?, wholeWord?, scope?}, set_paragraph_text {paragraphId, text}, insert_paragraph_after {paragraphId, text, style?}, delete_paragraph {paragraphId}, insert_table {paragraphId, rows:[["text",...],...]}, set_table_cell {table, row, column, text}, add_table_row {table, cells}. '
    + 'Look: set_style {style, font? (a face, or "major"/"minor" for the theme fonts), size? (pt), color? (#hex or accent1..6), bold?, italic?, align?, spaceBefore?, spaceAfter? (pt), lineSpacing? (1 = single), keepWithNext?}: every paragraph of that style changes at once; '
    + 'clear_direct_formatting {refs|match? (default every body paragraph), keep?}: removes fonts, sizes, colours, spacing and indents set on paragraphs themselves, so the styles decide (bold, italic, links and alignment stay); '
    + 'apply_style {refs|match, style}; format_paragraph {refs|match, align?, spaceBefore?, spaceAfter?, lineSpacing?, indentLeft? (cm), firstLine? (cm)}; format_runs {refs|match, find? (only that text, e.g. a label "Aan:"), font?, size?, color?, bold?, italic?, underline?, highlight?}; '
    + 'set_table_style {refs:["t2"]|tables:"all", style: "Table Grid"|"Grid Table 1 Light"|"Grid Table 4 Accent 1", headerRow?, bandedRows?}; set_page_setup {size?: A4|Letter, orientation?, margins? (cm)}; '
    + 'insert_picture {after:"p:<id>" | header:true, image, width? (cm), align?}. Also format_table, set_theme, replace_picture. '
    + 'How: office_inspect "styles" when you need ids or styles (a find needs none: the result shows what changed). Change styles rather than every paragraph: set_style on Normal and headings. '
    + 'Group independent operations. A later operation on newly written text needs a second office_edit: use the exact new text as find, without rewriting the paragraph.';

interface Schema { type: string; items?: unknown; description?: string }

/**
 * office_inspect's refs and fields with Word's meaning added to whatever another format put there
 * (PowerPoint's refs and fields share the names; the enum of fields is the union).
 */
export function wordInspectProps(props: Record<string, unknown>): Record<string, unknown> {
    const join = (before: unknown, word: string): string => [(before as Schema | undefined)?.description, word].filter(Boolean).join(' ');
    const fields = (props.fields as Schema | undefined)?.items as { enum?: string[] } | undefined;
    return {
        refs: { type: 'array', items: { type: 'string' }, description: join(props.refs, 'Word styles view: paragraphs "p:<id>", ranges "p:<id>..p:<id>", tables "t2", cells "t2!A1:B3".') },
        fields: {
            type: 'array', items: { type: 'string', enum: [...new Set([...(fields?.enum ?? []), 'text', 'format'])] },
            description: join(props.fields, 'Word styles view: "text" for whole paragraph texts (default cut short).'),
        },
    };
}
