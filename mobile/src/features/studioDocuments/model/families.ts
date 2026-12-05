/**
 * What a library row is, by what it becomes when it is downloaded: Word,
 * Excel, PowerPoint, PDF, a picture or a notebook (the web's
 * pages/documents/overview/families.ts, with the file-name rule of
 * components/files/fileParts fileKindOf). A file is in its own family; a Bee
 * Flow kind sits under the family it downloads as.
 */

import type { IconName } from '@/shared/ui';

export type Family = 'word' | 'excel' | 'powerpoint' | 'pdf' | 'image' | 'notebook';

/** The type chips, in their order. */
export const FAMILIES: readonly Family[] = ['word', 'excel', 'powerpoint', 'pdf', 'image', 'notebook'];

const FAMILY_OF_DOC_TYPE: Record<string, Family> = { page: 'word', spreadsheet: 'excel', presentation: 'powerpoint', notebook: 'notebook' };

/** The family of a Bee Flow type: every laid-out type (quote, invoice, letter…) is a PDF. */
export const familyOfDocType = (docType: string): Family => (Object.hasOwn(FAMILY_OF_DOC_TYPE, docType) ? FAMILY_OF_DOC_TYPE[docType]! : 'pdf');

/** What the list is asked for a family: its `family` filter, or for notebooks the notebook type. */
export function listFilterOf(family: Family): { family: string } | { docType: string } {
    if (family === 'notebook') return { docType: 'notebook' };
    return { family: family === 'image' ? 'picture' : family };
}

const FILE_FAMILY: Record<string, Family> = { word: 'word', excel: 'excel', powerpoint: 'powerpoint', pdf: 'pdf', picture: 'image' };

/** The family of a library row: a file's own family, else its type's. */
export function familyOfRow(row: { docType: string; file?: { family?: string | null } | null }): Family {
    if (row.docType === 'file') {
        const family = row.file?.family ?? '';
        return Object.hasOwn(FILE_FAMILY, family) ? FILE_FAMILY[family]! : 'pdf';
    }
    return familyOfDocType(row.docType);
}

const ENDINGS: readonly [readonly string[], Family][] = [
    [['.docx', '.docm', '.doc', '.odt', '.rtf'], 'word'],
    [['.xlsx', '.xlsm', '.xls', '.ods', '.csv'], 'excel'],
    [['.pptx', '.pptm', '.ppt', '.odp'], 'powerpoint'],
    [['.pdf'], 'pdf'],
    [['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.tif', '.tiff', '.heic', '.avif'], 'image'],
];

/** The family of a real file by its name; null for a file of none of them (a text file, a zip). */
export function familyOfFileName(name: string): Family | null {
    const lower = name.toLowerCase();
    return ENDINGS.find(([endings]) => endings.some((e) => lower.endsWith(e)))?.[1] ?? null;
}

const ICONS: Record<Family, IconName> = {
    word: 'FileText',
    excel: 'FileSpreadsheet',
    powerpoint: 'Presentation',
    pdf: 'FileType',
    image: 'Image',
    notebook: 'BookOpen',
};

/** The glyph a family is drawn with (the web's file-type glyphs). */
export const familyIcon = (family: Family): IconName => ICONS[family];
