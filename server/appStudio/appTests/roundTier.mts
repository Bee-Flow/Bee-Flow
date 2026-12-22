/**
 * What a round of an app's tests runs, by its tier (runTests.mts):
 *   fast  the tests a change touches since the last publication (appStudio/goLive/impact.mts: the
 *         static closure plus the touch set; every test when the app was never published);
 *   full  every test of the app, also those of parts that did not change, with its own time
 *         budget STUDIO_APP_GOLIVE_BUDGET_MS and no per-call count (the check before publication).
 */

import { createRequire } from 'node:module';
import { releaseOf } from '../goLive/release.mts';
import type { TestTarget } from './testRelease.mts';
import type { App } from '../mcpRunAction.mts';
import type { RunLimits } from '../mcpRunActionPolicy.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

const nodeRequire = createRequire(import.meta.url);

export const FULL_BUDGET_ENV = 'STUDIO_APP_GOLIVE_BUDGET_MS';

async function publishedModel(appId: string): Promise<unknown> {
    const { goLiveReportStore } = nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts');
    return (await goLiveReportStore().lastPublication(appId))?.dataModel ?? null;
}

/** Keep a green revision only if it ran on this draft or on the published version with
 * today's inputs. A changed fixture, baseline or access policy invalidates that comparison. */
export async function touchedTests(target: TestTarget, all: TestRow[], readPublished = publishedModel): Promise<TestRow[]> {
    const { app, model, def, releaseId, release } = target;
    const { publishedDefinition: publishedDef } = app as App & { publishedDefinition?: unknown };
    if (!publishedDef || !all.length) return all;
    const { computeImpact } = nodeRequire('../goLive/impact.mts') as typeof import('../goLive/impact.mts');
    const published = await readPublished(app.id);
    const previous = releaseOf(publishedDef, published ?? model, release).fingerprint;
    const impact = computeImpact({ publishedDef, publishedModel: published ?? model, def, model, tests: all });
    const ids = new Set(impact.affected.tests.map((t) => t.id));
    // A component test runs when the import graph of the build says a change reaches its component.
    // So does one that last passed on another bundle (another compiler or library list, same tree).
    const components = all.some((t) => t.kind === 'component') ? await touchedComponentsOf(app) : new Set<string>();
    const { ranOnOtherBundle } = nodeRequire('../code/componentImpact.mts') as typeof import('../code/componentImpact.mts');
    const componentRuns = (t: TestRow): boolean => components.has(String(t.target.component)) || ranOnOtherBundle(t.touch, app.definition);
    return all.filter(t => {
        if (t.lastStatus !== 'passed' || t.lastRelease?.revision !== t.revision) return true;
        if (t.lastRelease.fingerprint !== releaseId && t.lastRelease.fingerprint !== previous) return true;
        return ids.has(t.id) || (t.kind === 'component' && componentRuns(t));
    });
}

async function touchedComponentsOf(app: App & { publishedDefinition?: unknown }): Promise<Set<string>> {
    const { touchedComponents } = nodeRequire('../code/componentImpact.mts') as typeof import('../code/componentImpact.mts');
    return touchedComponents(app.id, app.publishedDefinition, app.definition);
}

/** The limits of a round: the full round has its own budget and no per-call count. */
export function tierLimits(limits: RunLimits, tier: string): RunLimits {
    if (tier !== 'full') return limits;
    const { envInt } = nodeRequire('../../utils/envNumber.mts') as typeof import('../../utils/envNumber.mts');
    return { ...limits, testsPerCall: 0, testsBudgetMs: envInt(FULL_BUDGET_ENV, 900_000, { min: 0 }) };
}
