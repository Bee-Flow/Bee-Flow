/**
 * App Studio builder tool app_list_assets: the files saved to this app (logo, pictures,
 * fonts), so the builder can name one as `asset:<id>`.
 *
 * Read-only and owner-scoped: the app the turn edits, when the turn's user owns it.
 * Each entry says where the draft and the published app already use it.
 */

import { createRequire } from 'node:module';
import { listAssets } from '../appAssetStore.mts';
import type { AssetApp } from '../appAssetStore.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log.js') as { warn: (msg: string, meta?: unknown) => void };

const MAX_LISTED = 50;

export const ASSET_TOOL_SCHEMAS = Object.freeze([
    Object.freeze({
        type: 'function',
        function: Object.freeze({
            name: 'app_list_assets',
            description: 'List uploaded files and generated images saved to THIS app (PNG, JPEG, WebP, GIF images and WOFF2 fonts, at most 50, newest first). Read-only, NO arguments. Returns [{ ref, kind, mime, size, usedBy:{draft,published} }]. Use `ref` (asset:<id>) as image.src, image.srcFrom (static), supported style.backgroundImage fields, or design.logoUrl / publicAccess.design.logoUrl. If the person wants to use a file that has not been saved to the app, ask them to upload it in the editor. Never invent an asset id.',
            parameters: Object.freeze({ type: 'object', properties: Object.freeze({}) }),
        }),
    }),
]);

type Draft = { appId?: string | null; userId?: string | null };
type ToolResult = Record<string, unknown>;

const studioApps = (): { getStudioApp: (id: string) => Promise<AssetApp | null> } => nodeRequire('../../stores/studioAppStore.js');

export async function applyListAssets(draftWrap: Draft): Promise<ToolResult> {
    if (!draftWrap?.appId) return { assets: [], _hints: ['Save the app before adding files.'] };
    try {
        const app = await studioApps().getStudioApp(draftWrap.appId);
        if (!app || app.userId !== draftWrap.userId) return { error: 'Only the owner of this app can list its uploaded files.' };
        const assets = (await listAssets(app)).slice(0, MAX_LISTED).map((a) => ({
            ref: a.ref,
            kind: a.mime.startsWith('font/') ? 'font' : 'image',
            mime: a.mime,
            size: a.size,
            usedBy: { draft: a.usedBy.draft.slice(0, 5), published: a.usedBy.published.slice(0, 5) },
        }));
        return assets.length
            ? { assets }
            : { assets, _hints: ['No files are saved to this app yet.'] };
    } catch (e) {
        log.warn('app_list_assets failed', { error: (e as Error).message });
        return { error: 'The uploaded files could not be read just now.' };
    }
}
