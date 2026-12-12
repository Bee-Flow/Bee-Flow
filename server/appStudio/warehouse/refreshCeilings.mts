/**
 * The ceilings of one app's refresh on the database every app shares: how much memory one sort or
 * hash of a refresh statement may take before it spills to disk (STUDIO_WH_REFRESH_WORK_MEM_MB,
 * default 256), and how many parallel workers one statement may start (STUDIO_WH_REFRESH_PARALLEL_WORKERS,
 * default 2). 0 leaves the database's own setting. Set at the start of every transaction a refresh
 * opens (`SET LOCAL`, so it ends with the transaction). How many refreshes and loads of one app run
 * at a time is the job pass's ceiling (STUDIO_WH_JOBS_PER_APP, dataJobs.mts).
 */

import { envInt } from '../../utils/envNumber.mts';

type Run = (sql: string, params?: unknown[]) => Promise<unknown>;

export function refreshWorkMemMb(): number {
    return envInt('STUDIO_WH_REFRESH_WORK_MEM_MB', 256, { min: 0 });
}

export function refreshParallelWorkers(): number {
    return envInt('STUDIO_WH_REFRESH_PARALLEL_WORKERS', 2, { min: 0 });
}

/** The statements that set the ceilings (none for a ceiling of 0). SET takes no bound value: both are whole numbers from envInt. */
export function ceilingStatements(): string[] {
    const mem = Math.floor(refreshWorkMemMb());
    const workers = Math.floor(refreshParallelWorkers());
    return [
        ...(mem > 0 ? [`SET LOCAL work_mem = '${mem}MB'`] : []),
        ...(workers > 0 ? [`SET LOCAL max_parallel_workers_per_gather = ${workers}`] : []),
    ];
}

/** Set the ceilings in the caller's transaction. */
export async function applyCeilings(run: Run): Promise<void> {
    for (const sql of ceilingStatements()) await run(sql);
}
