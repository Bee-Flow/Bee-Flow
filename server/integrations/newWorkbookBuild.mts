/**
 * Whether a create_spreadsheet call that holds most of an uploaded workbook builds something the upload is not
 * (./builtFileGuard.mts builderGuard lets such a build through; a rebuild of the upload with small changes stays
 * office_edit on the person's own file):
 *
 *   sheetNamesOf(text)             the sheet names an upload's text gives: core/documents/documentParser.js heads every
 *                                  sheet of a workbook with more than one with "### Sheet: <name>" (a hidden sheet
 *                                  carries " (hidden)" after it); [] for a workbook of one sheet
 *   addsToWorkbook(args, names)    the build is a dashboard or an analysis of the upload: it has charts, or more sheets
 *                                  than the upload with at least one name the upload lacks (a sheet renamed is no
 *                                  new sheet)
 *
 * Combining the upload with another file of the chat is the guard's own check, over the facts of those files.
 * Plain string scanning: no regular expression runs over the upload's text.
 */

const SHEET_HEAD = '### Sheet: ';
const HIDDEN_MARKS = [' (very hidden)', ' (hidden)'];

/** The sheet names in an upload's extracted text, in order; [] when it names none (one sheet). */
export function sheetNamesOf(text: string): string[] {
    const names: string[] = [];
    for (const line of text.split('\n')) {
        if (!line.startsWith(SHEET_HEAD)) continue;
        let name = line.slice(SHEET_HEAD.length).trim();
        const mark = HIDDEN_MARKS.find((m) => name.endsWith(m));
        if (mark) name = name.slice(0, -mark.length).trim();
        if (name) names.push(name);
    }
    return names;
}

const asSheets = (args: Record<string, unknown>): Array<Record<string, unknown>> => (Array.isArray(args.sheets)
    ? args.sheets.filter((s): s is Record<string, unknown> => !!s && typeof s === 'object' && !Array.isArray(s))
    : []);

/** A build of the upload that adds charts, or sheets the upload lacks: a new workbook, not a rebuild. */
export function addsToWorkbook(args: Record<string, unknown>, uploadSheets: readonly string[]): boolean {
    const sheets = asSheets(args);
    if (sheets.some((s) => Array.isArray(s.charts) && s.charts.length > 0)) return true;
    if (sheets.length <= Math.max(1, uploadSheets.length)) return false;
    const known = new Set(uploadSheets.map((n) => n.toLowerCase()));
    return sheets.some((s) => typeof s.name === 'string' && s.name.trim() !== '' && !known.has(s.name.trim().toLowerCase()));
}
