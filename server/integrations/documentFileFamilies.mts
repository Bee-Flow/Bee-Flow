/**
 * The tool families that build a document file in a chat: a deck (.pptx), a Word document (.docx) and an Excel
 * workbook (.xlsx). Registered by integrations/toolFamilies.js.
 *
 * A build whose content is the person's own uploaded file of that kind is refused (they get their file changed with
 * office_edit), and a built file becomes a file of the conversation like an upload (./builtFileGuard.mts).
 *
 * Each file also has a copy in the person's Documents, except in an incognito chat, which stores nothing of itself.
 * The card the chat shows carries `builtVersion`, a fingerprint of that copy when the file was built, so its Download
 * knows whether the file is still what the document says (routes/studioDocuments/chatFile.mts).
 */
import { createRequire } from 'node:module';
import type { BuilderCtx } from './builtFileGuard.mts';
import { steered } from '../core/tools/toolOutcome.mts';
import { blankDelivery } from './blankOfficeDelivery.mts';

const nodeRequire = createRequire(import.meta.url);

interface Session { connectorOrgId?: string | null; user?: { organizationId?: string | null } }
export interface FileToolContext { userId?: string; session?: Session; orgId?: string | null; incognito?: boolean; [key: string]: unknown }
type ToolArgs = Record<string, unknown>;
interface Result { error?: string; message?: string; [key: string]: unknown }

/** The org a document tool files its output under. */
function documentOrgId({ orgId, session }: FileToolContext): string | null {
    return orgId || session?.connectorOrgId || session?.user?.organizationId || null;
}

/**
 * The arguments of a chat tool that would keep a copy in Documents, for this turn. An incognito chat stores
 * nothing, so the copy is switched off whatever the model asked. Any other chat always keeps it: the card's Open,
 * its slides and a later change in the chat all work on that copy.
 */
export function withoutLibraryCopy(toolArgs: ToolArgs, context: { incognito?: boolean }): ToolArgs {
    if (context.incognito === true) return { ...toolArgs, saveToLibrary: false };
    return toolArgs.saveToLibrary === false ? { ...toolArgs, saveToLibrary: true } : toolArgs;
}

/** An incognito chat's flag and stream: its file goes to the browser on its card and nowhere else (core/conversation/incognitoFile.mts). */
function incognitoOf(context: FileToolContext): { incognito: boolean; send?: unknown } {
    return context.incognito === true ? { incognito: true, send: context.send } : { incognito: false };
}

/** The card of a built file with the fingerprint of its copy in Documents. */
function withVersion<T>(result: T, context: FileToolContext): Promise<T> {
    return (nodeRequire('../core/documents/chatFileVersion.mts') as typeof import('../core/documents/chatFileVersion.mts')).withBuiltVersion(result, context.userId || '');
}

// ─── Presentations (.pptx) ─────────────────────────────────────
// "Save it in Nextcloud": the same deck through the Nextcloud tool, so
// the file lands where the user asked and the reply gets a webUrl. A
// Nextcloud that is not connected answers with its own error, and the
// deck is then built locally with that error alongside — never lost.
export async function executeCreatePresentation(toolName: string, toolArgs: ToolArgs, context: FileToolContext): Promise<unknown> {
    const refused = await builtFiles().builderGuard(toolName, toolArgs, context as BuilderCtx);
    if (refused) return steered(refused, 'own_file');
    return builtFiles().registerBuiltFile(await createPresentation(toolArgs, context), toolName, context as BuilderCtx);
}

async function createPresentation(toolArgs: ToolArgs, context: FileToolContext): Promise<unknown> {
    const { userId, session } = context;
    const { executePresentationTool } = nodeRequire('./presentationTools') as { executePresentationTool: (args: ToolArgs, ctx: object) => Promise<Result> };
    const args = withoutLibraryCopy(toolArgs, context);
    const ncPath = typeof args?.nextcloudPath === 'string' ? args.nextcloudPath.trim() : '';
    if (!ncPath) {
        const storeBlank = blankDelivery('pptx', args, context as BuilderCtx);
        return await withVersion(await executePresentationTool(args, { userId, session, orgId: documentOrgId(context), storeBlank, ...incognitoOf(context) }), context);
    }
    const { nextcloudPath: _nextcloudPath, fileName, ...rest } = args;
    const path = /\.(pptx|odp)$/i.test(ncPath) ? ncPath : `${ncPath.replace(/\/+$/, '')}/${String(fileName || rest.title || 'presentation').replace(/\.pptx$/i, '')}.pptx`;
    // Through the scope guard, exactly like a direct nextcloud_* call.
    const { executeCheckedNextcloudTool } = nodeRequire('./nextcloudToolFamily') as { executeCheckedNextcloudTool: (name: string, args: ToolArgs, ctx: object) => Promise<Result | null> };
    const nc = await executeCheckedNextcloudTool('nextcloud_create_presentation', { ...rest, path }, context);
    if (nc && !nc.error) return nc;
    const local = await executePresentationTool(args, { userId, session, orgId: documentOrgId(context), ...incognitoOf(context) });
    const reason = (nc && nc.error) || 'Nextcloud is not available';
    return await withVersion({ ...local, nextcloud: { error: reason }, message: `${local.message || ''} It could NOT be saved to Nextcloud (${(nc && nc.error) || 'not connected'}) — tell the user and give the download link.` }, context);
}

// ─── Word (.docx) and Excel (.xlsx) files ─────────────────────
// Built in-process, then a download link, OneDrive or Nextcloud (after its
// scope guard): integrations/officeFileDelivery.js.
export async function executeOfficeFile(toolName: string, toolArgs: ToolArgs, context: FileToolContext): Promise<unknown> {
    const { userId, session } = context;
    const refused = await builtFiles().builderGuard(toolName, toolArgs, context as BuilderCtx);
    if (refused) return steered(refused, 'own_file');
    const { executeOfficeFileTool } = nodeRequire('./officeFileDelivery') as { executeOfficeFileTool: (name: string, args: ToolArgs, ctx: object) => Promise<unknown> };
    const storeBlank = blankDelivery(toolName === 'create_word_document' ? 'docx' : 'xlsx', toolArgs, context as BuilderCtx);
    const made = await withVersion(await executeOfficeFileTool(toolName, toolArgs, { userId, session, orgId: documentOrgId(context), storeBlank, ...incognitoOf(context) }), context);
    return builtFiles().registerBuiltFile(made, toolName, context as BuilderCtx);
}

/** The guard and the registration of built files (./builtFileGuard.mts): the person's own file is changed, a built one is a file of the chat. */
const builtFiles = () => nodeRequire('./builtFileGuard.mts') as typeof import('./builtFileGuard.mts');
