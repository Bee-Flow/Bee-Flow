// What a row of the Documents overview is, by what it becomes when you download it: Word, Excel, PowerPoint,
// PDF, a picture or a notebook. A Bee Flow kind sits under the family it downloads as (a text as Word, a sheet as
// Excel, a presentation as PowerPoint, a designed document as PDF); the row's type says which it is.
import { fileKindOf, type FileKind } from '@/components/files/fileParts';

export type Family = 'word' | 'excel' | 'powerpoint' | 'pdf' | 'image' | 'notebook';

/** The type chips, in their order. */
export const FAMILIES: readonly Family[] = ['word', 'excel', 'powerpoint', 'pdf', 'image', 'notebook'];

const FAMILY_OF_DOC_TYPE: Record<string, Family> = { page: 'word', spreadsheet: 'excel', presentation: 'powerpoint', notebook: 'notebook' };

/** The family of a library row: its type, and every laid-out type (quote, invoice, letter…) a PDF. */
export const familyOfDocType = (docType: string): Family => FAMILY_OF_DOC_TYPE[docType] ?? 'pdf';

/** The library list's own type filter for a family; null where the library holds none of it (pictures). */
const DOC_TYPE_FILTER: Record<Family, string | null> = { word: 'page', excel: 'spreadsheet', powerpoint: 'presentation', pdf: 'designed', notebook: 'notebook', image: null };
export const docTypeFilterOf = (family: Family): string | null => DOC_TYPE_FILTER[family];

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
