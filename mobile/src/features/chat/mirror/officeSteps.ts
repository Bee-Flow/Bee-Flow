// GENERATED from agent-hub/src/components/chat/MessageItem/officeSteps.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The rows of the step list for working on a file the person gave the chat: looking into it (office_inspect,
 * per view), changing it (office_edit, per kind of change), looking at its pages (view_file_pages) and taking
 * its pictures out (extract_file_images), opening it beside the chat (show_file) and taking back its last change
 * (undo_file_change). Each says in a person's words what happened to which file, and as
 * going on while it runs; no tool or argument name reaches the row.
 *
 * Server side: integrations/officeFileTools.mts, integrations/showFileTool.mts, core/tools/viewFilePagesTool.mts,
 * core/tools/extractFileImagesTool.mts.
 */
import type { TranslateFn } from '@/core/i18n';
import { EXCEL_EDIT_KINDS, EXCEL_FORMAT_OPS, EXCEL_PICTURE_OPS, excelEditKind } from './officeExcelSteps';
import { WORD_EDIT_KINDS, WORD_FORMAT_OPS, WORD_PICTURE_OPS, wordEditKind } from './officeWordSteps';
import { isPlainObject, say, str, stepRow, type StepRow, type StepWords } from './stepText';

/** An edit that only changes the look, or one that puts a picture in, says so (server core/documents/ooxml/pptx/edit.mts). */
const FORMAT_OPS = new Set([
    'format_text', 'set_fill_line', 'set_geometry', 'copy_geometry', 'align', 'distribute', 'add_shape', 'set_background',
    'set_slide_layout', 'set_theme', 'format_range', 'set_column_width', 'set_row_height', ...EXCEL_FORMAT_OPS, ...WORD_FORMAT_OPS,
]);
const PICTURE_OPS = new Set(['replace_picture', 'add_picture', ...EXCEL_PICTURE_OPS, ...WORD_PICTURE_OPS]);

/** Edits of words, per kind: what the person would call it. */
const TEXT_OPS = new Set(['replace_text', 'set_paragraph_text', 'insert_paragraph_after', 'set_shape_text']);
const TABLE_OPS = new Set(['set_table_cell', 'add_table_row', 'insert_table', 'add_table']);
const MASTER_OPS = new Set(['edit_master', 'edit_layout', 'set_layout_placeholder', 'set_master_placeholder', 'format_master', 'format_layout']);
/** The page operations of a PDF (server core/documents/pdfPages.mts). */
const PAGE_OPS = new Set(['replace_pages', 'insert_pages', 'delete_pages', 'move_pages', 'rotate_pages']);

const OFFICE_EDIT_KINDS = {
    format: ['office_files.step_format_done', 'Restyled {name}', 'office_files.step_format_doing', 'Restyling {name}'],
    picture: ['office_files.step_picture_done', 'Put a picture in {name}', 'office_files.step_picture_doing', 'Putting a picture in {name}'],
    text: ['chat_file_steps.edit_text_done', 'Changed the text in {name}', 'chat_file_steps.edit_text_doing', 'Changing the text in {name}'],
    notes: ['chat_file_steps.edit_notes_done', 'Changed the notes in {name}', 'chat_file_steps.edit_notes_doing', 'Changing the notes in {name}'],
    remove: ['chat_file_steps.edit_remove_done', 'Removed text from {name}', 'chat_file_steps.edit_remove_doing', 'Removing text from {name}'],
    table: ['chat_file_steps.edit_table_done', 'Changed a table in {name}', 'chat_file_steps.edit_table_doing', 'Changing a table in {name}'],
    layouts: ['chat_file_steps.edit_layouts_done', 'Changed the slide layouts of {name}', 'chat_file_steps.edit_layouts_doing', 'Changing the slide layouts of {name}'],
    pages: ['chat_file_steps.edit_pages_done', 'Changed the pages of {name}', 'chat_file_steps.edit_pages_doing', 'Changing the pages of {name}'],
    ...EXCEL_EDIT_KINDS,
    ...WORD_EDIT_KINDS,
} as const;

/** What the edit does when all its operations are of one kind of words, else null. */
function wordsKind(names: readonly string[]): keyof typeof OFFICE_EDIT_KINDS | null {
    if (names.every((n) => TEXT_OPS.has(n))) return 'text';
    if (names.every((n) => n === 'set_notes')) return 'notes';
    if (names.every((n) => n === 'delete_paragraph')) return 'remove';
    if (names.every((n) => TABLE_OPS.has(n))) return 'table';
    if (names.every((n) => MASTER_OPS.has(n))) return 'layouts';
    if (names.every((n) => PAGE_OPS.has(n))) return 'pages';
    return null;
}

function officeEditKind(args: Record<string, unknown>): keyof typeof OFFICE_EDIT_KINDS | null {
    const ops = Array.isArray(args.operations) ? args.operations.filter(isPlainObject) : [];
    if (!ops.length) return null;
    const names = ops.map((op) => str(op.op) ?? '');
    if (names.some((n) => PICTURE_OPS.has(n)) || ops.some((op) => op.image !== undefined && op.image !== null)) return 'picture';
    return excelEditKind(names) ?? wordEditKind(names) ?? wordsKind(names) ?? (names.every((n) => FORMAT_OPS.has(n)) ? 'format' : null);
}

const INSPECT_VIEWS = {
    overview: ['chat_file_steps.inspect_overview_done', 'Looked at the structure of {name}', 'chat_file_steps.inspect_overview_doing', 'Looking at the structure of {name}'],
    outline: ['chat_file_steps.inspect_outline_done', 'Read the outline of {name}', 'chat_file_steps.inspect_outline_doing', 'Reading the outline of {name}'],
    slides: ['chat_file_steps.inspect_slides_done', 'Read the slides of {name}', 'chat_file_steps.inspect_slides_doing', 'Reading the slides of {name}'],
    layout: ['chat_file_steps.inspect_layout_done', 'Looked at the layout of {name}', 'chat_file_steps.inspect_layout_doing', 'Looking at the layout of {name}'],
    cells: ['chat_file_steps.inspect_cells_done', 'Read the cells of {name}', 'chat_file_steps.inspect_cells_doing', 'Reading the cells of {name}'],
    styles: ['chat_file_steps.inspect_styles_done', 'Looked at the styles of {name}', 'chat_file_steps.inspect_styles_doing', 'Looking at the styles of {name}'],
    metadata: ['chat_file_steps.inspect_metadata_done', 'Checked the details of {name}', 'chat_file_steps.inspect_metadata_doing', 'Checking the details of {name}'],
} as const satisfies Record<string, StepWords>;

const INSPECT_ANY: StepWords = ['office_files.step_inspect_done', 'Looked into {name}', 'office_files.step_inspect_doing', 'Looking into {name}'];
const EDIT_ANY: StepWords = ['office_files.step_edit_done', 'Changed {name}', 'office_files.step_edit_doing', 'Changing {name}'];
const IMAGES: StepWords = ['chat_file_steps.images_done', 'Took the pictures out of {name}', 'chat_file_steps.images_doing', 'Taking the pictures out of {name}'];
const SHOWN: StepWords = ['chat_file_steps.show_done', 'Opened {name} beside the chat', 'chat_file_steps.show_doing', 'Opening {name} beside the chat'];
const UNDONE: StepWords = ['chat_file_steps.undo_done', 'Undid the last change to {name}', 'chat_file_steps.undo_doing', 'Undoing the last change to {name}'];

/** The tools of this feature that work on a file of the conversation. */
const FILE_TOOLS = new Set(['office_inspect', 'office_edit', 'view_file_pages', 'extract_file_images', 'show_file', 'undo_file_change']);
export const isOfficeStep = (name: string): boolean => FILE_TOOLS.has(name);

/** The source file a call was about, even if it named the new version differently. */
function fileNameOf(a: Record<string, unknown>, result: unknown): string | null {
    const named = isPlainObject(a.file) ? str(a.file.name) : str(a.file);
    if (!isPlainObject(result)) return named;
    const actual = str(result.sourceName);
    if (actual || named) return actual || named;
    const source = str(result.madeFrom);
    if (source) return source.replace(/ v\d+$/, '');
    return str(result.name) || (isPlainObject(result.file) ? str(result.file.name) : null);
}

/** "3" or "1-2" or 3 as the pages a call looked at, "1–2" with an en dash; null when it named none. */
function pagesOf(raw: unknown): { text: string; many: boolean } | null {
    const text = str(raw) ?? (typeof raw === 'number' ? String(raw) : null);
    if (!text) return null;
    const shown = text.split('-').map((p) => p.trim()).join('–');
    return { text: shown, many: shown.includes('–') || shown.includes(',') };
}

function pagesRow(a: Record<string, unknown>, name: string, t: TranslateFn | null, running: boolean): StepRow {
    const region = isPlainObject(a.region) ? a.region : null;
    const regionPage = region && typeof region.page === 'number' ? region.page : null;
    const pages = pagesOf(a.pages);
    let words: StepWords;
    let vars: Record<string, string | number> = { name };
    if (regionPage !== null) {
        words = ['chat_file_steps.closer_done', 'Looked closer at page {page} of {name}', 'chat_file_steps.closer_doing', 'Looking closer at page {page} of {name}'];
        vars = { name, page: regionPage };
    } else if (pages) {
        words = pages.many
            ? ['chat_file_steps.pages_done', 'Looked at pages {pages} of {name}', 'chat_file_steps.pages_doing', 'Looking at pages {pages} of {name}']
            : ['chat_file_steps.page_done', 'Looked at page {page} of {name}', 'chat_file_steps.page_doing', 'Looking at page {page} of {name}'];
        vars = pages.many ? { name, pages: pages.text } : { name, page: pages.text };
    } else {
        words = ['chat_file_steps.allpages_done', 'Looked at the pages of {name}', 'chat_file_steps.allpages_doing', 'Looking at the pages of {name}'];
    }
    return stepRow(words, t, running, vars);
}

/** The row of one of this feature's file tools. `result` only helps to name a file the call left out. */
export function officeStepRow(name: string, args: unknown, result: unknown, t: TranslateFn | null, running: boolean): StepRow {
    const a = isPlainObject(args) ? args : {};
    const file = fileNameOf(a, result) || say(t, 'chat_file_steps.the_file', 'the file');
    if (name === 'view_file_pages') return pagesRow(a, file, t, running);
    if (name === 'extract_file_images') return stepRow(IMAGES, t, running, { name: file });
    if (name === 'show_file') return stepRow(SHOWN, t, running, { name: file });
    if (name === 'undo_file_change') return stepRow(UNDONE, t, running, { name: file });
    if (name === 'office_inspect') {
        const view = str(a.view);
        return stepRow(view && Object.hasOwn(INSPECT_VIEWS, view) ? INSPECT_VIEWS[view as keyof typeof INSPECT_VIEWS] : INSPECT_ANY, t, running, { name: file });
    }
    const kind = officeEditKind(a);
    return stepRow(kind ? OFFICE_EDIT_KINDS[kind] : EDIT_ANY, t, running, { name: file });
}
