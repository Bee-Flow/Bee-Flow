/**
 * The settings of the SQLite statement runner (sqliteStatementRunner.js) as
 * the environment gives them, and the error a statement fails with at its
 * deadline. Every value is a non-negative whole number; 0 switches the limit
 * off (the deadline: the statement process too).
 */

import { settingValue } from '../../config/serverSettings/current.mts';
export const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_PROCESSES = 8;
export const DEFAULT_IDLE_MS = 60_000;

/** A non-negative integer from the environment, or `fallback`. */
export function envCount(name: string, fallback: number): number {
    const raw = settingValue(name);
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
}

/** The configured deadline in ms (SQLITE_STATEMENT_TIMEOUT_MS); 0 = off. */
export function statementTimeoutMs(): number {
    return envCount('SQLITE_STATEMENT_TIMEOUT_MS', DEFAULT_TIMEOUT_MS);
}

export class StatementTimeoutError extends Error {
    code: string;
    constructor(message: string) {
        super(message);
        this.name = 'StatementTimeoutError';
        this.code = 'statement_timeout';
    }
}
