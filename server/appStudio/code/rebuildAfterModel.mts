/**
 * After a data model save: the code build the new model asks for, made by the product.
 *
 * A save that changes what a code component reads (the row types of a table its schema names)
 * makes the build the definition pins stale (buildWorker.mts expectedBuildId). Once the save is
 * committed, the tree the definition pins is built again against the new model: one build per app
 * at a time (a save that lands while one runs asks for one more), charged to the owner's build
 * budget (buildBudget.mts). The build is stored, not pinned, so no stored definition changes
 * under an open editor: whoever holds the draft pins it (the editor through the code overview's
 * `current`, routes/studioApps/code.mts; a definition save finds it in the store at once,
 * definitionBuild.mts). A build that cannot run (over the budget, code components off, a store
 * failure) leaves the build stale, and the code panel, the header and the publish gate say so.
 *
 *   withCodeRebuild(input, check)   the model save's check (stores/studioAppData/modelSaveGate.js)
 *                                   with the rebuild added to what runs after the commit; a
 *                                   refusal of the check stays a refusal. Installed from boot
 *                                   (boot/lateBoundPorts.js)
 *   queueCodeRebuild(appId)         start (or ask once more for) the rebuild of one app
 *   rebuildForModel(appId, deps)    one rebuild, and what it did
 */

import { createRequire } from 'node:module';
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { buildRefusal } from './buildBudget.mts';
import { buildAppCode, expectedBuildId, matchingPin } from './buildWorker.mts';
import { defaultCodeStore, pinnedTree } from './codeTree.mts';
import { usesCode } from './publishGate.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null; definition?: Obj };

export interface RebuildDeps {
    getApp: (appId: string) => Promise<App | null>;
    dataModel: (appId: string, ownerId: string) => Promise<unknown>;
    codeOff: (orgId: string | null) => Promise<string | null>;
    overBudget: (userId: string) => Promise<string | null>;
    store: () => CodeStore;
}

export type RebuildOutcome = 'gone' | 'no_code' | 'off' | 'current' | 'over_budget' | 'built';

function defaultDeps(): RebuildDeps {
    return {
        getApp: (appId) => (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<App | null> }).getStudioApp(appId),
        dataModel: async (appId, ownerId) => {
            const data = nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> };
            return (await data.getDataModel(appId, ownerId))?.model ?? null;
        },
        codeOff: async (orgId) => (nodeRequire('../codePolicy.mts') as typeof import('../codePolicy.mts')).codeComponentsRefusal(orgId),
        overBudget: buildRefusal,
        store: defaultCodeStore,
    };
}

/** Build the pinned tree against the app's data model, when its pinned build no longer matches it. */
export async function rebuildForModel(appId: string, deps: RebuildDeps = defaultDeps()): Promise<RebuildOutcome> {
    const app = await deps.getApp(appId);
    if (!app) return 'gone';
    const def = app.definition ?? {};
    const tree = pinnedTree(def);
    // Nothing built yet: there is no build to keep current (the first build is a person's or the builder's).
    if (!usesCode(def) || !tree) return 'no_code';
    if (await deps.codeOff(app.organizationId ?? null)) return 'off';
    const dataModel = await deps.dataModel(appId, app.userId);
    const expected = expectedBuildId(def, dataModel);
    const store = deps.store();
    if (!expected || (await store.getBuild(appId, expected))) return 'current';
    if (await matchingPin({ store, appId, def, dataModel })) return 'current';
    if (await deps.overBudget(app.userId)) return 'over_budget';
    await buildAppCode({ appId, orgId: app.organizationId ?? null, def, dataModel, userId: app.userId, store, tree });
    return 'built';
}

const running = new Map<string, { again: boolean; done: Promise<void> }>();

/**
 * Rebuild the app's code after a model save, in the background. One run per app: a call while
 * one runs makes it run once more when it ends (the model may have changed again), never twice
 * at the same time. Never throws: a failure is logged and the build stays stale.
 */
export function queueCodeRebuild(appId: string, deps?: RebuildDeps): Promise<void> {
    const now = running.get(appId);
    if (now) {
        now.again = true;
        return now.done;
    }
    const entry = { again: true, done: Promise.resolve() };
    running.set(appId, entry);
    entry.done = (async () => {
        try {
            while (entry.again) {
                entry.again = false;
                await rebuildForModel(appId, deps).catch((err: unknown) => {
                    (nodeRequire('../../telemetry/log') as { warn: (msg: string) => void }).warn(`[app-code] rebuild after a model save skipped for ${appId}: ${(err as Error)?.message ?? String(err)}`);
                });
            }
        } finally {
            running.delete(appId);
        }
    })();
    return entry.done;
}

/** What the model save's check answers: a refusal, a pass with what runs after the commit, or nothing. */
type Verdict = { ok: true; after: () => Promise<void> } | { status: number; code: string; message: string; details: Obj } | null;

/**
 * The check of a model save with the code rebuild after its commit: a refusal stays a refusal, a
 * pass keeps what it runs after the commit and then queues the rebuild (not awaited: the save's
 * answer does not wait for a compiler).
 */
export async function withCodeRebuild(input: Obj, check: (input: Obj) => Promise<Verdict>, queue: (appId: string) => Promise<void> = queueCodeRebuild): Promise<Verdict> {
    const verdict = await check(input);
    if (verdict && !('after' in verdict)) return verdict;
    const appId = typeof input.appId === 'string' ? input.appId : null;
    if (!appId) return verdict;
    const before = verdict ? verdict.after : null;
    return {
        ok: true,
        after: async () => {
            if (before) await before();
            void queue(appId);
        },
    };
}
