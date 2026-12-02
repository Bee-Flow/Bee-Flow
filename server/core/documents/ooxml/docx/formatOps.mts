/**
 * The formatting and picture operations of docx.edit, by name, and the answer to a name that is
 * not one (a near name gets the right operation's signature and an example).
 *
 *   styles      set_style, apply_style, clear_direct_formatting, format_paragraph, format_runs   ./styleOps.mts
 *   tables      set_table_style, format_table                                                     ./tableFormat.mts
 *   page        set_page_setup, set_theme                                                         ./pageOps.mts
 *   pictures    insert_picture, replace_picture                                                   ./pictureOps.mts
 */
import type { WordOpHandler } from './formatContext.mts';
import { SIGNATURES } from './opArgs.mts';
import { setPageSetup, setTheme } from './pageOps.mts';
import { insertPicture, replacePicture } from './pictureOps.mts';
import { applyStyle, clearDirectFormatting, formatParagraph, formatRuns, setStyle } from './styleOps.mts';
import { formatTable, setTableStyle } from './tableFormat.mts';

export const FORMAT_OPS: ReadonlyMap<string, WordOpHandler> = new Map([
    ['set_style', setStyle], ['apply_style', applyStyle], ['clear_direct_formatting', clearDirectFormatting],
    ['format_paragraph', formatParagraph], ['format_runs', formatRuns], ['set_theme', setTheme],
    ['set_table_style', setTableStyle], ['format_table', formatTable], ['set_page_setup', setPageSetup],
    ['insert_picture', insertPicture], ['replace_picture', replacePicture],
]);

const ALIASES: Readonly<Record<string, string>> = Object.freeze({
    format_text: 'format_runs', set_font: 'format_runs', set_text_format: 'format_runs', bold: 'format_runs',
    set_paragraph_style: 'apply_style', change_style: 'apply_style', modify_style: 'set_style', update_style: 'set_style',
    clear_formatting: 'clear_direct_formatting', remove_formatting: 'clear_direct_formatting', reset_formatting: 'clear_direct_formatting',
    set_spacing: 'format_paragraph', set_alignment: 'format_paragraph', align: 'format_paragraph',
    set_margins: 'set_page_setup', set_page_size: 'set_page_setup', set_orientation: 'set_page_setup', page_setup: 'set_page_setup',
    set_table_borders: 'format_table', shade_cells: 'format_table', set_fill_line: 'format_table',
    add_picture: 'insert_picture', add_image: 'insert_picture', insert_image: 'insert_picture', add_logo: 'insert_picture',
    replace_image: 'replace_picture', set_image: 'replace_picture',
});

/** The refusal of an operation name Word does not have. `textOps` are the text operations' names. */
export function unknownOperation(name: string, i: number, textOps: readonly string[]): string {
    const alias = ALIASES[name];
    if (alias) return `Operation ${i}: "${name}" is not an operation for Word documents; use ${alias}: ${SIGNATURES[alias]?.sig}. Example: ${SIGNATURES[alias]?.example}`;
    return `Operation ${i}: "${name}" is not an operation for Word documents. The operations: ${[...textOps, ...FORMAT_OPS.keys()].join(', ')}.`;
}
