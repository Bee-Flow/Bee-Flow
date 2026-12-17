import { envInt } from '../../utils/envNumber.mts';
import { isSeparate } from './databaseAddress.mts';

// A bad process count could multiply a pool across the entire deployment.
// Only an omitted setting gets the single-process Compose default.
function positive(name: string, value: string | undefined, fallback: number): number {
    if (!value?.trim()) return fallback;
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${name} must be a positive integer`);
    return n;
}

/**
 * One installation-wide budget, even if Studio uses a second database. Two
 * database URLs (or host aliases) can still share a Postgres connection limit.
 * Reserve at least 20% for administration, LISTEN clients and traffic spikes.
 * Split the rest in proportion to the two requested caps. Never pass max=0
 * to pg-pool: that would silently select its default pool size.
 */
export function poolBudget() {
    const processes = positive('DB_POOL_PROCESSES', process.env.DB_POOL_PROCESSES, 1);
    const connections = positive('DB_MAX_CONNECTIONS', process.env.DB_MAX_CONNECTIONS, 100);
    // At high replica counts the dedicated config listeners alone can
    // exceed 20%. Leave at least one additional slot for administration.
    const listeners = process.env.CONFIG_INVALIDATION_LISTENER === '0' ? 0 : processes;
    const reserve = Math.max(Math.ceil(connections / 5), listeners + 1);
    const perProcess = Math.floor((connections - reserve) / processes);
    const core = envInt('DB_POOL_MAX', 40, { min: 1 });
    const app = isSeparate() ? envInt('STUDIO_APP_DB_POOL_MAX', 20, { min: 1 }) : 0;
    if (perProcess < (app ? 2 : 1)) {
        throw new Error('DB_MAX_CONNECTIONS leaves too few connections for DB_POOL_PROCESSES and the enabled pools');
    }
    if (perProcess >= core + app) return { core, app };
    if (!app) return { core: perProcess, app: 0 };
    const share = Math.max(1, Math.min(perProcess - 1, Math.round(perProcess * (core / (core + app)))));
    return { core: share, app: perProcess - share };
}
