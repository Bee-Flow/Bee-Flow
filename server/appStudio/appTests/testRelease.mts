/** A test and its status describe one saved definition, model, policy and set of test inputs. */
import { comparable } from '../goLive/gateInputs.mts';
import { readRelease, releaseOf, scopeOf } from '../goLive/release.mts';
import { isObject } from '../mcpRunActionPolicy.mts';
import type { App, RunTarget } from '../mcpRunAction.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';
import type { Obj, TestDeps } from './testTypes.mts';
import { testSummary } from './testSummary.mts';

type Refusal = { error: string; status?: number; key?: string };
export type TestTarget = RunTarget & { releaseId: string; release?: import('../goLive/release.mts').Release };

export const defOf = (app: App): Obj => (isObject(app.definition) ? app.definition : {});

/** A test may only read a draft the caller can edit. */
export async function editableApp(deps: TestDeps, appId: string, userId: string): Promise<App | Refusal> {
    let app: App | null = null;
    try { app = await deps.run.getApp(appId); } catch { app = null; }
    if (!app || !deps.run.canWrite(app, userId)) {
        return { error: `App "${appId}" not found, or this user cannot edit it.`, status: 404 };
    }
    return app;
}

export async function testTarget(deps: TestDeps, app: App): Promise<TestTarget | Refusal> {
    // The publication worker validates the canonical candidate. A regular test targets the
    // saved draft, including older action ids that canonicalization could otherwise replace.
    const def = deps.checkScope ? comparable(defOf(app)) as Obj : defOf(app);
    try {
        const [meta, inputs] = await Promise.all([
            deps.run.getDataModel(app.id, app.userId),
            deps.release && readRelease(app, def, scopeOf(app, deps.checkScope), deps.release),
        ]);
        const model = (meta as { model?: unknown } | null)?.model ?? null;
        const releaseId = releaseOf(def, model, inputs?.release).fingerprint;
        return { app, def, model, releaseId, release: inputs?.release };
    } catch {
        return { error: 'Could not verify the current app version and test inputs. Please try again.', status: 503, key: 'studio_release.unavailable' };
    }
}

export async function loadTestTarget(deps: TestDeps, appId: string, userId: string): Promise<TestTarget | Refusal> {
    const app = await editableApp(deps, appId, userId);
    return 'error' in app ? app : testTarget(deps, app);
}

/** Avoid replacing results for a newer draft when an old run ends late. */
export async function stillCurrent(target: TestTarget, deps: TestDeps, userId: string): Promise<boolean> {
    if (!deps.release) return true;
    const now = await loadTestTarget(deps, target.app.id, userId);
    return !('error' in now) && now.releaseId === target.releaseId;
}

export async function summaryNow(test: TestRow, app: App, deps: TestDeps): Promise<Obj> {
    if (!test.lastStatus) return testSummary(test, defOf(app));
    const target = await testTarget(deps, app);
    return testSummary(test, defOf(app), 'error' in target ? null : target.releaseId);
}
