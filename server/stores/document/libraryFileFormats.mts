/**
 * The kinds of file the Documents library keeps as files: Word, Excel and PowerPoint packages, PDF and pictures.
 * Each format has the content type it is served with and the family the library's type chips group it under
 * (the same family a Bee Flow kind downloads as: a page is "word", a sheet "excel", a deck "powerpoint", a designed
 * document "pdf").
 */

export type FileFamily = 'word' | 'excel' | 'powerpoint' | 'pdf' | 'picture';

const FORMATS: Readonly<Record<string, { type: string; family: FileFamily }>> = Object.freeze({
    docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', family: 'word' },
    docm: { type: 'application/vnd.ms-word.document.macroEnabled.12', family: 'word' },
    xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', family: 'excel' },
    xlsm: { type: 'application/vnd.ms-excel.sheet.macroEnabled.12', family: 'excel' },
    pptx: { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', family: 'powerpoint' },
    pptm: { type: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', family: 'powerpoint' },
    pdf: { type: 'application/pdf', family: 'pdf' },
    png: { type: 'image/png', family: 'picture' },
    jpeg: { type: 'image/jpeg', family: 'picture' },
    webp: { type: 'image/webp', family: 'picture' },
    gif: { type: 'image/gif', family: 'picture' },
});

export const LIBRARY_FILE_FORMATS: readonly string[] = Object.freeze(Object.keys(FORMATS));
/**
 * Office files with macros: one already in Documents is still read and served as it is, but none is added and no
 * version of one is stored (its code would run wherever it is opened). A chat keeps taking them.
 */
export const MACRO_FORMATS: readonly string[] = Object.freeze(['docm', 'xlsm', 'pptm']);
export const MACRO_REFUSAL = Object.freeze({ status: 415, code: 'file_macro_unsupported', message: 'Files with macros (.docm, .xlsm, .pptm) cannot be added to Documents.' });
export const FILE_FAMILIES: readonly FileFamily[] = Object.freeze(['word', 'excel', 'powerpoint', 'pdf', 'picture']);

/** The library's format of a file, from its extension or content type; null when the library does not keep it. */
export function libraryFormatOf(name: unknown, contentType?: unknown): string | null {
    const lower = typeof name === 'string' ? name.toLowerCase() : '';
    const dot = lower.lastIndexOf('.');
    const ext = dot >= 0 ? lower.slice(dot + 1) : lower;
    const byExt = ext === 'jpg' ? 'jpeg' : ext;
    if (Object.hasOwn(FORMATS, byExt)) return byExt;
    const type = typeof contentType === 'string' ? contentType.toLowerCase().split(';')[0]?.trim() : '';
    const found = Object.entries(FORMATS).find(([, f]) => f.type === type);
    return found ? found[0] : null;
}

export const contentTypeOf = (format: string): string => FORMATS[format]?.type ?? 'application/octet-stream';
export const familyOfFormat = (format: string): FileFamily | null => FORMATS[format]?.family ?? null;
/** The formats of one family. */
export const formatsOfFamily = (family: FileFamily): string[] => Object.entries(FORMATS).filter(([, f]) => f.family === family).map(([k]) => k);
/** The MIME types an upload into the library may carry (checked by content, middleware/uploadGuard.js). */
export const LIBRARY_UPLOAD_TYPES: readonly string[] = Object.freeze(Object.values(FORMATS).map((f) => f.type));

/** The Bee Flow document types that download as each family. */
export const DOC_TYPES_OF_FAMILY: Readonly<Record<FileFamily, readonly string[]>> = Object.freeze({
    word: ['page'], excel: ['spreadsheet'], powerpoint: ['presentation'],
    pdf: ['invoice', 'quote', 'letter', 'report', 'security', 'document'], picture: [],
});

/** A file's name with its format's extension: as it is when it ends in it (any case; a JPEG in .jpg or .jpeg), else with it added. */
export function withFormatExtension(title: string, format: string): string {
    const ext = format === 'jpeg' ? 'jpg' : format;
    const lower = title.toLowerCase();
    return lower.endsWith(`.${ext}`) || (format === 'jpeg' && lower.endsWith('.jpeg')) ? title : `${title}.${ext}`;
}

/**
 * A name as a person writes it: one written as a slug ("memo-nieuwe-vakantieregel", "kwartaal_cijfers") gets spaces
 * for its dashes and underscores and a capital first letter; a name with a space in it is kept as it is.
 */
export function readableFileName(name: string): string {
    const trimmed = name.trim();
    const dot = trimmed.lastIndexOf('.');
    const ext = dot > 0 && trimmed.length - dot <= 6 ? trimmed.slice(dot) : '';
    const base = ext ? trimmed.slice(0, dot) : trimmed;
    if (/\s/.test(base) || !/[-_]/.test(base)) return trimmed;
    const words = base.split(/[-_]+/).filter(Boolean).join(' ');
    if (!words) return trimmed;
    return `${words.charAt(0).toLocaleUpperCase()}${words.slice(1)}${ext}`;
}

/** The name a file is stored under: what was given, trimmed and cut, else `fallback`. */
export function fileTitle(raw: unknown, fallback: string): string {
    const text = typeof raw === 'string' ? raw : '';
    let out = '';
    for (const ch of text) out += ch < ' ' || ch === '\u007f' ? ' ' : ch;
    const trimmed = out.trim().slice(0, 400);
    return trimmed || fallback;
}
