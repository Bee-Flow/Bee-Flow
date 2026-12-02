/**
 * Which Office format a package is, from its main part's content type (never
 * from the file name). The main part is the target of the package's
 * officeDocument relationship (_rels/.rels); a package without one is
 * recognised by an Override with a known main content type.
 *
 *   xlsx / xlsm   workbook (and template), macro-enabled workbook
 *   docx / docm   document (and template), macro-enabled document
 *   pptx / pptm   presentation (template, slide show), macro-enabled presentation
 *
 * Another Office main part (a binary .xlsb workbook, a drawing) is
 * 'unsupported_format'; a package with no main part at all is 'not_office'.
 */
import { officeError } from './errors.mts';

export type OfficeFormat = 'xlsx' | 'xlsm' | 'docx' | 'docm' | 'pptx' | 'pptm';
export type OfficeFamily = 'spreadsheet' | 'document' | 'presentation';

export interface FormatInfo {
    format: OfficeFormat;
    family: OfficeFamily;
    macroEnabled: boolean;
    /** A template (.xltx, .dotx, .potx and their macro-enabled kin). */
    template: boolean;
    /** The main part ("xl/workbook.xml", "word/document.xml", "ppt/presentation.xml"). */
    mainPart: string;
    mainContentType: string;
    /** Written in strict conformance (purl.oclc.org namespaces), which the format modules may not read. */
    strict: boolean;
}

const OXML = 'application/vnd.openxmlformats-officedocument.';

const MAIN_TYPES: ReadonlyMap<string, { format: OfficeFormat; template: boolean }> = new Map([
    [`${OXML}spreadsheetml.sheet.main+xml`, { format: 'xlsx', template: false }],
    [`${OXML}spreadsheetml.template.main+xml`, { format: 'xlsx', template: true }],
    ['application/vnd.ms-excel.sheet.macroEnabled.main+xml', { format: 'xlsm', template: false }],
    ['application/vnd.ms-excel.template.macroEnabled.main+xml', { format: 'xlsm', template: true }],
    [`${OXML}wordprocessingml.document.main+xml`, { format: 'docx', template: false }],
    [`${OXML}wordprocessingml.template.main+xml`, { format: 'docx', template: true }],
    ['application/vnd.ms-word.document.macroEnabled.main+xml', { format: 'docm', template: false }],
    ['application/vnd.ms-word.template.macroEnabledTemplate.main+xml', { format: 'docm', template: true }],
    [`${OXML}presentationml.presentation.main+xml`, { format: 'pptx', template: false }],
    [`${OXML}presentationml.slideshow.main+xml`, { format: 'pptx', template: false }],
    [`${OXML}presentationml.template.main+xml`, { format: 'pptx', template: true }],
    ['application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml', { format: 'pptm', template: false }],
    ['application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml', { format: 'pptm', template: false }],
    ['application/vnd.ms-powerpoint.template.macroEnabled.main+xml', { format: 'pptm', template: true }],
]);

const FAMILY: Readonly<Record<OfficeFormat, OfficeFamily>> = {
    xlsx: 'spreadsheet', xlsm: 'spreadsheet', docx: 'document', docm: 'document', pptx: 'presentation', pptm: 'presentation',
};
const MACRO_ENABLED = new Set<OfficeFormat>(['xlsm', 'docm', 'pptm']);

export function isMainContentType(contentType: string): boolean {
    return MAIN_TYPES.has(contentType);
}

/** The format of a package whose main part is `mainPart` with `contentType`. */
export function formatOf(mainPart: string, contentType: string | undefined, strict: boolean): FormatInfo {
    const known = contentType ? MAIN_TYPES.get(contentType) : undefined;
    if (!known) throw officeError(contentType ? 'unsupported_format' : 'not_office', contentType || 'no content type for the main part');
    return {
        format: known.format,
        family: FAMILY[known.format],
        macroEnabled: MACRO_ENABLED.has(known.format),
        template: known.template,
        mainPart,
        mainContentType: contentType as string,
        strict,
    };
}

/** The file extension that matches a format and its template flag ("xltx", "dotm", ...). */
export function extensionFor(info: Pick<FormatInfo, 'format' | 'template'>): string {
    if (!info.template) return info.format;
    const templates: Readonly<Record<OfficeFormat, string>> = { xlsx: 'xltx', xlsm: 'xltm', docx: 'dotx', docm: 'dotm', pptx: 'potx', pptm: 'potm' };
    return templates[info.format];
}
