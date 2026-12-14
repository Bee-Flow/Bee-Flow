/**
 * What a round of an app's tests runs, by its tier (runTests.mts):
 *   fast  the tests a change touches since the last publication (appStudio/goLive/impact.mts: the
 *         static closure plus the touch set; every test when the app was never published);
 *   full  every test of the app, also those of parts that did not change, with its own time
 *         budget STUDIO_APP_GOLIVE_BUDGET_MS and no per-call count (the check before publication).
 */

import { createRequire } from 'node:module';
import type { App } from '../mcpRunAction.mts';
import type { RunLimits } from '../mcpRunActionPolicy.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

const nodeRequire = createRequire(import.meta.url);

export const FULL_BUDGET_ENV = 'STUDIO_APP_GOLIVE_BUDGET_MS';

async function currentModel(app: App): Promise<unknown> {
    const store = nodeRequire('../../stores/studioAppDataStore') as { getDataModel(appId: string, ownerId: string): Promise<{ model?: unknown } | null> };
    return (await store.getDataModel(app.id, String(app.userId)))?.model ?? {};
}

async function publishedModel(appId: string): Promise<unknown> {
    const { goLiveReportStore } = nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts');
    return (await goLiveReportStore().lastPublication(appId))?.dataModel ?? null;
}

/** The fast round's tests: those a change since the last publication touches (all of them before one). */
export async function touchedTests(app: App & { publishedDefinition?: unknown }, all: TestRow[]): Promise<TestRow[]> {
    if (!app.publishedDefinition || !all.length) return all;
    const { computeImpact } = nodeRequire('../goLive/impact.mts') as typeof import('../goLive/impact.mts');
    const model = await currentModel(app);
    const published = await publishedModel(app.id);
    const impact = computeImpact({ publishedDef: app.publishedDefinition, publishedModel: published ?? model, def: app.definition, model, tests: all });
    const ids = new Set(impact.affected.tests.map((t) => t.id));
    // A component test runs when the import graph of the build says a change reaches its component.
    // So does one that last passed on another bundle (another compiler or library list, same tree).
    const components = all.some((t) => t.kind === 'component') ? await touchedComponentsOf(app) : new Set<string>();
    const { ranOnOtherBundle } = nodeRequire('../code/componentImpact.mts') as typeof import('../code/componentImpact.mts');
    const componentRuns = (t: TestRow): boolean => components.has(String(t.target.component)) || ranOnOtherBundle(t.touch, app.definition);
    return all.filter((t) => ids.has(t.id) || (t.kind === 'component' && componentRuns(t)));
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
