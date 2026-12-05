/**
 * What a team project's Library and Meetings read: the documents and the
 * meeting notes filed into the project (GET /api/projects/:id/resources,
 * `documents` and `meetings`), the folders of its Documents
 * (routes/projects/documentFolders.mts) and its reference files
 * (routes/projects/workspace.js, projects/projectFiles.js toFile).
 */

export type LibraryRole = 'owner' | 'editor' | 'viewer';

/** A document card (documentStore.listProjectDocuments): never the body. */
export interface LibraryDocument {
    id: string;
    name: string;
    docType: string;
    userId: string | null;
    updatedBy: string | null;
    updatedAt: string | null;
    createdAt: string | null;
}

/** One meeting note filed into the project (transcription/projects.js listProjectMeetings). */
export interface ProjectMeeting {
    id: string;
    title: string;
    status: string;
    durationSeconds: number;
    actionItemCount: number;
    createdAt: string | null;
}

/** A notebook or a linked knowledge base, as the resources listing names it. */
export interface LibraryItem {
    id: string;
    name: string;
    userId: string | null;
    description: string | null;
}

export interface DocumentFolder {
    id: string;
    name: string;
}

/** GET /:id/document-folders: the folders, and which folder each placed document is in. */
export interface DocumentFolders {
    folders: DocumentFolder[];
    placements: Record<string, string>;
}

export const FILE_STATUSES = ['ready', 'processing', 'failed'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

/** A reference file: what Bee reads, nobody edits here. */
export interface ProjectFile {
    id: string;
    name: string;
    mimeType: string | null;
    size: number | null;
    status: FileStatus;
    statusReason: string | null;
    /** Personal data was replaced by placeholders before the text was stored. */
    redacted: boolean;
    uploadedBy: string | null;
    createdAt: string | null;
}

export interface ProjectFiles {
    files: ProjectFile[];
    kbId: string | null;
}
