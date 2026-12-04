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
import { lineOf, newestOfLine, officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import { showCard, type ShowFileStorage } from './showFileTool.mts';
import { dropTurnVersion, turnVersionOf, type TurnVersion } from './officeTurnVersion.mts';
import { dropLibraryVersion, stayedVersionNote } from '../core/documents/fileVersionWriter.mts';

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

/** The file the call names among this turn's office files, with its line; or the answer that refuses the call. */
type Target = { error: Result } | { name: string; line: string; files: () => ResolvedOfficeFile[] };

function targetOf(raw: unknown, ctx: UndoContext): Target {
    const userId = ctx.userId;
    if (!userId) return { error: { error: 'Sign in to change a file.' } };
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as { file?: unknown } : {};
    const files = () => officeFilesOf(filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId), userId).filter((f) => f.kind === 'office');
    const found = resolveOfficeFile(args.file, files());
    if ('error' in found) return { error: found };
    return { name: found.file.name, line: lineOf(found.file), files };
}

/** The undo in this turn's memory: the turn's version of the file is forgotten and the version before is shown. */
function undoTurn(raw: unknown, ctx: UndoContext, storage: ShowFileStorage): Result {
    const target = targetOf(raw, ctx);
    if ('error' in target) return target.error;
    const dropped = dropTurnVersion(ctx.officeFiles, target.line);
    if (!dropped) return { error: `This turn made no new version of "${target.name}", so there is nothing to take back. An older version is brought back by the person in the panel (Restore).` };
    const before = newestOfLine(target.files(), target.line);
    if (!before) return { error: `The version before of "${target.name}" could not be found.` };
    const base = showCard(before, storage);
    const card = { ...base, source: 'office_edit', drops: dropped.url };
    return {
        undone: `Version ${dropped.version} of "${dropped.name}" is taken back; the person sees version ${before.version} of "${before.name}" again. Say so in one line.`,
        version: before.version,
        file: card,
    };
}

/** undo_file_change. Never throws. */
export function executeUndoFileChange(raw: unknown, ctx: UndoContext, storage: ShowFileStorage): Result {
    return undoTurn(raw, ctx, storage);
}

/** Whether the library took this turn's version of a file out (false when it refused or failed). */
async function tookOutOfLibrary(library: NonNullable<TurnVersion['library']>, ctx: UndoContext): Promise<boolean> {
    if (!ctx.userId) return false;
    try {
        return await dropLibraryVersion(library.documentId, library.version, ctx.userId, ctx.conversationId ?? null) !== null;
    } catch {
        return false;
    }
}

/**
 * undo_file_change as the dispatcher runs it: a version this turn wrote to a library file is taken out of Documents
 * first (core/documents/fileVersionWriter.mts). Only when that worked is it taken back in the chat; otherwise the turn
 * keeps its version, the chat keeps showing it, and the model reads that it stays. Never throws.
 */
export async function executeUndoFileChangeAsync(raw: unknown, ctx: UndoContext, storage: ShowFileStorage): Promise<Result> {
    const target = targetOf(raw, ctx);
    const library = 'error' in target ? null : turnVersionOf(ctx.officeFiles, target.line)?.library;
    if (library && !(await tookOutOfLibrary(library, ctx))) return { note: stayedVersionNote(library.version) };
    return undoTurn(raw, ctx, storage);
}
