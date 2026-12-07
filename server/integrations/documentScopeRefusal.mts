/**
 * What a document tool answers for a document outside the chat's scope (core/documents/aiDocumentScope.js): the
 * refusal names the files of the chat (the earlier ones, this turn's uploads and the copies it made), which the model
 * may have taken for a document, and the tools that read them (`notSharedAnswer`), so it does not ask the person for a
 * file they already gave. Pictures are left out: no document tool is meant for them. It reads the chat's files only,
 * never the document asked for, so the answer still does not say whether that one exists.
 */
import { createRequire } from 'node:module';
import { latestFiles, type ChatFile } from '../core/documents/chatFiles.mts';
import { filesOfTurn, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';

const nodeRequire = createRequire(import.meta.url);
const { notSharedAnswer } = nodeRequire('../core/documents/aiDocumentScope') as { notSharedAnswer(fileNames: readonly unknown[]): string };

export interface RefusalContext {
    chatFiles?: ChatFile[] | null;
    officeFiles?: OfficeTurnFiles | null;
}

/** The refusal for a document this chat may not touch. */
export function notSharedFor(ctx: RefusalContext, userId: string): string {
    const files = latestFiles(filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId));
    return notSharedAnswer(files.filter((f) => f.kind !== 'image').map((f) => f.name));
}
