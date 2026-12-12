/**
 * App Studio: the server refuses a feature that needs the app's data on Postgres with one code,
 * `engine_pg_required` (409), and details `{ engine, moveOnSave }` (server/appStudio/engineGate.mts).
 * This reads that refusal from whatever the caller holds: a thrown request error (code and details
 * on the error) or the parsed response body (`{ error, code, details }`).
 */

const ENGINE_PG_REQUIRED = 'engine_pg_required';

export interface EnginePgRequired {
    /** Where the data is now ('sqlite'). */
    engine: string;
    /** True: saving the data model moves the data. False: the server itself keeps app data in SQLite. */
    moveOnSave: boolean;
    /** The server's sentence, when it sent one. */
    message: string | null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** The refusal in `err`, or null when `err` is anything else. */
export function enginePgRequired(err: unknown): EnginePgRequired | null {
    const rec = asRecord(err);
    if (!rec || rec.code !== ENGINE_PG_REQUIRED) return null;
    const details = asRecord(rec.details);
    const message = [rec.serverMessage, rec.error, err instanceof Error ? err.message : null]
        .find((m): m is string => typeof m === 'string' && m.length > 0) ?? null;
    return {
        engine: typeof details?.engine === 'string' ? details.engine : 'sqlite',
        moveOnSave: details?.moveOnSave !== false,
        message,
    };
}
