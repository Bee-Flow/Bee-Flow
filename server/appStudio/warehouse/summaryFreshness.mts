/**
 * Whether a summary table (core/dataEngine/measures/summaryTables.mts) is as fresh as the model table it
 * summarises. Its refresh reads the data version of that table before it fills (`sourceVersionOf`) and,
 * once its rows are in, records it (`recordBuiltFrom`) beside the versions of the app's tables
 * (stores/studioAppData/rowCounts.js), under a key no table can have (`_bf_from:<summary key>`, a
 * table key starts with a letter). The measure read (measureRead.mts) gets that version with the others
 * in the same read, and uses the summary only while it equals the table's own version now: a refresh of
 * the table bumps its version, so the summary is behind until its own refresh, queued right after,
 * records the new one. The refresh job (refreshRun.mts runRefreshJob) records it after a refresh that is
 * done; rows its owner lets through after a hold record nothing, so the summary waits for its next refresh.
 *
 *   isSummaryFresh(versions, spec)            pure
 *   sourceVersionOf(app, model, table, deps)  null for a table that is no summary, without deps or on a failure
 *   recordBuiltFrom(app, table, version, deps) a failure leaves the summary behind, never wrongly fresh
 *   withBuiltFrom(app, model, table, deps, run) both around a refresh: recorded when it is done
 */

import { createRequire } from 'node:module';

import { summarySpecOf, type SummarySpec } from '../../core/dataEngine/measures/summaryTables.mts';

const nodeRequire = createRequire(import.meta.url);

type App = { id: string; userId: string };
type Obj = Record<string, unknown>;

/** The key a summary's "built from" version is kept under. */
export const builtFromKey = (summaryKey: string): string => `_bf_from:${summaryKey}`;

const whole = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);

/** Whether the summary was built from the version its table has now (both known). */
export function isSummaryFresh(versions: Record<string, unknown>, spec: Pick<SummarySpec, 'table' | 'base'>): boolean {
    const from = whole(versions[builtFromKey(String(spec.table.key))]);
    return from > 0 && from === whole(versions[String(spec.base.key)]);
}

export interface FreshnessDeps {
    versions(app: App): Promise<Record<string, unknown>>;
    setVersion(app: App, key: string, version: number): Promise<unknown>;
}

export function realFreshnessDeps(): FreshnessDeps {
    const store = () => nodeRequire('../../stores/studioAppDataStore') as { getDataModel(a: string, o: string): Promise<{ dataVersions?: Record<string, unknown> } | null> };
    const counts = () => nodeRequire('../../stores/studioAppData/rowCounts') as { setDataVersion(a: string, k: string, v: number, o: string): Promise<unknown> };
    return {
        versions: async (app) => (await store().getDataModel(app.id, app.userId))?.dataVersions ?? {},
        setVersion: (app, key, version) => counts().setDataVersion(app.id, key, version, app.userId),
    };
}

/** The data version of the table a summary reads, read before its fill; null for any other model table (and without `deps`). */
export async function sourceVersionOf(app: App, model: unknown, table: Obj, deps: FreshnessDeps | undefined): Promise<number | null> {
    const spec = summarySpecOf(model, table);
    if (!spec || !deps) return null;
    return deps.versions(app).then((v) => whole(v[String(spec.base.key)]), () => null);
}

/** After a summary's rows are in: the version of its table they were built from (a failure records nothing). */
export async function recordBuiltFrom(app: App, table: Obj, version: number | null, deps: FreshnessDeps | undefined): Promise<void> {
    if (version === null || !deps) return;
    await deps.setVersion(app, builtFromKey(String(table.key)), version).catch(() => undefined);
}

/** Run a refresh of `table` between the two: the version read before it, recorded once it is done. */
export async function withBuiltFrom<T>(app: App, model: unknown, table: Obj, deps: FreshnessDeps | undefined, run: () => Promise<T>): Promise<T> {
    const version = await sourceVersionOf(app, model, table, deps);
    const answer = await run();
    if ((answer as { status?: unknown } | null)?.status === 'done') await recordBuiltFrom(app, table, version, deps);
    return answer;
}
