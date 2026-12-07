/**
 * Direct Chat: the analysis copy of a workbook the person uploaded (routes/ai/directChat/spreadsheetImportIntake.js
 * imports it, kept out of the Documents list) is out of sight until the AI builds in it. A document_write that adds a
 * tab or charts to it (a summary, a dashboard) opens it beside the chat, as the import of a file without a file panel
 * route does, so the person sees what was made; the model reads that it is open, and the copy's link to open it again
 * later (on a phone the panel does not open). Anything else is left as it was: the write result itself never says
 * where a sheet is shown, since only the chat knows what is open beside it.
 */
import { createRequire } from 'node:module';
import { documentUrl } from '../../../integrations/documentBuilderLive.mts';

const nodeRequire = createRequire(import.meta.url);

export interface BesideDeps {
    /** Whether the owner's document is a chat's own working copy kept out of the list (stores/document/libraryFileList.mts). */
    isHiddenChatCopy(documentId: string, ownerId: string): Promise<boolean>;
}

export interface BesideCtx { userId?: string | null; send(event: string, data: unknown): void }

const defaultDeps = (): BesideDeps => ({
    isHiddenChatCopy: (id, owner) => (nodeRequire('../../../stores/documentStore') as { libraryFiles: BesideDeps }).libraryFiles.isHiddenChatCopy(id, owner),
});

/** A write that built in the sheet: a new tab, or charts added or changed. */
function builtInSheet(result: Record<string, unknown>): boolean {
    return result.createdTab === true || (typeof result.charts === 'number' && result.charts > 0);
}

const quoted = (name: string): string => name.split(']').join(')').split('[').join('(');

/** What the model reads once the copy is open beside the chat. */
export function openedNote(documentId: string, name: string): string {
    return 'This is the analysis copy of the person\'s uploaded workbook, not their own file (which stays as it was): '
        + 'it now opens beside the chat, so they see the result there. Say so, and give its link '
        + `[${quoted(name)}](${documentUrl(documentId)}) so they can open it again later.`;
}

/**
 * After a document tool ran: when document_write added a tab or charts to a chat's hidden analysis copy, open that copy
 * beside the chat and say so in the result the model reads. True when it opened.
 */
export async function openWrittenAnalysisCopy(toolName: string, result: Record<string, unknown>, ctx: BesideCtx, deps: BesideDeps = defaultDeps()): Promise<boolean> {
    const documentId = result.documentId;
    if (toolName !== 'document_write' || result.error || typeof documentId !== 'string' || !ctx.userId || !builtInSheet(result)) return false;
    const hidden = await deps.isHiddenChatCopy(documentId, ctx.userId).catch((e: unknown) => {
        (nodeRequire('../../../telemetry/log.js') as { warn: (m: string) => void }).warn(`[DirectChat] Could not tell whether document ${documentId} is an analysis copy: ${(e as Error).message}`);
        return false;
    });
    if (!hidden) return false;
    const name = typeof result.name === 'string' && result.name ? result.name : 'Analysis';
    ctx.send('document_open', { documentId, name, docType: 'spreadsheet' });
    result.message = `${typeof result.message === 'string' ? `${result.message} ` : ''}${openedNote(documentId, name)}`;
    return true;
}
