/**
 * Contract readers for a library file: GET /api/studio-documents/:id/file
 * (stores/document/libraryFileReads.mts getFile and versionView).
 */

import { field, pick, shapeListOf } from '@/core/api/contract';

import { readFileFacts } from './readers';
import type { FileFacts } from '../model/types';

/** How a version came to be (libraryFiles.mts VersionMeta `by`). */
export const VERSION_ORIGINS = ['upload', 'edit', 'restore', 'conversation', 'import', 'blank'] as const;
export type VersionOrigin = (typeof VERSION_ORIGINS)[number];

export interface FileVersion {
    version: number;
    format: string;
    size: number;
    by: VersionOrigin | null;
    /** A restore: the version it brought back. */
    from: number | null;
    createdAt: string | null;
    /** Where the converter finds this version (/api/file-previews). */
    storageKey: string;
}

export interface LibraryFileView {
    id: string;
    name: string;
    projectId: string | null;
    file: FileFacts | null;
    /** Newest first. */
    versions: FileVersion[];
    /** Owner, an editor it is shared with, a project editor: may add and restore versions. */
    canEdit: boolean;
}

const readVersions = shapeListOf({
    version: field.num(1),
    format: field.str(''),
    size: field.num(0),
    by: field.oneOfOrNull(VERSION_ORIGINS),
    from: field.numOrNull,
    createdAt: field.strOrNull,
    storageKey: field.str(''),
});

export function readFileView(raw: unknown): LibraryFileView | null {
    const doc = pick(raw, 'document');
    if (!doc || typeof doc !== 'object') return null;
    return {
        id: field.str('')(pick(doc, 'id')),
        name: field.str('')(pick(doc, 'name')),
        projectId: field.strOrNull(pick(doc, 'projectId')),
        file: readFileFacts(pick(doc, 'file')),
        versions: readVersions(pick(raw, 'versions')).sort((a, b) => b.version - a.version),
        canEdit: pick(raw, 'canEdit') === true,
    };
}
