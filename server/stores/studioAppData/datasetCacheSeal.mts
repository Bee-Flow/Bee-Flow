/**
 * The memoised result of a saved dataset (studio_app_dataset_cache.result) is the app's data: it is stored sealed under
 * the app's scope `a`, bound to the dataset. A cache row that does not open (written in clear before, a key the
 * asker does not hold, a key gone) is a miss: the dataset runs again and writes a sealed row.
 *
 *   column value  a JSON string holding the envelope: "e2.<kid>.<iv>.<ct>"
 */

import { createRequire } from 'node:module';
import { isSealed, openForScope, sealForScope } from '../../security/scopeSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type GetOne = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>;

export const PURPOSE = 'studio.dataset_cache';
const appOfDataset = new Map<string, string>();
const defaultGetOne = (): GetOne => (nodeRequire('../../db.js') as { getOne: GetOne }).getOne;

/** The app a dataset belongs to (a dataset never moves to another app, so it is remembered). */
async function appOf(datasetId: string, getOne: GetOne): Promise<string> {
    const hit = appOfDataset.get(datasetId);
    if (hit) return hit;
    const row = await getOne('SELECT app_id FROM studio_app_datasets WHERE id = $1', [datasetId]);
    if (!row?.app_id) throw new Error(`dataset ${datasetId} not found`);
    if (appOfDataset.size >= 1000) appOfDataset.delete(appOfDataset.keys().next().value as string);
    appOfDataset.set(datasetId, String(row.app_id));
    return String(row.app_id);
}

type Codec = { seal: (datasetId: string, result: unknown) => Promise<string>; open: (datasetId: string, stored: unknown) => Promise<unknown> };
let codecOverride: Codec | null = null;

/** Tests whose database is a stub (no scope keys): store results as they are. */
export function __setCacheCodecForTests(next: 'clear' | null): void {
    codecOverride = next === 'clear'
        ? { seal: async (_id, result) => JSON.stringify(result ?? {}), open: async (_id, stored) => (typeof stored === 'string' ? JSON.parse(stored) : stored) }
        : null;
}

/** The text to store for a result. */
export async function sealCacheResult(datasetId: string, result: unknown, getOne: GetOne = defaultGetOne()): Promise<string> {
    if (codecOverride) return codecOverride.seal(datasetId, result);
    const appId = await appOf(datasetId, getOne);
    const sealed = await sealForScope({ type: 'a', id: appId }, { purpose: PURPOSE, bindings: [datasetId], plaintext: JSON.stringify(result ?? {}) });
    return JSON.stringify(sealed);
}

/** The result of a stored row, or undefined when the row is a miss (in clear, or not openable now). */
export async function openCacheResult(datasetId: string, stored: unknown): Promise<unknown> {
    if (codecOverride) return codecOverride.open(datasetId, stored);
    let v = stored;
    if (typeof v === 'string' && v.startsWith('"e2.')) v = JSON.parse(v);
    if (!isSealed(v)) return undefined;
    try {
        return JSON.parse(String(await openForScope(v as string, { purpose: PURPOSE, bindings: [datasetId] })));
    } catch {
        return undefined;
    }
}
