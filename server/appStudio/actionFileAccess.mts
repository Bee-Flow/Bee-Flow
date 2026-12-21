/** File descriptors are app inputs. Only the server-resolved actor can grant access. */
import { ANON_VIEWER_PREFIX } from './visitorIdentity.mts';
import { createRequire } from 'node:module';
import type { ExecCtx, DataModel } from './actionExecutor/shared.js';

const nodeRequire = createRequire(import.meta.url);
type App = { id: string; userId: string };

export function uploadAuthor(ctx?: ExecCtx) {
    const id = ctx?.viewerId ?? ctx?.viewer?.id;
    if (!id) return {};
    return id.startsWith(ANON_VIEWER_PREFIX) ? { uploadedByVisitor: id } : { uploadedByUser: id };
}

/** The ledger proves a pending upload belongs to this user. Once attached, the same
 * record and column policy applies as for an authenticated download. No fallback
 * to running as the app owner when a caller omitted the acting user. */
export async function actionFile(app: App, fileId: string, ctx: ExecCtx | undefined, model: unknown) {
    const { uploadedByVisitor, uploadedByUser } = uploadAuthor(ctx);
    const id = uploadedByVisitor ?? uploadedByUser;
    if (!id || !fileId || !ctx) return null;
    const store = nodeRequire('../stores/studioAppDataStore') as typeof import('../stores/studioAppDataStore.js');
    const file = await store.getAttachment(fileId, app.id, app.userId, uploadedByVisitor, uploadedByUser);
    if (!file || id === app.userId) return file;
    const { viewerMayReadAttachment } = nodeRequire('./attachmentAccess') as typeof import('./attachmentAccess.js');
    const role = ctx.role ?? ctx.viewer?.role ?? null;
    const allowed = await viewerMayReadAttachment(app, file, {
        ...ctx.viewer, id, role, model: model as DataModel | null,
    });
    return allowed ? file : null;
}
