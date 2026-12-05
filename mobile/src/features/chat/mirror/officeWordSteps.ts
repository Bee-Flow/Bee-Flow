// GENERATED from agent-hub/src/components/chat/MessageItem/officeWordSteps.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The activity row of an office_edit on a Word file that only changes the look (server
 * core/documents/ooxml/docx/formatOps.mts): "Tidied up report.docx" when it changes styles or
 * removes direct formatting, "Changed the page setup of …" for page size and margins, "Restyled the
 * tables in …" for table styles. Other Word formatting is a plain restyle, a picture a picture.
 */

/** Word operations that change only the look. */
export const WORD_FORMAT_OPS: readonly string[] = [
    'set_style', 'apply_style', 'clear_direct_formatting', 'format_paragraph', 'format_runs', 'set_table_style', 'format_table', 'set_page_setup',
];
export const WORD_PICTURE_OPS: readonly string[] = ['insert_picture'];

export const WORD_EDIT_KINDS = {
    tidy: ['office_word.step_tidy_done', 'Tidied up {name}', 'office_word.step_tidy_doing', 'Tidying up {name}'],
    page: ['office_word.step_page_done', 'Changed the page setup of {name}', 'office_word.step_page_doing', 'Changing the page setup of {name}'],
    tables: ['office_word.step_tables_done', 'Restyled the tables in {name}', 'office_word.step_tables_doing', 'Restyling the tables in {name}'],
} as const;

const TIDY = new Set(['set_style', 'clear_direct_formatting', 'apply_style']);
const TABLES = new Set(['set_table_style', 'format_table']);

/** Which Word row an edit of only these formatting operations gets, or null for the general one. */
export function wordEditKind(names: readonly string[]): keyof typeof WORD_EDIT_KINDS | null {
    if (!names.length || !names.every((n) => WORD_FORMAT_OPS.includes(n))) return null;
    if (names.some((n) => TIDY.has(n))) return 'tidy';
    if (names.every((n) => n === 'set_page_setup')) return 'page';
    if (names.every((n) => TABLES.has(n))) return 'tables';
    return null;
}
