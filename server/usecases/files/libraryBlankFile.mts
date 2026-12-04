/**
 * "New" → Word, Excel or PowerPoint in Documents (routes/studioDocuments/libraryFiles.mts POST /files/new):
 *
 *   createBlankFile   an empty file of that kind in Documents (./blankOfficeFile.mts), filed in the folder
 *                     or the project it was started from, and the regular chat it opens in ("Ask Bee" on a library
 *                     file, ./libraryFileChat.mts): what Bee changes there is the file's next version. The file is in
 *                     the list at once, as the chat says (stores/document/libraryFileList.mts holdBlank).
 *   abandonBlankFile  its person left the chat without a word: the untouched file goes, and the empty chat with it.
 *
 * Nothing is left behind: an empty file its person did nothing with (no change, new name, move, share or other chat)
 * whose chat got no message of theirs goes when
 * they leave that chat, or else at their next new file. A file whose chat holds a message of its person is
 * never removed here (they may be waiting for Bee), and a changed one is an ordinary file.
 */
import { createRequire } from 'node:module';
import { BLANK_FORMAT, type BlankKind } from './blankOfficeFile.mts';
import { chatNameOf } from './libraryFileChat.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');

type Row = Record<string, unknown>;

export interface BlankFileDeps {
    files: {
        addFile(input: Record<string, unknown>): Promise<Row & { id: string }>;
        holdBlank(documentId: string, ownerId: string, conversationId: string): Promise<void>;
        untouchedBlanks(ownerId: string): Promise<Array<{ documentId: string; conversationId: string }>>;
        archiveBlank(documentId: string, ownerId: string): Promise<boolean>;
    };
    build(kind: BlankKind, ctx: { title: string; sheetName: string; orgId?: string | null; userId?: string | null }): Promise<Buffer>;
    /** "Ask Bee" on the new file: the regular chat it opens in (in its project when it is filed in one). */
    ask(input: { documentId: string; userId: string }): Promise<{ conversationId: string; card: Record<string, unknown>; message: unknown }>;
    mayAddToProject(userId: string, projectId: string): Promise<boolean>;
    deleteForGood(documentId: string, userId: string): Promise<unknown>;
    deleteConversation(conversationId: string, userId: string): Promise<unknown>;
}

/** Remove one untouched empty file and its empty chat. */
async function removeUntouched(userId: string, blank: { documentId: string; conversationId: string }, deps: BlankFileDeps): Promise<void> {
    if (!await deps.files.archiveBlank(blank.documentId, userId)) return;
    await deps.deleteForGood(blank.documentId, userId);
    await deps.deleteConversation(blank.conversationId, userId);
}

export async function createBlankFile(
    input: { userId: string; orgId: string | null; kind: BlankKind; name: string; sheetName: string; folderId?: string | null; projectId?: string | null },
    deps: BlankFileDeps,
): Promise<{ document: Row & { id: string }; conversationId: string; card: Record<string, unknown> }> {
    if (input.projectId && !await deps.mayAddToProject(input.userId, input.projectId)) throw new HttpError(403, 'project_role', 'Only an editor of the project can add files to it.');
    // An earlier one left untouched (its tab closed before its chat was left) goes now.
    for (const left of await deps.files.untouchedBlanks(input.userId)) await removeUntouched(input.userId, left, deps);
    const format = BLANK_FORMAT[input.kind];
    const title = input.name.trim();
    const bare = title.toLowerCase().endsWith(`.${format}`) ? title.slice(0, -(format.length + 1)) : title;
    const bytes = await deps.build(input.kind, { title: bare, sheetName: input.sheetName, orgId: input.orgId, userId: input.userId });
    const document = await deps.files.addFile({
        userId: input.userId, title: chatNameOf(title, format), versions: [{ bytes, format, meta: { by: 'blank' } }], origin: { kind: 'blank' },
        folderId: input.folderId || null, projectId: input.projectId || null, projectOrgChecked: !!input.projectId,
    });
    const chat = await deps.ask({ documentId: document.id, userId: input.userId });
    await deps.files.holdBlank(document.id, input.userId, chat.conversationId);
    return { document, conversationId: chat.conversationId, card: chat.card };
}

export async function abandonBlankFile(input: { userId: string; documentId: string }, deps: BlankFileDeps): Promise<boolean> {
    const blank = (await deps.files.untouchedBlanks(input.userId)).find((b) => b.documentId === input.documentId);
    if (!blank) return false;
    await removeUntouched(input.userId, blank, deps);
    return true;
}
