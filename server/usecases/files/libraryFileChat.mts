/**
 * A library file and the chat, both ways (routes/studioDocuments/libraryFiles.mts).
 *
 *   askAboutLibraryFile   "Ask Bee" on a library file: a row with the file's card goes into a conversation (a new
 *                         regular chat, in the file's project when it is filed in one, or the caller's own chat), so
 *                         office_inspect / office_edit / view_file_pages / undo_file_change find it as a file of that
 *                         conversation (core/documents/libraryFileSource.mts). A change is the library file's next
 *                         version for somebody who may edit it, a copy in the chat for a reader.
 *   saveChatFileToLibrary "Save to Documents" (or to a project) for a file of a conversation: every version of its
 *                         line is copied into a new library file, version for version, with its origin pointing back
 *                         to the conversation. The chat keeps its own versions.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { collectChatFiles } from '../../core/documents/chatFiles.mts';
import { isLibraryFileKey, parseLibraryFileKey } from '../../core/documents/libraryFileSource.mts';
import { lineOf, officeFilesOf, type ResolvedOfficeFile } from '../../core/documents/officeFileRef.mts';
import { OfficeFileUnavailable, readOwnFile, type OfficeStorage } from '../../core/documents/officeFileVersions.mts';
import { previewFormatOf } from '../../core/documents/preview/previewSource.mts';
import { contentTypeOf, libraryFormatOf } from '../../stores/document/libraryFileFormats.mts';
import type { RestoreDeps, StoredRow } from './restoreFileVersion.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');

type Row = Record<string, unknown>;
export interface FileView {
    document: { id: string; name: string; projectId?: string | null; file?: { format: string; version: number; size: number } } & Row;
    versions: Array<{ version: number; storageKey: string; url: string; format: string; size: number }>;
    canEdit: boolean;
}

export interface LibraryChatDeps extends Pick<RestoreDeps, 'readMessages' | 'appendRow'> {
    files: {
        getFile(id: string, actor: string): Promise<FileView | null>;
        addFile(input: Record<string, unknown>): Promise<Row & { id: string }>;
    };
    /** A new regular chat of this person (in a project when given): its id. */
    createConversation(userId: string, projectId: string | null): Promise<string>;
    /** The conversation's title as its owner reads it, or null. */
    conversationTitle(conversationId: string, userId: string): Promise<string | null>;
    /** Whether the person may add to this project (editor or owner). */
    mayAddToProject(userId: string, projectId: string): Promise<boolean>;
    storage: OfficeStorage;
    limits: { maxFileBytes: number };
}

const OFFICE_OR_PDF = new Set(['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm', 'pdf']);
const CARD_KIND: Readonly<Record<string, string>> = Object.freeze({ docx: 'word', docm: 'word', xlsx: 'spreadsheet', xlsm: 'spreadsheet', pptx: 'presentation', pptm: 'presentation', pdf: 'pdf' });

/** The name the chat knows the file by: its title, with its format's extension. */
export function chatNameOf(title: string, format: string): string {
    const ext = format === 'jpeg' ? 'jpg' : format;
    const lower = title.toLowerCase();
    return lower.endsWith(`.${ext}`) || (format === 'jpeg' && lower.endsWith('.jpeg')) ? title : `${title}.${ext}`;
}

function anchorOf(messages: readonly StoredRow[]): string | null {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const id = messages[i]?.id;
        if (typeof id === 'string' && id) return id;
    }
    return null;
}

/** The card of a library file's current version, as the chat stores cards (core/documents/chatFiles.mts reads `officeOf`). */
function libraryCard(view: FileView): Record<string, unknown> {
    const current = view.versions[view.versions.length - 1] as FileView['versions'][number];
    const name = chatNameOf(view.document.name, current.format);
    return {
        kind: CARD_KIND[current.format] || 'file', name, url: current.url, size: current.size, mimeType: contentTypeOf(current.format), source: 'library_file',
        documentId: view.document.id,
        officeOf: { name, version: current.version, storageKey: current.storageKey, format: current.format },
    };
}

/** Put the file's card into a conversation; a new regular chat when none is named. */
export async function askAboutLibraryFile(
    input: { documentId: string; userId: string; conversationId?: string | null },
    deps: LibraryChatDeps,
): Promise<{ conversationId: string; card: Record<string, unknown>; message: StoredRow }> {
    const view = await deps.files.getFile(input.documentId, input.userId);
    if (!view) throw new HttpError(404, 'document_not_found', 'Document not found');
    const format = view.versions[view.versions.length - 1]?.format ?? '';
    if (!OFFICE_OR_PDF.has(format)) throw new HttpError(415, 'file_not_for_chat', 'Only Word, Excel, PowerPoint and PDF files can be opened in a chat.');
    let conversationId = input.conversationId || null;
    let messages: StoredRow[] = [];
    if (conversationId) {
        const read = await deps.readMessages(conversationId, input.userId);
        if (!read) throw new HttpError(404, 'conversation_not_found', 'Conversation not found');
        messages = read;
    } else {
        conversationId = await deps.createConversation(input.userId, view.document.projectId ?? null);
    }
    const card = libraryCard(view);
    const officeOf = card.officeOf as { name: string; version: number };
    const how = view.canEdit
        ? 'Change it with office_edit: each change becomes its next version in Documents, for everyone who can open it.'
        : 'The person may only read it in Documents: a change is kept as a copy in this chat.';
    const message: StoredRow = {
        id: randomUUID(), role: 'assistant', files: [card], timestamp: new Date().toISOString(),
        // What the model reads back on a later turn; the chat shows its own words for it (fileOpen).
        content: `The file "${officeOf.name}" (version ${officeOf.version}) from Documents is part of this conversation. ${how}`,
        fileOpen: { documentId: view.document.id, name: officeOf.name, version: officeOf.version, canEdit: view.canEdit },
    };
    await deps.appendRow(conversationId, input.userId, message, { anchorId: anchorOf(messages), messages });
    return { conversationId, card, message };
}

/** The versions of a file's line in a conversation, one per number, oldest first. */
function lineVersions(files: readonly ResolvedOfficeFile[], name: string): ResolvedOfficeFile[] {
    const wanted = name.toLowerCase();
    const named = [...files].reverse().find((f) => f.name.toLowerCase() === wanted);
    if (!named) return [];
    const line = lineOf(named).toLowerCase();
    const byVersion = new Map<number, ResolvedOfficeFile>();
    for (const f of files) if (lineOf(f).toLowerCase() === line) byVersion.set(f.version, f);
    return [...byVersion.values()].sort((a, b) => a.version - b.version);
}

const formatOf = (file: ResolvedOfficeFile): string | null => libraryFormatOf(file.name) ?? (file.format ? libraryFormatOf(`x.${file.format}`) : null) ?? previewFormatOf(file.storageKey);

/** The bytes of every version of the line, with what made each (the upload, a change in the chat). */
async function versionsOf(line: readonly ResolvedOfficeFile[], userId: string, deps: LibraryChatDeps, conversationId: string) {
    const newest = line[line.length - 1] as ResolvedOfficeFile;
    const out = [];
    for (const f of line) {
        const format = formatOf(f);
        if (!format) throw new HttpError(415, 'file_type_unsupported', 'Documents keeps Word, Excel, PowerPoint and PDF files and pictures.');
        let bytes: Buffer;
        try {
            bytes = await readOwnFile(f.storageKey, userId, deps.storage, deps.limits.maxFileBytes);
        } catch (err) {
            if (err instanceof OfficeFileUnavailable) throw new HttpError(404, 'file_not_found', err.message);
            throw err;
        }
        const by = f.storageKey.includes('/uploads/') ? 'upload' as const : 'conversation' as const;
        out.push({ bytes, format, meta: { by, conversationId, ...(f.name !== newest.name ? { name: f.name } : {}) } });
    }
    return out;
}

/** Copy a file of a conversation, with its versions, into the person's Documents (or a project). */
export async function saveChatFileToLibrary(
    input: { conversationId: string; name: string; userId: string; projectId?: string | null; folderId?: string | null },
    deps: LibraryChatDeps,
): Promise<Row & { id: string }> {
    const messages = await deps.readMessages(input.conversationId, input.userId);
    if (!messages) throw new HttpError(404, 'conversation_not_found', 'Conversation not found');
    const files = officeFilesOf(collectChatFiles(messages, input.userId, { trusted: true }), input.userId);
    const line = lineVersions(files, input.name);
    const newest = line[line.length - 1];
    if (!newest) throw new HttpError(404, 'file_not_found', 'This conversation has no file of that name whose original was kept.');
    const library = line.map((f) => parseLibraryFileKey(f.storageKey)).find(Boolean);
    if (library || isLibraryFileKey(newest.storageKey)) throw new HttpError(409, 'already_in_documents', 'This file is already in Documents.');
    if (input.projectId && !await deps.mayAddToProject(input.userId, input.projectId)) throw new HttpError(403, 'project_role', 'Only an editor of the project can add files to it.');
    const title = await deps.conversationTitle(input.conversationId, input.userId);
    return deps.files.addFile({
        userId: input.userId, title: newest.name, versions: await versionsOf(line, input.userId, deps, input.conversationId),
        origin: { kind: 'conversation', conversationId: input.conversationId, ...(title ? { conversationTitle: title } : {}) },
        folderId: input.folderId || null, projectId: input.projectId || null, projectOrgChecked: !!input.projectId,
    });
}
