/**
 * What the check before publication (./gate.mts defaultGateDeps) reads from the stores by default:
 * the app's saved tests, its data model and row counts, the files of its pinned code trees, the
 * state of its code build, and the report the last publication named.
 */

import { createRequire } from 'node:module';
import type { GateApp, GateDeps, GateTest } from './gate.mts';
import type { BuildState } from './judge.mts';
import type { CodeTrees } from '../code/goLiveInputs.mts';

const nodeRequire = createRequire(import.meta.url);

type DataModelMeta = { model?: unknown; rowCounts?: Record<string, number> } | null;
const dataModelOf = (appId: string, ownerId: string): Promise<DataModelMeta> =>
    (nodeRequire('../../stores/studioAppDataStore') as { getDataModel(a: string, o: string): Promise<DataModelMeta> }).getDataModel(appId, ownerId);

export async function listTestsDefault(appId: string): Promise<GateTest[]> {
    const { defaultStore } = nodeRequire('../appTests/runTests.mts') as typeof import('../appTests/runTests.mts');
    const rows = await defaultStore().listTests(appId);
    return rows.map((t) => ({ id: t.id, name: t.name, kind: t.kind, target: t.target, revision: t.revision, touch: t.touch }));
}

export async function loadModelDefault(appId: string, ownerId: string): Promise<unknown> {
    return (await dataModelOf(appId, ownerId))?.model ?? {};
}

/** The row count per table key (studio_app_table_stats), for the scan advice (./scanWarning.mts). */
export async function rowCountsDefault(appId: string, ownerId: string): Promise<Record<string, number>> {
    return (await dataModelOf(appId, ownerId))?.rowCounts ?? {};
}

/** The files of the pinned code trees (paths and hashes) for "What changes". */
export async function codeTreesDefault(appId: string, refs: { before: string | null; after: string | null }): Promise<CodeTrees> {
    const { codeStore } = nodeRequire('../../stores/studioAppCode/index.mts') as typeof import('../../stores/studioAppCode/index.mts');
    const read = (ref: string | null) => (ref ? codeStore().getTree(appId, ref) : Promise.resolve(null));
    const [before, after] = await Promise.all([read(refs.before), read(refs.after)]);
    return { before, after };
}

/**
 * What the publish gate of the code says of the draft's build, as the check's line: the same test
 * publishing makes (it reads the data model itself, as publishing does), so the check shows a
 * build that publishing would refuse, and Publish waits for it.
 */
const BUILD_OF_REFUSAL: Readonly<Record<string, BuildState>> = Object.freeze({ 'code.build_failed': 'red', 'code.build_stale': 'stale', 'code.not_built': 'missing' });

export async function buildStateOf(app: GateApp, def: unknown, gate?: (input: { appId: string; ownerId: string; def: unknown }) => Promise<{ body: { code: string } } | null>): Promise<BuildState> {
    const refusalOf = gate ?? (nodeRequire('../code/publishGate.mts') as typeof import('../code/publishGate.mts')).codeBuildRefusal;
    const out = await refusalOf({ appId: app.id, ownerId: app.userId, def });
    if (!out) return null;
    return BUILD_OF_REFUSAL[out.body.code] ?? 'red';
}

/** The report the last publication named, or null. */
export async function previousReportOf(reportId: string | null | undefined, appId: string, deps: Pick<GateDeps, 'reports'>): Promise<Record<string, unknown> | null> {
    if (!reportId) return null;
    const row = await deps.reports().getReport(appId, reportId);
    return row ? row.report : null;
}

/** An optional hash reader of the deps (test data, baselines), or null without one. */
export const hashOf = (read: ((appId: string) => Promise<string | null>) | undefined, appId: string): Promise<string | null> | null => (read ? read(appId) : null);
