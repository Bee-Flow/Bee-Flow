// @ts-check
/**
 * The file formats the converter takes, and the PDF export each one gets.
 *
 * The export options are LibreOffice's PDF filter options, passed as JSON after the filter name
 * (`pdf:<filter>:<json>`):
 *   - spreadsheets: SinglePageSheets, one page per sheet showing its whole used range as it looks;
 *   - presentations: no notes pages and no hidden slides, so a deck with hidden slides has fewer pages
 *     than slides (LibreOffice's own default leaves hidden slides out as well; this makes it explicit);
 *   - every format: no comments in the margin.
 *
 * FILTER_REVISION goes into the converter version (and so into every cache key built on it): change it
 * whenever these options change, so earlier PDFs are not served for the new settings.
 */

export const FILTER_REVISION = 1;

/** @typedef {'writer' | 'calc' | 'impress'} OfficeModule */

/** @type {Readonly<Record<string, OfficeModule>>} */
const MODULE_BY_FORMAT = Object.freeze({
    docx: 'writer', doc: 'writer', odt: 'writer', rtf: 'writer',
    xlsx: 'calc', xls: 'calc', ods: 'calc',
    pptx: 'impress', ppt: 'impress', odp: 'impress',
});

const bool = (/** @type {boolean} */ value) => ({ type: 'boolean', value: String(value) });

/** @type {Readonly<Record<OfficeModule, { filter: string, options: Record<string, { type: string, value: string }> }>>} */
const EXPORT = Object.freeze({
    writer: { filter: 'writer_pdf_Export', options: { ExportNotes: bool(false) } },
    calc: { filter: 'calc_pdf_Export', options: { ExportNotes: bool(false), SinglePageSheets: bool(true) } },
    impress: {
        filter: 'impress_pdf_Export',
        options: { ExportNotes: bool(false), ExportNotesPages: bool(false), ExportOnlyNotesPages: bool(false), ExportHiddenSlides: bool(false) },
    },
});

export const SUPPORTED_FORMATS = Object.freeze(Object.keys(MODULE_BY_FORMAT));

/**
 * The format named by a request (`docx`, `.DOCX`), or '' when it is not one the converter takes.
 * @param {unknown} raw
 */
export function normaliseFormat(raw) {
    if (typeof raw !== 'string') return '';
    const f = raw.trim().toLowerCase();
    const bare = f.startsWith('.') ? f.slice(1) : f;
    return Object.hasOwn(MODULE_BY_FORMAT, bare) ? bare : '';
}

/**
 * The office module that converts a supported format ('writer', 'calc', 'impress'), or '' for another.
 * @param {string} format
 */
export function moduleOf(format) {
    return Object.hasOwn(MODULE_BY_FORMAT, format) ? MODULE_BY_FORMAT[format] : '';
}

/**
 * The `--convert-to` argument for a supported format.
 * @param {string} format a value normaliseFormat returned
 */
export function convertToArgument(format) {
    const module = MODULE_BY_FORMAT[format];
    if (!module) throw new Error(`unsupported format: ${format}`);
    const { filter, options } = EXPORT[module];
    return `pdf:${filter}:${JSON.stringify(options)}`;
}
