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
import { addExcelInspectProperties, EXCEL_EDIT_BLOCK, EXCEL_INSPECT_VIEW } from './officeExcelGuide.mts';
import { EXCEL_ROUTE_RULE } from './officeWorkbookRoute.mts';
import { WORD_EDIT_BLOCK, WORD_INSPECT_VIEW, wordInspectProps } from './officeWordGuidance.mts';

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
    docx: WORD_INSPECT_VIEW,
    xlsx: EXCEL_INSPECT_VIEW,
    pptx: 'PowerPoint "slides" (shapes with ids and text, notes) and "layout": without slides/refs a summary (size, theme, backgrounds, roles per slide, where each role sits, warnings); with slides:"2-4" or refs:["s2/7"] one line per shape (ref, role, text, box x,y,w,h in % of the slide, font key, fill, picture); fields: text, box, format, notes.',
    pdf: 'PDF "layout" (page size, text area, fonts, sizes, colours, picture boxes; no text): judge the look from it if you cannot see pages.',
});

const VIEW_NAMES: Readonly<Record<OfficeFormat, string[]>> = Object.freeze({ docx: ['outline', 'styles'], xlsx: ['cells', 'styles', 'compare'], pptx: ['slides', 'layout'], pdf: ['layout'] });

function inspectProperties(formats: readonly OfficeFormat[]): Record<string, unknown> {
    const views = [...new Set(['overview', ...formats.flatMap((f) => VIEW_NAMES[f]), 'metadata'])];
    const props: Record<string, unknown> = { file: FILE_REF, view: { type: 'string', enum: views } };
    if (formats.includes('pptx')) {
        props.slides = { type: 'string', description: 'PowerPoint: slides such as "1-5" or "2,4".' };
        props.refs = { type: 'array', items: { type: 'string' }, description: 'PowerPoint layout view: shapes such as "s2/7".' };
        props.fields = { type: 'array', items: { type: 'string', enum: ['text', 'box', 'format', 'notes'] }, description: 'PowerPoint layout view: what each shape line holds (default box and format).' };
    }
    if (formats.includes('xlsx')) addExcelInspectProperties(props);
    if (formats.includes('docx')) {
        props.from = { type: 'string', description: 'Word: the paragraph id to start the outline or the styles lines at.' };
        Object.assign(props, wordInspectProps(props));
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
    docx: WORD_EDIT_BLOCK,
    xlsx: `${EXCEL_EDIT_BLOCK} ${EXCEL_ROUTE_RULE}`,
    pptx: 'PowerPoint: boxes, fonts, colours, bold, alignment, spacing, bullets, fills, lines, backgrounds, pictures, layouts, theme, added shapes, text boxes and new slides are all changed HERE. '
        + 'Name shapes by ref ("s2/7" = slide 2, shape id 7, as view "layout" prints them): refs:["s2/7"], or many at once: slides:"2-8"|"all" + match:{role:"title"|"body"|"picture"|…}. Boxes are x,y,w,h in % of the slide. '
        + 'format_text {refs|slides+match, size?, color? (#hex, or accent1..6/tx1/bg1 to follow the theme), bold?, italic?, font?, align?: left|center|right, spaceBefore?, spaceAfter?, lineSpacing?, bullet?: none|char|number, paragraphs?:[n]}; '
        + 'set_geometry {refs|slides+match, x?, y?, w?, h?}; copy_geometry {from:"s2/3", refs|slides+match} (the same place on every slide); '
        + 'add_shape {slides, kind: rect|roundRect|ellipse|textbox|line, box:{x,y,w,h}, fill?, text?, textPerSlide?:{"2":"1956"}, size?, color?, bold?, align?}; '
        + 'set_fill_line {refs|slides+match, fill?: colour|none, line?: {color, width}|none}; set_background {slides?, image | fill}; replace_picture {refs, image} (a selected picture or one to swap); add_picture {slides, image, box}; '
        + 'replace_text {find, replace, scope?}, set_shape_text {slide, shape, paragraphs}, set_notes {slide, text}. Also align, distribute, set_slide_layout, set_theme. '
        + 'New slide: add_slide {after, slide (copied), title?, body?}. '
        + 'An image is an "asset:img_…" ref (from generate_image or crop_image) or the name of an attached picture. '
        + 'How: (1) office_inspect "overview", then "layout" with slides for the slides you change; with a selection from the person, skip inspecting. (2) Say in at most three short lines what you will change. '
        + '(3) ONE office_edit with every operation for all slides. (4) After a background or picture change read the contrast warnings: fix them with format_text color, or say what stays hard to read. '
        + '(5) A new picture IN the file: generate_image, then office_edit with its ref in the SAME turn; never stop at "the picture is not placed yet". Masters and layouts are not changed; a completely new look is a NEW file, made only on request.',
    pdf: 'PDF: replace_text {find, replace}, replace_pages, insert_pages, delete_pages, move_pages, rotate_pages (files list says how).',
});

/** A picture of the chat (a kept upload, or one opened from Documents): local edits, no AI model. */
const PICTURE_EDIT_BLOCK = 'Picture (next version, same name and format): crop {region:{left,top,width,height} in % of the picture, aspect_ratio?:"1:1"} keeps all of the region at full resolution; '
    + 'grayscale; black_and_white {threshold?}; rotate {degrees: 90|180|270}; flip {direction: horizontal|vertical}; resize {width?|height? px, or percent}; adjust {brightness?, contrast?: -100..100}; '
    + 'replace_color {from:"#rrggbb", to:"#rrggbb", tolerance?: 0-100 (30)} recolours one colour of a logo (look at it first). Text beside a logo goes with a crop. '
    + 'Erasing or drawing things inside a picture is not possible here: say that in one sentence, no steps for other programs.';

const ACKNOWLEDGE: Readonly<Partial<Record<OfficeFormat, string>>> = Object.freeze({
    docx: '"untracked_edit" (Word with track changes on)', xlsx: '"protected_sheet" (Excel locked cells)',
});

/** Only for Word, Excel and PowerPoint: a PDF changes a short run of text in place, anything more by replacing its pages. */
const THEIR_FILE = 'Their own file is changed here, formatting included; only a refusal from this tool is a limit, and a refusal stores nothing. ';

/** office_edit for the formats present (and pictures, when the chat holds one). */
export function editTool(formats: readonly OfficeFormat[], pictures = false) {
    const acks = ['"signature_removed" (a signed file loses its signature)', ...formats.map((f) => ACKNOWLEDGE[f]).filter((x): x is string => Boolean(x))];
    const ackValues = ['signature_removed', ...(formats.includes('docx') ? ['untracked_edit'] : []), ...(formats.includes('xlsx') ? ['protected_sheet'] : [])];
    return {
        type: 'function',
        function: {
            name: OFFICE_EDIT_TOOL_NAME,
            description: 'Change a file the person gave this chat, in the file itself: everything not named in an operation stays exactly as it was. '
                + (pictures || formats.some((f) => f !== 'pdf') ? THEIR_FILE : '')
                + 'All operations apply together or none do. The result is a new version (one per request, however many calls), shown as a card under your reply; the original stays. A wrong operation is answered with its signature and an example: fix the call. '
                + `Operations ("op"): ${[...formats.map((f) => EDIT_BLOCKS[f]), ...(pictures ? [PICTURE_EDIT_BLOCK] : [])].join(' ')} Only when the person asks to change properties or authors: set_properties, remove_personal_info. `
                + 'A question changes nothing. The card is the file: never write a link to it. Do the work, never hand it back to the person or ask again after a yes; what you cannot do, say in one sentence with what you can. '
                + `A refusal that names acknowledge is a question for the person: repeat with it only after they agreed: ${acks.join(', ')}.`,
            parameters: {
                type: 'object',
                properties: {
                    file: FILE_REF,
                    operations: { type: 'array', minItems: 1, items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] } },
                    saveAs: { type: 'string', description: 'Optional new file name for this version; by default the version keeps the file\'s name.' },
                    acknowledge: { type: 'array', items: { type: 'string', enum: ackValues }, description: 'Only after the person agreed to what an earlier refusal said.' },
                    outsideSelection: { type: 'boolean', description: 'Only when the person\'s own message asks for more than the selection.' },
                },
                required: ['operations'],
            },
        },
    };
}

/**
 * Both definitions, inspect first, for the formats in the conversation (all four when none is known and the chat
 * holds no picture either); `pictures` adds the picture operations.
 */
export function officeToolDefinitions(formats: Iterable<unknown> = FORMAT_ORDER, pictures = false): [ReturnType<typeof inspectTool>, ReturnType<typeof editTool>] {
    const present = orderedFormats(formats);
    const list = present.length || pictures ? present : [...FORMAT_ORDER];
    return [inspectTool(list), editTool(list, pictures)];
}
