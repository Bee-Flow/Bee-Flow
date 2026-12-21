/**
 * The server's own builds for a definition a person saves (PUT /api/studio-apps/:id/definition):
 * its react_blocks (reactBlockBuild.mts) and, when the pin on its code components is stale (the
 * schema or the data model changed since the build), a build of the code tree that is pinned in
 * the definition before it is stored. Whatever the client sent as `code` is checked, not trusted:
 * the pin is replaced when it does not name the build the server would make now.
 *
 * Best-effort for the code: a store or build failure, or a person over the build budget
 * (buildBudget.mts), leaves the pin as it was and the validator warns (code.build_stale); the
 * publish gate refuses until a build is green.
 */

import { createRequire } from 'node:module';
import { codeComponentsRefusal, draftOrgId } from '../codePolicy.mts';
import { buildReactBlocks } from './reactBlockBuild.mts';
import { buildMatches } from './buildWorker.mts';
import { isObject } from './codeComponents.mts';
import { buildAndPin, defaultCodeStore, hasEditableProject, pinnedTree } from './codeTree.mts';
import { refreshVendorSettings } from './vendorPackage.mts';
import { usesCode } from './publishGate.mts';
import { buildRefusal } from './buildBudget.mts';

const nodeRequire = createRequire(import.meta.url);
const log = (): { warn: (msg: string) => void } => nodeRequire('../../telemetry/log') as { warn: (msg: string) => void };

export { buildReactBlocks };

export interface DefinitionBuildCtx { appId: string; userId: string; dataModel?: unknown }

/**
 * Whether the pin names the build the server would make now, and that build is stored. A current
 * pin gets the bundle of its build: a green build's own, none for a red one. A pin that names a
 * red build but still carries the bundle of an earlier green one would make the frame ask for an
 * artifact the app's build does not have.
 */
async function pinIsCurrent(def: Record<string, unknown>, ctx: DefinitionBuildCtx): Promise<boolean> {
    const pin = isObject(def.code) ? def.code : {};
    if (typeof pin.build !== 'string') return false;
    const store = defaultCodeStore();
    const build = await store.getBuild(ctx.appId, pin.build);
    if (!build || build.treeHash !== pin.tree) return false;
    if (!await buildMatches({ store, appId: ctx.appId, def, dataModel: ctx.dataModel ?? null }, build)) return false;
    const bundle = build.status === 'ok' ? build.artifacts.bundle : undefined;
    const next: Record<string, unknown> = { ...pin };
    delete next.bundle;
    def.code = bundle ? { ...next, bundle } : next;
    return true;
}

export async function buildDefinitionCode(def: Record<string, unknown>, ctx: DefinitionBuildCtx): Promise<void> {
    await buildReactBlocks(def);
    if (!usesCode(def)) return;
    await refreshVendorSettings();
    try {
        const orgId = await draftOrgId({ userId: ctx.userId });
        if (await codeComponentsRefusal(orgId)) return;
        if (await pinIsCurrent(def, ctx)) return;
        const over = await buildRefusal(ctx.userId);
        if (over) {
            log().warn(`[app-code] build on save skipped for ${ctx.appId}: over the build budget`);
            return;
        }
        const tree = hasEditableProject(def) ? pinnedTree(def) ?? undefined : undefined;
        await buildAndPin({ appId: ctx.appId, orgId, userId: ctx.userId, def, dataModel: ctx.dataModel ?? null }, tree);
    } catch (e) {
        log().warn(`[app-code] build on save skipped for ${ctx.appId}: ${(e as Error)?.message ?? String(e)}`);
    }
}
