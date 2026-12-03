/**
 * The rows of the step list for working on a file of the chat, in a person's words (the web's
 * components/chat/MessageItem/officeSteps.ts with officeExcelSteps.ts and officeWordSteps.ts; pinned by
 * toolDisplay.lockstep.test.ts): looking into it (office_inspect, per view), changing it (office_edit, per kind of
 * change), looking at its pages (view_file_pages), taking its pictures out (extract_file_images), opening it beside
 * the chat (show_file) and taking back its last change (undo_file_change). No tool or argument name reaches the row.
 *
 * Without a translator (`t` null) each row is its English sentence with the name put in.
 */

import type { TranslateFn } from '@/core/i18n';

/** The done and the going-on sentence of one kind of step: [doneKey, doneFallback, doingKey, doingFallback]. */
type StepWords = readonly [done: string, doneFallback: string, doing: string, doingFallback: string];

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A sentence through the translator, or its English with the variables put in. */
export function say(t: TranslateFn | null | undefined, key: string, fallback: string, vars: Record<string, string | number> = {}): string {
    if (t) return t(key, fallback, vars);
    return Object.entries(vars).reduce((text, [k, v]) => text.split(`{${k}}`).join(String(v)), fallback);
}

/** The words of a step whose keys are `<prefix>_done` and `<prefix>_doing`. */
const w = (prefix: string, done: string, doing: string): StepWords => [`${prefix}_done`, done, `${prefix}_doing`, doing];

function stepTitle(words: StepWords, t: TranslateFn | null | undefined, running: boolean, vars: Record<string, string | number>): string {
    return running ? say(t, words[2], words[3], vars) : say(t, words[0], words[1], vars);
}

const EXCEL_FORMAT_OPS = ['autofit_columns', 'freeze_panes', 'set_table_style', 'add_conditional_format'];
const WORD_FORMAT_OPS = ['set_style', 'apply_style', 'clear_direct_formatting', 'format_paragraph', 'format_runs', 'set_table_style', 'format_table', 'set_page_setup'];

const FORMAT_OPS = new Set([
    'format_text', 'set_fill_line', 'set_geometry', 'copy_geometry', 'align', 'distribute', 'add_shape', 'set_background',
    'set_slide_layout', 'set_theme', 'format_range', 'set_column_width', 'set_row_height', ...EXCEL_FORMAT_OPS, ...WORD_FORMAT_OPS,
]);
const PICTURE_OPS = new Set(['replace_picture', 'add_picture', 'insert_picture']);
const TEXT_OPS = new Set(['replace_text', 'set_paragraph_text', 'insert_paragraph_after', 'set_shape_text']);
const TABLE_OPS = new Set(['set_table_cell', 'add_table_row']);
const MASTER_OPS = new Set(['edit_master', 'edit_layout', 'set_layout_placeholder', 'set_master_placeholder', 'format_master', 'format_layout']);

const EDIT_KINDS = {
    format: w('office_files.step_format', 'Restyled {name}', 'Restyling {name}'),
    picture: w('office_files.step_picture', 'Put a picture in {name}', 'Putting a picture in {name}'),
    text: w('chat_file_steps.edit_text', 'Changed the text in {name}', 'Changing the text in {name}'),
    notes: w('chat_file_steps.edit_notes', 'Changed the notes in {name}', 'Changing the notes in {name}'),
    remove: w('chat_file_steps.edit_remove', 'Removed text from {name}', 'Removing text from {name}'),
    table: w('chat_file_steps.edit_table', 'Changed a table in {name}', 'Changing a table in {name}'),
    layouts: w('chat_file_steps.edit_layouts', 'Changed the slide layouts of {name}', 'Changing the slide layouts of {name}'),
    cells: w('office_excel.step_cells', 'Filled in cells in {name}', 'Filling in cells in {name}'),
    rows: w('office_excel.step_rows', 'Added rows to {name}', 'Adding rows to {name}'),
    sheets: w('office_excel.step_sheets', 'Updated the sheets of {name}', 'Updating the sheets of {name}'),
    highlight: w('office_excel.step_highlight', 'Highlighted values in {name}', 'Highlighting values in {name}'),
    tidy: w('office_word.step_tidy', 'Tidied up {name}', 'Tidying up {name}'),
    page: w('office_word.step_page', 'Changed the page setup of {name}', 'Changing the page setup of {name}'),
    tables: w('office_word.step_tables', 'Restyled the tables in {name}', 'Restyling the tables in {name}'),
} as const satisfies Record<string, StepWords>;

type EditKind = keyof typeof EDIT_KINDS;

const EXCEL_KIND_OF_OP: Readonly<Record<string, EditKind>> = {
    set_cells: 'cells', append_rows: 'rows', append_column: 'rows', add_sheet: 'sheets', rename_sheet: 'sheets', add_conditional_format: 'highlight',
};

function excelKind(names: readonly string[]): EditKind | null {
    const kinds = new Set(names.map((n) => EXCEL_KIND_OF_OP[n] ?? null));
    const [only] = [...kinds];
    return kinds.size === 1 && only ? only : null;
}

function wordKind(names: readonly string[]): EditKind | null {
    if (!names.length || !names.every((n) => WORD_FORMAT_OPS.includes(n))) return null;
    if (names.some((n) => n === 'set_style' || n === 'clear_direct_formatting' || n === 'apply_style')) return 'tidy';
    if (names.every((n) => n === 'set_page_setup')) return 'page';
    if (names.every((n) => n === 'set_table_style' || n === 'format_table')) return 'tables';
    return null;
}

function wordsKind(names: readonly string[]): EditKind | null {
    if (names.every((n) => TEXT_OPS.has(n))) return 'text';
    if (names.every((n) => n === 'set_notes')) return 'notes';
    if (names.every((n) => n === 'delete_paragraph')) return 'remove';
    if (names.every((n) => TABLE_OPS.has(n))) return 'table';
    if (names.every((n) => MASTER_OPS.has(n))) return 'layouts';
    return null;
}

function editKind(args: Record<string, unknown>): EditKind | null {
    const ops = Array.isArray(args.operations) ? args.operations.filter(isPlainObject) : [];
    if (!ops.length) return null;
    const names = ops.map((op) => str(op.op) ?? '');
    if (names.some((n) => PICTURE_OPS.has(n)) || ops.some((op) => op.image !== undefined && op.image !== null)) return 'picture';
    return excelKind(names) ?? wordKind(names) ?? wordsKind(names) ?? (names.every((n) => FORMAT_OPS.has(n)) ? 'format' : null);
}

const INSPECT_VIEWS = {
    overview: w('chat_file_steps.inspect_overview', 'Looked at the structure of {name}', 'Looking at the structure of {name}'),
    outline: w('chat_file_steps.inspect_outline', 'Read the outline of {name}', 'Reading the outline of {name}'),
    slides: w('chat_file_steps.inspect_slides', 'Read the slides of {name}', 'Reading the slides of {name}'),
    layout: w('chat_file_steps.inspect_layout', 'Looked at the layout of {name}', 'Looking at the layout of {name}'),
    cells: w('chat_file_steps.inspect_cells', 'Read the cells of {name}', 'Reading the cells of {name}'),
    styles: w('chat_file_steps.inspect_styles', 'Looked at the styles of {name}', 'Looking at the styles of {name}'),
    metadata: w('chat_file_steps.inspect_metadata', 'Checked the details of {name}', 'Checking the details of {name}'),
} as const satisfies Record<string, StepWords>;

const INSPECT_ANY: StepWords = w('office_files.step_inspect', 'Looked into {name}', 'Looking into {name}');
const EDIT_ANY: StepWords = w('office_files.step_edit', 'Changed {name}', 'Changing {name}');
const ONE_WORDS: Readonly<Record<string, StepWords>> = {
    extract_file_images: w('chat_file_steps.images', 'Took the pictures out of {name}', 'Taking the pictures out of {name}'),
    show_file: w('chat_file_steps.show', 'Opened {name} beside the chat', 'Opening {name} beside the chat'),
    undo_file_change: w('chat_file_steps.undo', 'Undid the last change to {name}', 'Undoing the last change to {name}'),
};

const FILE_TOOLS = new Set(['office_inspect', 'office_edit', 'view_file_pages', 'extract_file_images', 'show_file', 'undo_file_change']);

/** Whether a tool is one of the tools that work on a file of the chat. */
export const isOfficeStep = (name: string): boolean => FILE_TOOLS.has(name);

/** The file a call was about: the one it named, else the one it made, else what the answer says. */
function fileNameOf(a: Record<string, unknown>, result: unknown): string | null {
    const named = isPlainObject(a.file) ? str(a.file.name) : str(a.file);
    return named || str(a.saveAs) || (isPlainObject(result) ? str(result.name) : null);
}

function pagesTitle(a: Record<string, unknown>, name: string, t: TranslateFn | null | undefined, running: boolean): string {
    const region = isPlainObject(a.region) ? a.region : null;
    if (region && typeof region.page === 'number') {
        return stepTitle(w('chat_file_steps.closer', 'Looked closer at page {page} of {name}', 'Looking closer at page {page} of {name}'), t, running, { name, page: region.page });
    }
    const raw = str(a.pages) ?? (typeof a.pages === 'number' ? String(a.pages) : null);
    if (!raw) return stepTitle(w('chat_file_steps.allpages', 'Looked at the pages of {name}', 'Looking at the pages of {name}'), t, running, { name });
    const shown = raw.split('-').map((p) => p.trim()).join('–');
    if (shown.includes('–') || shown.includes(',')) {
        return stepTitle(w('chat_file_steps.pages', 'Looked at pages {pages} of {name}', 'Looking at pages {pages} of {name}'), t, running, { name, pages: shown });
    }
    return stepTitle(w('chat_file_steps.page', 'Looked at page {page} of {name}', 'Looking at page {page} of {name}'), t, running, { name, page: shown });
}

/** The title of one of these tools' rows. `step.result` only helps to name a file the call left out. */
export function officeStepTitle(step: { name: string; args: unknown; result: unknown }, { t, running }: { t: TranslateFn | null | undefined; running: boolean }): string {
    const { name } = step;
    const a = isPlainObject(step.args) ? step.args : {};
    const file = fileNameOf(a, step.result) || say(t, 'chat_file_steps.the_file', 'the file');
    if (name === 'view_file_pages') return pagesTitle(a, file, t, running);
    const one = ONE_WORDS[name];
    if (one) return stepTitle(one, t, running, { name: file });
    if (name === 'office_inspect') {
        const view = str(a.view);
        const words = view && Object.prototype.hasOwnProperty.call(INSPECT_VIEWS, view) ? INSPECT_VIEWS[view as keyof typeof INSPECT_VIEWS] : INSPECT_ANY;
        return stepTitle(words, t, running, { name: file });
    }
    const kind = editKind(a);
    return stepTitle(kind ? EDIT_KINDS[kind] : EDIT_ANY, t, running, { name: file });
}

/** The file a step was about, lower case, or null: what a later step on the same file is matched by. */
export function stepFileOf(args: unknown): string | null {
    const a = isPlainObject(args) ? args : {};
    const named = isPlainObject(a.file) ? str(a.file.name) : str(a.file);
    const file = named || str(a.name) || str(a.saveAs);
    return file ? file.toLowerCase() : null;
}

/**
 * Indexes of failed rows that a later row answered well: of the same tool, or about the same file (the web's
 * stepRecovery.ts). Such a row reads as done "after a second try", and is not counted as failed.
 */
export function recoveredSteps(names: readonly (string | undefined)[], statuses: readonly string[], files: readonly (string | null)[] = []): Set<number> {
    const out: number[] = [];
    const doneTools = new Set<string>();
    const doneFiles = new Set<string>();
    // From the last step back: a failure is recovered when a step after it did the same tool or the same file well.
    for (let i = statuses.length - 1; i >= 0; i -= 1) {
        const name = names[i];
        const file = files[i] ?? null;
        if (statuses[i] === 'failed' && ((name && doneTools.has(name)) || (file && doneFiles.has(file)))) out.push(i);
        if (statuses[i] !== 'done') continue;
        if (name) doneTools.add(name);
        if (file) doneFiles.add(file);
    }
    return new Set(out.reverse());
}
