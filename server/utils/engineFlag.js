// @typecheck
/**
 * App Studio v3 — DATA ENGINE dialect flag.
 *
 * One tiny module, required by queryCompiler / rlsGateway / dataModel (for
 * their SQL dialect) and by stores/studioAppDbStore (to pick the physical
 * engine). It deliberately requires NOTHING, so it can never participate in a
 * dependency cycle.
 *
 * The flag is process-wide: STUDIO_APP_ENGINE selects which engine serves
 * per-app records for this replica — 'pg' (a per-app Postgres schema inside
 * beeflow_core, the default) or 'sqlite' (the blob engine, for a server that
 * was told to stay on it). It is NOT per-app routing: the per-app safety
 * interlock is studio_apps.engine, which the selected engine checks before
 * touching an app's data. A server on 'pg' moves the apps that are still on
 * SQLite by itself at start (boot/startupStudioEngine.mts).
 *
 * Only the word `sqlite` keeps a server on SQLite. Nothing, an empty value and
 * a value that names neither engine all mean Postgres; unknownEngineValue()
 * lets boot say that the last one was not understood.
 *
 * The env var is read on every call (not snapshotted) so tests can flip the
 * dialect via _setForTests without re-requiring half the app; production code
 * sets STUDIO_APP_ENGINE once at boot and never changes it while running.
 */

'use strict';

/**
 * @type {string | null}
 */
let testOverride = null;

/** What the environment says, as typed apart from case and surrounding blanks. */
function configured() {
    return String(process.env.STUDIO_APP_ENGINE || '').trim().toLowerCase();
}

/** The active SQL dialect: 'pg' (default) or 'sqlite'. */
function getDialect() {
    if (testOverride) return testOverride;
    return configured() === 'sqlite' ? 'sqlite' : 'pg';
}

/**
 * The value of STUDIO_APP_ENGINE when it names neither engine (the server then runs on the
 * default), or null. For one warning at start: somebody who meant to stay on SQLite and
 * mistyped it should read why the apps moved.
 * @returns {string | null}
 */
function unknownEngineValue() {
    const value = configured();
    return value === '' || value === 'pg' || value === 'sqlite' ? null : String(process.env.STUDIO_APP_ENGINE).trim();
}

/** Convenience: is the Postgres engine/dialect selected? */
function isPg() {
    return getDialect() === 'pg';
}

/**
 * The dialect for ONE compile, resolved from an explicit caller option first.
 *
 * getDialect() answers "which engine does THIS REPLICA serve App Studio apps
 * from" — a process-global that defaults to 'pg'. That is the right answer
 * only for a caller whose storage IS the one STUDIO_APP_ENGINE selects.
 *
 * Automation datatables always live in Postgres (the sqlite blob engine is
 * single-replica and poisons its handle when a second replica writes), so on a
 * server that stays on SQLite the global says 'sqlite' while the storage is
 * Postgres. Compiling under the wrong dialect is not a crash — it is silently wrong SQL:
 * LIKE instead of ILIKE (matches fewer rows, no error), `0` instead of FALSE
 * for an empty IN, strftime() instead of to_char(), and a CREATE TABLE that
 * succeeds with a TEXT timestamp column.
 *
 * So every entry point resolves through here, and a caller that knows its own
 * storage states it. Passing nothing preserves today's behaviour exactly.
 */
function resolveDialect(opts) {
    const d = opts && opts.dialect;
    if (d === 'pg' || d === 'sqlite') return d;
    if (d !== undefined && d !== null) {
        throw new Error(`resolveDialect: dialect must be 'pg', 'sqlite' or absent — got ${d}`);
    }
    return getDialect();
}

/**
 * Test-only override. Pass 'pg' / 'sqlite' to force a dialect, or null /
 * undefined to fall back to the environment variable.
 * @param {string | null | undefined} v
 */
function _setForTests(v) {
    if (v !== null && v !== undefined && v !== 'pg' && v !== 'sqlite') {
        throw new Error(`_setForTests accepts 'pg', 'sqlite' or null — got ${v}`);
    }
    testOverride = v || null;
}

module.exports = { getDialect, isPg, resolveDialect, unknownEngineValue, _setForTests };
