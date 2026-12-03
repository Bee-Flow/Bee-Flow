/**
 * undo_file_change { file?: { name } }: take back the version of a file THIS turn made (office_edit), when the
 * result came out worse: the person sees the version before again, and nothing older is touched.
 *
 * The answer carries the card of the version before (its own bytes, the number it already had) with `drops`
 * set to the address of the card it takes back: core/agentRuntime/generatedFiles.mts puts it in that card's
 * place, so the stored answer keeps the version before and the next edit takes the dropped number again.
 * The model reads one sentence; a turn that made no version of the file is refused.
 */
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { lineOf, newestOfLine, officeFilesOf, resolveOfficeFile } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import { showCard, type ShowFileStorage } from './showFileTool.mts';
import { dropTurnVersion, type TurnVersion } from './officeTurnVersion.mts';
import { dropLibraryVersion } from '../core/documents/fileVersionWriter.mts';

export const UNDO_FILE_CHANGE_TOOL_NAME = 'undo_file_change';

export function undoFileChangeTool() {
    return {
        type: 'function',
        function: {
            name: UNDO_FILE_CHANGE_TOOL_NAME,
            description: 'Take back the version of a file this turn made, when it came out worse than before: the person sees the version before again.',
            parameters: { type: 'object', properties: { file: { type: 'object', properties: { name: { type: 'string' } } } } },
        },
    };
}

export interface UndoContext { userId?: string | null; chatFiles?: ChatFile[] | null; officeFiles?: OfficeTurnFiles | null; conversationId?: string | null }

type Result = Record<string, unknown>;

/** The undo in this turn's memory, and the record it dropped (a library version still has to go in Documents). */
function undoTurn(raw: unknown, ctx: UndoContext, storage: ShowFileStorage): { result: Result; dropped?: TurnVersion } {
    const userId = ctx.userId;
    if (!userId) return { result: { error: 'Sign in to change a file.' } };
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as { file?: unknown } : {};
    const files = () => officeFilesOf(filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId), userId).filter((f) => f.kind === 'office');
    const found = resolveOfficeFile(args.file, files());
    if ('error' in found) return { result: found };
    const line = lineOf(found.file);
    const dropped = dropTurnVersion(ctx.officeFiles, line);
    if (!dropped) return { result: { error: `This turn made no new version of "${found.file.name}", so there is nothing to take back. An older version is brought back by the person in the panel (Restore).` } };
    const before = newestOfLine(files(), line);
    if (!before) return { result: { error: `The version before of "${found.file.name}" could not be found.` }, dropped };
    const base = showCard(before, storage);
    const card = { ...base, source: 'office_edit', drops: dropped.url };
    return {
        result: {
            undone: `Version ${dropped.version} of "${dropped.name}" is taken back; the person sees version ${before.version} of "${before.name}" again. Say so in one line.`,
            version: before.version,
            file: card,
        },
        dropped,
    };
}

/** undo_file_change. Never throws. */
export function executeUndoFileChange(raw: unknown, ctx: UndoContext, storage: ShowFileStorage): Result {
    return undoTurn(raw, ctx, storage).result;
}

/**
 * undo_file_change as the dispatcher runs it: a version this turn wrote to a library file is taken out of Documents too
 * (core/documents/fileVersionWriter.mts), so the file there is as it was before the turn. Never throws.
 */
export async function executeUndoFileChangeAsync(raw: unknown, ctx: UndoContext, storage: ShowFileStorage): Promise<Result> {
    const { result, dropped } = undoTurn(raw, ctx, storage);
    if (!dropped?.library || !ctx.userId) return result;
    try {
        const back = await dropLibraryVersion(dropped.library.documentId, dropped.library.version, ctx.userId, ctx.conversationId ?? null);
        if (back !== null) return result;
    } catch {
        // Reported below: the version stays in Documents.
    }
    return { ...result, note: `Version ${dropped.library.version} stays in Documents: somebody changed the file there since, or it could not be taken out. Say so in one line.` };
}
