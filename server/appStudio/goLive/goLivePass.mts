/**
 * The periodic pass of the go-live work (jobs/studioAppGoLiveWatch.mts runs it, started from
 * boot/startupJobs.js): the watch after a go-live (./watch.mts), then the restore points of the data
 * model that are past their time or restored leave the app's schema (./restorePoints.mts). A
 * failing purge does not stop the watch.
 */

import { createRequire } from 'node:module';
import { watchPass } from './watch.mts';
import { purgeRestorePoints } from './restorePoints.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { warn(...a: unknown[]): void };

export type PassParts = { watch: () => Promise<Record<string, number>>; purge: () => Promise<number> };

export async function goLivePass(parts: PassParts = { watch: () => watchPass(), purge: () => purgeRestorePoints() }): Promise<Record<string, number>> {
    const out = await parts.watch();
    try {
        const purged = await parts.purge();
        if (purged > 0) out.restore_points_purged = purged;
    } catch (e) {
        log.warn(`[golive] the purge of restore points failed: ${(e as Error)?.message}`);
    }
    return out;
}
