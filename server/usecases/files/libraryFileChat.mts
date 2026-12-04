/**
 * A library file and the chat, both ways (routes/studioDocuments/libraryFiles.mts).
 *
 *   askAboutLibraryFile   "Ask Bee" on a library file: a row with the file's card goes into a conversation (a new
 *                         regular chat, in the file's project when it is filed in one, or the caller's own chat), so
 *                         office_inspect / office_edit / view_file_pages / undo_file_change find it as a file of that
 *                         conversation (core/documents/libraryFileSource.mts). A change is the library file's next
 *                         version for somebody who may edit it, a copy in the chat for a reader. A picture is looked
 *                         at with view_image: its sealed version is opened for that turn only, never signed into a
 *                         link or copied into the chat.
 *   saveChatFileToLibrary "Save to Documents" (or to a project) for a file of a conversation: every version of its
 *                         line is copied into a new library file, version for version, with its origin pointing back
 *                         to the conversation. The chat keeps its own versions. Saving the same file line of the same
 *                         conversation again is the same library file (found by its keyed origin, never by the sealed
 *                         origin itself): the chat's versions made since are added as its next versions.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { collectChatFiles, type ChatFile } from '../../core/documents/chatFiles.mts';
import { isLibraryFileKey, parseLibraryFileKey } from '../../core/documents/libraryFileSource.mts';
import { lineOf, officeFilesOf, type ResolvedOfficeFile } from '../../core/documents/officeFileRef.mts';
import { OfficeFileUnavailable, readOwnFile, type OfficeStorage } from '../../core/documents/officeFileVersions.mts';
import { previewFormatOf } from '../../core/documents/preview/previewSource.mts';
import { contentTypeOf, libraryFormatOf, withFormatExtension } from '../../stores/document/libraryFileFormats.mts';
import type { VersionMeta } from '../../stores/document/libraryFiles.mts';
import type { RestoreDeps, StoredRow } from './restoreFileVersion.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');

type Row = Record<string, unknown>;
export interface FileView {
    document: { id: string; name: string; projectId?: string | null; archived?: boolean; file?: { format: string; version: number; size: number; origin?: { kind?: string; conversationId?: string; line?: string } | null } } & Row;
    versions: Array<{ version: number; storageKey: string; url: string; format: string; size: number; by?: string | null; conversationId?: string | null; chatVersion?: number | null }>;
    canEdit: boolean;
}

type NewVersionInput = { bytes: Buffer; format: string; meta: VersionMeta; maxVersions: number };

export interface LibraryChatDeps extends Pick<RestoreDeps, 'readMessages' | 'appendRow'> {
    files: {
        getFile(id: string, actor: string): Promise<FileView | null>;
        addFile(input: Record<string, unknown>): Promise<Row & { id: string }>;
        /** The library file this person saved from this conversation's file line, or null. */
        findByOrigin(userId: string, ref: { conversationId: string; line: string }): Promise<string | null>;
        addVersion(documentId: string, actor: string, input: NewVersionInput): Promise<{ status: string }>;
        /** A new, empty file the person acted on is theirs: leaving its first chat no longer removes it. */
        keepBlank(documentId: string, ownerId: string): Promise<void>;
    };
    /** A new regular chat of this person (in a project when given), called `title` until a model names it: its id. */
    createConversation(userId: string, projectId: string | null, title: string): Promise<string>;
    /** The conversation's title as its owner reads it, or null. */
    conversationTitle(conversationId: string, userId: string): Promise<string | null>;
    /** Whether the person may add to this project (editor or owner). */
    mayAddToProject(userId: string, projectId: string): Promise<boolean>;
    /** A designed document's content fingerprint (core/documents/chatFileVersion.mts) for a reader of it, or null. */
    documentFingerprint?(documentId: string, userId: string): Promise<string | null>;
    storage: OfficeStorage;
    limits: { maxFileBytes: number; maxVersions: number };
}

const PICTURES = new Set(['png', 'jpeg', 'webp', 'gif']);
const FOR_CHAT = new Set(['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm', 'pdf', ...PICTURES]);
const CARD_KIND: Readonly<Record<string, string>> = Object.freeze({
    docx: 'word', docm: 'word', xlsx: 'spreadsheet', xlsm: 'spreadsheet', pptx: 'presentation', pptm: 'presentation', pdf: 'pdf',
    png: 'image', jpeg: 'image', webp: 'image', gif: 'image',
});

/** The name the chat knows the file by: its title, with its format's extension. */
export const chatNameOf = (title: string, format: string): string => withFormatExtension(title, format);

function anchorOf(messages: readonly StoredRow[]): string | null {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const id = messages[i]?.id;
        if (typeof id === 'string' && id) return id;
    }
    return null;
}

type Built = NonNullable<ChatFile['built']>;

/** The card of a library file's current version, as the chat stores cards (core/documents/chatFiles.mts reads `officeOf`). */
function libraryCard(view: FileView, built: Built | null): Record<string, unknown> {
    const current = view.versions[view.versions.length - 1] as FileView['versions'][number];
    const name = chatNameOf(view.document.name, current.format);
    return {
        kind: CARD_KIND[current.format] || 'file', name, url: current.url, size: current.size, mimeType: contentTypeOf(current.format), source: 'library_file',
        documentId: view.document.id,
        officeOf: { name, version: current.version, storageKey: current.storageKey, format: current.format, library: { documentId: view.document.id }, ...(built ? { built } : {}) },
    };
}

/**
 * A PDF saved from a chat that made it from a designed document (document_download): that document, when the file is
 * still the version the chat saved and the document still holds what the PDF shows (same fingerprint). The chat then
 * changes the document and delivers it as the file's next version (core/documents/pdfChangePath.mts), instead of
 * rewriting text a browser drew glyph by glyph or rebuilding its pages. Null for anything else, never throws.
 */
async function builtOf(view: FileView, userId: string, deps: LibraryChatDeps): Promise<Built | null> {
    const saved = savedPdfOf(view);
    if (!saved || !deps.documentFingerprint) return null;
    try {
        const messages = await deps.readMessages(saved.conversationId, userId);
        const made = collectChatFiles(messages ?? [], userId, { trusted: true })
            .filter((f) => f.built && f.version === saved.chatVersion && (f.line || f.name).toLowerCase() === saved.line).pop();
        if (!made?.built) return null;
        const now = await deps.documentFingerprint(made.built.documentId, userId);
        return now && now === made.built.fingerprint ? made.built : null;
    } catch {
        return null;
    }
}

/** A PDF whose current version is the one saved from a chat: that chat, its file line and the chat's version number. */
function savedPdfOf(view: FileView): { conversationId: string; line: string; chatVersion: number } | null {
    const current = view.versions[view.versions.length - 1];
    const origin = view.document.file?.origin;
    if (current?.format !== 'pdf' || current.by !== 'conversation' || origin?.kind !== 'conversation') return null;
    const conversationId = current.conversationId || origin.conversationId;
    if (!conversationId || typeof current.chatVersion !== 'number') return null;
    return { conversationId, line: (origin.line || '').toLowerCase(), chatVersion: current.chatVersion };
}

/** A new, empty file ("New" → Word): its first change names it (stores/document/libraryFileWrites.mts firstName). */
function newFileNote(view: FileView): string {
    const fresh = view.canEdit && view.versions.length === 1 && view.versions[0]?.by === 'blank';
    return fresh ? ' It is new and empty: in your first office_edit give it a short name that says what it holds, in the person\'s language and with spaces as a person writes it ("Memo nieuwe vakantieregel"), with saveAs. It then has that name everywhere.' : '';
}

/**
 * Put the file's card into a conversation; a new regular chat when none is named. The row's text names no place of
 * the app: the model copied "in Documents" from it into answers in another language.
 */
export async function askAboutLibraryFile(
    input: { documentId: string; userId: string; conversationId?: string | null },
    deps: LibraryChatDeps,
): Promise<{ conversationId: string; card: Record<string, unknown>; message: StoredRow }> {
    const view = await deps.files.getFile(input.documentId, input.userId);
    if (!view) throw new HttpError(404, 'document_not_found', 'Document not found');
    const format = view.versions[view.versions.length - 1]?.format ?? '';
    if (!FOR_CHAT.has(format)) throw new HttpError(415, 'file_not_for_chat', 'Only Word, Excel, PowerPoint and PDF files and pictures can be opened in a chat.');
    let conversationId = input.conversationId || null;
    let messages: StoredRow[] = [];
    if (conversationId) {
        const read = await deps.readMessages(conversationId, input.userId);
        if (!read) throw new HttpError(404, 'conversation_not_found', 'Conversation not found');
        messages = read;
    }
    // Opened in a chat again (Bewerken from Documents): a new, empty file is the person's from now on. Its own first
    // chat is opened before it is marked as new (libraryBlankFile.createBlankFile), so this never undoes that mark.
    await deps.files.keepBlank(view.document.id, input.userId);
    const built = await builtOf(view, input.userId, deps);
    const card = libraryCard(view, built);
    // A new chat is called after its file (not "New Chat") until its first answer names it (finalizeAftercare.scheduleTitle).
    conversationId ??= await deps.createConversation(input.userId, view.document.projectId ?? null, String(card.name));
    const officeOf = card.officeOf as { name: string; version: number };
    const how = PICTURES.has(format) ? 'It is a picture: look at it with view_image.'
        : built && view.canEdit ? `It was made from document ${built.documentId}: change that document (document_read, document_edit) and document_download "pdf", which becomes this file's next version.`
        : view.canEdit ? 'Change it with office_edit: each change becomes its next version, for everyone who can open it.'
            : 'The person may only read it: a change is kept as a copy in this chat, and their file stays as it was.';
    const message: StoredRow = {
        id: randomUUID(), role: 'assistant', files: [card], timestamp: new Date().toISOString(),
        // What the model reads back on a later turn; the chat shows its own words for it (fileOpen).
        content: `The person's own file "${officeOf.name}" (version ${officeOf.version}) is part of this conversation. ${how}${newFileNote(view)}`,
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

/** The bytes of these versions of the line, with what made each (the upload, a change in the chat). */
async function versionsOf(line: readonly ResolvedOfficeFile[], userId: string, deps: LibraryChatDeps, conversationId: string, newest: ResolvedOfficeFile) {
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
        out.push({ bytes, format, meta: { by, conversationId, chatVersion: f.version, ...(f.name !== newest.name ? { name: f.name } : {}) } as VersionMeta });
    }
    return out;
}

type SaveInput = { conversationId: string; name: string; userId: string; projectId?: string | null; folderId?: string | null };
export interface SavedChatFile { document: Row & { id: string }; alreadyInDocuments: boolean }

/** The newest chat version a library file already holds of this conversation's line (0: none). */
function copiedUpTo(view: FileView, line: readonly ResolvedOfficeFile[], conversationId: string): number {
    const kept = view.versions.filter((v) => v.conversationId === conversationId && (v.by === 'upload' || v.by === 'conversation'));
    // A version saved before chat numbers were kept: the line's versions were copied in order.
    return kept.reduce((most, v, i) => Math.max(most, v.chatVersion ?? line[i]?.version ?? 0), 0);
}

/** A library file saved from this line before: the chat's versions made since become its next versions. */
async function keepNewerVersions(documentId: string, line: readonly ResolvedOfficeFile[], input: SaveInput, deps: LibraryChatDeps): Promise<SavedChatFile> {
    const view = await deps.files.getFile(documentId, input.userId);
    if (!view) throw new HttpError(404, 'file_not_found', 'This file is no longer in Documents.');
    const copied = copiedUpTo(view, line, input.conversationId);
    const newer = line.filter((f) => f.version > copied);
    if (!newer.length || view.document.archived === true) return { document: view.document, alreadyInDocuments: true };
    for (const version of await versionsOf(newer, input.userId, deps, input.conversationId, line[line.length - 1] as ResolvedOfficeFile)) {
        await deps.files.addVersion(documentId, input.userId, { ...version, maxVersions: deps.limits.maxVersions });
    }
    const after = await deps.files.getFile(documentId, input.userId);
    return { document: after?.document ?? view.document, alreadyInDocuments: true };
}

/**
 * A line that is a Documents file (put into the chat with "Ask Bee", changed there): saving it is that file, as the
 * reader opens it. A reader's own copy of a Documents file is not saved as a second one: it answers that Documents
 * file. Only a line whose Documents file the reader can no longer open is refused (409).
 */
async function libraryFileOfLine(line: readonly ResolvedOfficeFile[], newest: ResolvedOfficeFile, userId: string, deps: LibraryChatDeps): Promise<SavedChatFile | null> {
    // Newest first: a line whose later versions are the reader's own copy (the Documents file was not theirs to
    // change) still IS that Documents file; every file action, Edit too, opens it there.
    const tried = new Set<string>();
    for (const file of [newest, ...[...line].reverse()]) {
        const documentId = parseLibraryFileKey(file.storageKey)?.documentId;
        if (!documentId || tried.has(documentId)) continue;
        tried.add(documentId);
        const kept = await deps.files.getFile(documentId, userId);
        if (kept) return { document: kept.document, alreadyInDocuments: true };
    }
    if (tried.size || line.some((f) => isLibraryFileKey(f.storageKey))) throw new HttpError(409, 'already_in_documents', 'This file is already in Documents.');
    return null;
}

const isAlreadyKept = (e: unknown): boolean => (e as { errorClass?: string })?.errorClass === 'already_in_documents';

/**
 * Copy a file of a conversation, with its versions, into the person's Documents (or a project); the same line of the
 * same conversation saved again is the library file saved before, with the chat's newer versions added.
 */
export async function saveChatFileToLibrary(input: SaveInput, deps: LibraryChatDeps): Promise<SavedChatFile> {
    const messages = await deps.readMessages(input.conversationId, input.userId);
    if (!messages) throw new HttpError(404, 'conversation_not_found', 'Conversation not found');
    const files = officeFilesOf(collectChatFiles(messages, input.userId, { trusted: true }), input.userId);
    const line = lineVersions(files, input.name);
    const newest = line[line.length - 1];
    if (!newest) throw new HttpError(404, 'file_not_found', 'This conversation has no file of that name whose original was kept.');
    const kept = await libraryFileOfLine(line, newest, input.userId, deps);
    if (kept) return kept;
    if (input.projectId && !await deps.mayAddToProject(input.userId, input.projectId)) throw new HttpError(403, 'project_role', 'Only an editor of the project can add files to it.');
    const originRef = { conversationId: input.conversationId, line: lineOf(newest) };
    const existing = await deps.files.findByOrigin(input.userId, originRef);
    if (existing) return keepNewerVersions(existing, line, input, deps);
    const title = await deps.conversationTitle(input.conversationId, input.userId);
    try {
        const document = await deps.files.addFile({
            userId: input.userId, title: newest.name, versions: await versionsOf(line, input.userId, deps, input.conversationId, newest),
            origin: { kind: 'conversation', conversationId: input.conversationId, line: originRef.line, ...(title ? { conversationTitle: title } : {}) },
            folderId: input.folderId || null, projectId: input.projectId || null, projectOrgChecked: !!input.projectId, originRef,
        });
        return { document, alreadyInDocuments: false };
    } catch (e) {
        // Saved twice at once: the other save made the file.
        const made = isAlreadyKept(e) ? await deps.files.findByOrigin(input.userId, originRef) : null;
        if (!made) throw e;
        return keepNewerVersions(made, line, input, deps);
    }
}
