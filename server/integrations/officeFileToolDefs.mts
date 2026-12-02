/**
 * The definitions of office_inspect and office_edit as the model reads them
 * (integrations/officeFileTools.mts runs them), built from the formats the
 * conversation holds, in a fixed order (Word, Excel, PowerPoint, PDF): a chat
 * with only a deck reads the PowerPoint operations and recipe, not Excel's.
 * The guidance lives here, not in the system prompt, so it is only sent when a
 * file is there and survives an organisation's own prompt.
 *
 * They name no files: the files of a chat are listed in the turn's volatile
 * prompt, so these definitions, which sit in front of the cached prefix, change
 * only when a new FORMAT arrives (at most four times per conversation).
 * Common operations carry their full signature; rare ones only their name, and
 * a wrong call is answered with the signature and an example
 * (core/documents/ooxml/pptx/opArgs.mts).
 */
import { OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME } from '../core/documents/officeFileRef.mts';

export type OfficeFormat = 'docx' | 'xlsx' | 'pptx' | 'pdf';
export const FORMAT_ORDER: readonly OfficeFormat[] = ['docx', 'xlsx', 'pptx', 'pdf'];

const FAMILY: Readonly<Record<string, OfficeFormat>> = Object.freeze({
    docx: 'docx', docm: 'docx', dotx: 'docx', dotm: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', xltx: 'xlsx', xltm: 'xlsx',
    pptx: 'pptx', pptm: 'pptx', potx: 'pptx', potm: 'pptx', ppsx: 'pptx', ppsm: 'pptx', pdf: 'pdf',
});

/** The format family of a format name or a file name ("report.docx", "pptm"), or null. */
export function formatFamily(formatOrName: unknown): OfficeFormat | null {
    if (typeof formatOrName !== 'string' || !formatOrName) return null;
    const lower = formatOrName.toLowerCase();
    const dot = lower.lastIndexOf('.');
    return FAMILY[dot >= 0 ? lower.slice(dot + 1) : lower] ?? null;
}

/** The families present, in the fixed order. */
export function orderedFormats(formats: Iterable<unknown>): OfficeFormat[] {
    const present = new Set<OfficeFormat>();
    for (const f of formats) {
        const family = formatFamily(f);
        if (family) present.add(family);
    }
    return FORMAT_ORDER.filter((f) => present.has(f));
}

const FILE_REF = {
    type: 'object',
    description: 'Which file of this conversation: its name as attached; leave out version for the latest version (1 is the upload itself). Leave the whole object out when the conversation has only one such file.',
    properties: {
        name: { type: 'string' },
        version: { type: 'integer', minimum: 1 },
    },
};

const INSPECT_VIEWS: Readonly<Record<OfficeFormat, string>> = Object.freeze({
    docx: 'Word "outline" (paragraphs with ids, tables).',
    xlsx: 'Excel "cells" (sheet, range) and "styles".',
    pptx: 'PowerPoint "slides" (shapes with ids and text, notes) and "layout": without slides/refs a summary (size, theme, backgrounds, roles per slide, where each role sits, warnings); with slides:"2-4" or refs:["s2/7"] one line per shape (ref, role, text, box x,y,w,h in % of the slide, font key, fill, picture); fields: text, box, format, notes.',
    pdf: 'PDF "layout" (page size, text area, fonts and sizes, colours, picture boxes; no text): judge the look from it when you cannot see pages.',
});

const VIEW_NAMES: Readonly<Record<OfficeFormat, string[]>> = Object.freeze({ docx: ['outline'], xlsx: ['cells', 'styles'], pptx: ['slides', 'layout'], pdf: ['layout'] });

function inspectProperties(formats: readonly OfficeFormat[]): Record<string, unknown> {
    const views = [...new Set(['overview', ...formats.flatMap((f) => VIEW_NAMES[f]), 'metadata'])];
    const props: Record<string, unknown> = { file: FILE_REF, view: { type: 'string', enum: views } };
    if (formats.includes('xlsx')) {
        props.sheet = { type: 'string', description: 'Excel: the sheet.' };
        props.range = { type: 'string', description: 'Excel: a range such as "A1:H60".' };
    }
    if (formats.includes('docx')) props.from = { type: 'string', description: 'Word: the paragraph id to start the outline at.' };
    if (formats.includes('pptx')) {
        props.slides = { type: 'string', description: 'PowerPoint: slides such as "1-5" or "2,4".' };
        props.refs = { type: 'array', items: { type: 'string' }, description: 'PowerPoint layout view: shapes such as "s2/7".' };
        props.fields = { type: 'array', items: { type: 'string', enum: ['text', 'box', 'format', 'notes'] }, description: 'PowerPoint layout view: what each shape line holds (default box and format).' };
    }
    props.cursor = { type: 'string', description: 'Where to continue, from an earlier result.' };
    return props;
}

/** office_inspect for the formats present. */
export function inspectTool(formats: readonly OfficeFormat[]) {
    const views = formats.map((f) => INSPECT_VIEWS[f]).filter(Boolean).join(' ');
    return {
        type: 'function',
        function: {
            name: OFFICE_INSPECT_TOOL_NAME,
            description: 'Look into a file the person gave this chat (or a version changed here), before changing it or to answer about its structure or metadata. '
                + `Views: "overview" (structure and facts: format, macros, signature, protection, hidden content, comments, tracked changes), ${views ? `${views} ` : ''}`
                + '"metadata" (properties and the people named in them; only when the person asks about properties or authors). Use read_file for plain text questions.',
            parameters: { type: 'object', properties: inspectProperties(formats), required: ['view'] },
        },
    };
}

const EDIT_BLOCKS: Readonly<Record<OfficeFormat, string>> = Object.freeze({
    docx: 'Word (paragraph ids from view "outline"): replace_text {find, replace, matchCase?, wholeWord?, scope?}, set_paragraph_text {paragraphId, text}, insert_paragraph_after {paragraphId, text, style?}, delete_paragraph {paragraphId}, set_table_cell {table, row, column, text}, add_table_row {table, cells}.',
    xlsx: 'Excel: set_cells {sheet, cells: {A1: value | {formula: "=B2*C2"} | {value, numberFormat} | {date}}}, format_range {sheet, range, bold?, italic?, fontColor?, fill?, numberFormat?, horizontal?, wrap?, border?}, '
        + 'set_column_width {sheet, columns, width}, set_row_height {sheet, rows, height}, append_rows {sheet, rows, table?}, append_column {sheet, header, values? | formula?, numberFormat?}, add_sheet {name, rows?}, rename_sheet {sheet, name}.',
    pptx: 'PowerPoint: positions and sizes, fonts, sizes, colours, bold, alignment, spacing, bullets, fills and lines, backgrounds, pictures, slide layouts, theme colours and fonts, and small added shapes or text boxes are all changed HERE. '
        + 'Name shapes by ref ("s2/7" = slide 2, shape id 7, as view "layout" prints them): refs:["s2/7"], or many at once: slides:"2-8"|"all" + match:{role:"title"|"body"|"picture"|…}. Boxes are x,y,w,h in % of the slide. '
        + 'format_text {refs|slides+match, size?, color? (#hex, or accent1..6/tx1/bg1 to follow the theme), bold?, italic?, font?, align?: left|center|right, spaceBefore?, spaceAfter?, lineSpacing?, bullet?: none|char|number, paragraphs?:[n]}; '
        + 'set_geometry {refs|slides+match, x?, y?, w?, h?}; copy_geometry {from:"s2/3", refs|slides+match} (the same place on every slide); '
        + 'add_shape {slides, kind: rect|roundRect|ellipse|textbox|line, box:{x,y,w,h}, fill?, text?, textPerSlide?:{"2":"1956"}, size?, color?, bold?, align?}; '
        + 'set_fill_line {refs|slides+match, fill?: colour|none, line?: {color, width}|none}; set_background {slides?, image | fill}; replace_picture {refs, image}; add_picture {slides, image, box}; '
        + 'replace_text {find, replace, scope?}, set_shape_text {slide, shape, paragraphs}, set_notes {slide, text}. Also align, distribute, set_slide_layout, set_theme. '
        + 'An image is an "asset:img_…" ref (from generate_image or crop_image) or the name of an attached picture. '
        + 'How: (1) office_inspect "overview", then "layout" with slides for the slides you change; with a selection from the person, skip inspecting. (2) Say in at most three short lines what you will change. '
        + '(3) ONE office_edit with every operation for all slides. (4) After a background or picture change read the contrast warnings: fix them with format_text color, or say what stays hard to read. '
        + '(5) A new picture IN the file: generate_image, then office_edit with its ref in the SAME turn; never stop at "the picture is not placed yet". Masters and layouts are not changed; a completely new look is a NEW file, made only on request.',
    pdf: 'PDF: only its properties (set_properties: title, subject, keywords, author; remove_personal_info), not its text or pages.',
});

const ACKNOWLEDGE: Readonly<Partial<Record<OfficeFormat, string>>> = Object.freeze({
    docx: '"untracked_edit" (Word with track changes on)', xlsx: '"protected_sheet" (Excel locked cells)',
});

/** office_edit for the formats present. */
export function editTool(formats: readonly OfficeFormat[]) {
    const acks = ['"signature_removed" (a signed file loses its signature)', ...formats.map((f) => ACKNOWLEDGE[f]).filter((x): x is string => Boolean(x))];
    const ackValues = ['signature_removed', ...(formats.includes('docx') ? ['untracked_edit'] : []), ...(formats.includes('xlsx') ? ['protected_sheet'] : [])];
    return {
        type: 'function',
        function: {
            name: OFFICE_EDIT_TOOL_NAME,
            description: 'Change a file the person gave this chat, in the file itself: everything not named in an operation stays exactly as it was. '
                + 'Use this, not create_word_document / create_spreadsheet / create_presentation, whenever the person wants THEIR file changed, formatting included: never say formatting cannot be changed without trying; only a refusal from this tool is a limit, and a refusal stores nothing. '
                + 'All operations apply together or none do. The result is a new version, shown as a card with Download under your reply (write no link yourself); the original stays. A wrong operation is answered with its signature and an example: fix the call. '
                + `Operations ("op"): ${formats.map((f) => EDIT_BLOCKS[f]).join(' ')} Every format: set_properties {title?, subject?, keywords?, category?, description?, creator?, lastModifiedBy?, company?, manager?, custom?}, remove_personal_info {keepCustom?}. `
                + `A refusal that names acknowledge is a question for the person: repeat with it only after they agreed: ${acks.join(', ')}.`,
            parameters: {
                type: 'object',
                properties: {
                    file: FILE_REF,
                    operations: { type: 'array', minItems: 1, items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] } },
                    saveAs: { type: 'string', description: 'Optional new file name for this version; by default the version keeps the file\'s name.' },
                    acknowledge: { type: 'array', items: { type: 'string', enum: ackValues }, description: 'Only after the person agreed to what an earlier refusal said.' },
                },
                required: ['operations'],
            },
        },
    };
}

/** Both definitions, inspect first, for the formats in the conversation (all four when none is known). */
export function officeToolDefinitions(formats: Iterable<unknown> = FORMAT_ORDER): Array<ReturnType<typeof inspectTool> | ReturnType<typeof editTool>> {
    const present = orderedFormats(formats);
    const list = present.length ? present : [...FORMAT_ORDER];
    return [inspectTool(list), editTool(list)];
}
