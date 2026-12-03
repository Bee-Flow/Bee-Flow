/**
 * show_file { file?: { name, version? } }: "show me / open / laat zien" for a file of this
 * conversation opens it in the panel beside the chat, instead of a summary.
 *
 * The file's card goes to the chat in `file` (left out of what the model reads,
 * usecases/ai/directChat/toolModelCopy.mts): a card that is the newest version card of the chat opens
 * the panel beside it, as a new version does (agent-hub AgentHub/sideFileTurn.ts), and keeps Open for
 * later. When this turn already stored a version of the file, its card is there and opens the panel,
 * so no second card is sent. The model reads one sentence to pass on.
 *
 * The card makes no new version: the files of a conversation skip it (core/documents/chatFiles.mts).
 * Only files of this conversation under the caller's own prefix (core/documents/officeFileRef.mts),
 * like office_inspect; a picture is not a file the panel shows.
 */
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { officeFilesOf, resolveOfficeFile, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { CONTENT_TYPES, filesOfTurn, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import { fileUrlOf, parseLibraryFileKey } from '../core/documents/libraryFileSource.mts';

export const SHOW_FILE_TOOL_NAME = 'show_file';

/** The card kind the chat draws an icon for. */
const CARD_KIND: Readonly<Record<string, string>> = Object.freeze({
    docx: 'word', docm: 'word', xlsx: 'spreadsheet', xlsm: 'spreadsheet', pptx: 'presentation', pptm: 'presentation', pdf: 'pdf',
});

export interface ShowFileContext {
    userId?: string | null;
    chatFiles?: ChatFile[] | null;
    officeFiles?: OfficeTurnFiles | null;
}

export interface ShowFileStorage { buildProxyUrl(key: string): string }

export function showFileTool() {
    return {
        type: 'function',
        function: {
            name: SHOW_FILE_TOOL_NAME,
            description: 'Open a file of this chat beside it when the person asks to see, open or show it; then say so in one line.',
            parameters: {
                type: 'object',
                properties: {
                    file: { type: 'object', properties: { name: { type: 'string' }, version: { type: 'integer', minimum: 1 } } },
                },
            },
        },
    };
}

function formatOf(file: ResolvedOfficeFile): string {
    if (file.format) return file.format;
    const dot = file.name.lastIndexOf('.');
    return dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
}

/** The card that opens this version beside the chat. */
export function showCard(file: ResolvedOfficeFile, storage: ShowFileStorage): Record<string, unknown> {
    const format = formatOf(file);
    // A Documents file's version: the card names its document, whose version list the chat shows.
    const documentId = parseLibraryFileKey(file.storageKey)?.documentId;
    return {
        kind: CARD_KIND[format] || 'file', name: file.name, url: fileUrlOf(file.storageKey, storage),
        mimeType: CONTENT_TYPES[format] || 'application/octet-stream', source: SHOW_FILE_TOOL_NAME,
        officeOf: {
            name: file.name, version: file.version, storageKey: file.storageKey, ...(format ? { format } : {}),
            ...(file.packageHash ? { packageHash: file.packageHash } : {}), ...(file.derivedFrom ? { derivedFrom: file.derivedFrom } : {}),
            ...(file.line ? { line: file.line } : {}), ...(documentId ? { library: { documentId } } : {}),
        },
        ...(documentId ? { documentId } : {}),
    };
}

/** show_file. Never throws. */
export function executeShowFile(raw: unknown, ctx: ShowFileContext, storage: ShowFileStorage): Record<string, unknown> {
    const userId = ctx.userId;
    if (!userId) return { error: 'Sign in to open a file.' };
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as { file?: unknown } : {};
    const files = officeFilesOf(filesOfTurn(ctx.chatFiles, ctx.officeFiles, userId), userId).filter((f) => f.kind !== 'image');
    const found = resolveOfficeFile(args.file, files);
    if ('error' in found) return found;
    const { file } = found;
    const madeNow = (ctx.officeFiles?.versions ?? []).some((v) => v.name.toLowerCase() === file.name.toLowerCase() && (v.version ?? 1) === file.version);
    const shown = `${file.name} (version ${file.version}) is shown beside the chat. Say so in one line; give no summary unless asked.`;
    return madeNow ? { shown } : { file: showCard(file, storage), shown };
}
