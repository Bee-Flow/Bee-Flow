// What a row of the Documents overview is, by what it becomes when you download it: Word, Excel, PowerPoint,
// PDF, a picture or a notebook. A file is in its own family; a Bee Flow kind sits under the family it downloads as
// (a text as Word, a sheet as Excel, a presentation as PowerPoint, a designed document as PDF); the row's type says
// which it is.
import { fileKindOf, type FileKind } from '@/components/files/fileParts';

export type Family = 'word' | 'excel' | 'powerpoint' | 'pdf' | 'image' | 'notebook';

/** The type chips, in their order. */
export const FAMILIES: readonly Family[] = ['word', 'excel', 'powerpoint', 'pdf', 'image', 'notebook'];

const FAMILY_OF_DOC_TYPE: Record<string, Family> = { page: 'word', spreadsheet: 'excel', presentation: 'powerpoint', notebook: 'notebook' };

/** The family of a library row: its type, and every laid-out type (quote, invoice, letter…) a PDF. */
export const familyOfDocType = (docType: string): Family => FAMILY_OF_DOC_TYPE[docType] ?? 'pdf';

/** What the library list is asked for a family: its `family` filter, or for notebooks the notebook type. */
export function listFilterOf(family: Family): { family: string } | { docType: string } {
    if (family === 'notebook') return { docType: 'notebook' };
    return { family: family === 'image' ? 'picture' : family };
}

const FILE_FAMILY: Record<string, Family> = { word: 'word', excel: 'excel', powerpoint: 'powerpoint', pdf: 'pdf', picture: 'image' };

/** The family of a library row: a file's own family, else its type's. */
export function familyOfRow(row: { docType: string; file?: { family?: string } | null }): Family {
    if (row.docType === 'file') return FILE_FAMILY[row.file?.family ?? ''] ?? 'pdf';
    return familyOfDocType(row.docType);
}

const FAMILY_OF_KIND: Partial<Record<FileKind, Family>> = { word: 'word', spreadsheet: 'excel', presentation: 'powerpoint', pdf: 'pdf', image: 'image', notebook: 'notebook' };
const IMAGE_ENDINGS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.heic'];

/** The family of a real file by its name; null for a file of none of them (a text file, a zip). */
export function familyOfFileName(name: string): Family | null {
    const lower = name.toLowerCase();
    if (IMAGE_ENDINGS.some((e) => lower.endsWith(e))) return 'image';
    return FAMILY_OF_KIND[fileKindOf(name)] ?? null;
}

const KIND_OF_FAMILY: Record<Family, FileKind> = { word: 'word', excel: 'spreadsheet', powerpoint: 'presentation', pdf: 'pdf', image: 'image', notebook: 'notebook' };

/** The glyph a family is drawn with (the shared file-type glyph). */
export const kindOfFamily = (family: Family): FileKind => KIND_OF_FAMILY[family];
