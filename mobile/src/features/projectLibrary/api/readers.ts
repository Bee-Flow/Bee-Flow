/**
 * The Library's own answers, read by allow-list: the folders and their
 * placements, and a reference file. The documents and meetings come in the
 * project's resources listing, which features/projects reads.
 */

import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';
import { withId } from '@/shared/lib/withId';

import { FILE_STATUSES, type DocumentFolder, type DocumentFolders, type ProjectFile, type ProjectFiles } from '../model/types';

const readFolder: (raw: unknown) => DocumentFolder = shapeOf({ id: field.str(''), name: field.str('') });

/** GET /:id/document-folders: `{ folders, placements: { documentId: folderId } }`. */
export function readDocumentFolders(raw: unknown): DocumentFolders {
    const placements: Record<string, string> = {};
    for (const [doc, folder] of Object.entries(field.record<Record<string, unknown>>({})(pick(raw, 'placements')))) {
        if (typeof folder === 'string' && folder) placements[doc] = folder;
    }
    return { folders: withId(shapeListOf({ id: field.str(''), name: field.str('') })(pick(raw, 'folders'))), placements };
}

/** POST and PATCH answer `{ folder }`. */
export function readFolderAnswer(raw: unknown): DocumentFolder | null {
    return nullable(readFolder)(pick(raw, 'folder'));
}

const readFile: (raw: unknown) => ProjectFile = shapeOf({
    id: field.str(''),
    name: field.str(''),
    mimeType: field.strOrNull,
    size: field.numOrNull,
    status: field.oneOf(FILE_STATUSES, 'processing'),
    statusReason: field.strOrNull,
    redacted: field.bool(false),
    uploadedBy: field.strOrNull,
    createdAt: field.strOrNull,
});

/** GET /:id/files: `{ files, kbId }`. */
export function readProjectFiles(raw: unknown): ProjectFiles {
    return { files: withId(field.list(readFile)(pick(raw, 'files'))), kbId: field.strOrNull(pick(raw, 'kbId')) };
}

/** POST /:id/files answers 201 `{ file }`. */
export function readFileAnswer(raw: unknown): ProjectFile | null {
    return nullable(readFile)(pick(raw, 'file'));
}
