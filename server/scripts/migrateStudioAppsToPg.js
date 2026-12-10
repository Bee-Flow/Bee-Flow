#!/usr/bin/env node
// @typecheck
/**
 * Move App Studio apps off the per-app SQLite file and into a per-app Postgres schema
 * (app_<appId> inside beeflow_core), by hand, or check before an upgrade which apps would move.
 *
 * The server does this by itself at every start (boot/startupStudioEngine.mts); this command is
 * for a pre-check, for one app, and for an app the start could not move. The move itself, and
 * what makes it safe, is core/dataEngine/studioPgMigration.mts.
 *
 * USAGE (in the server image the working directory is /app)
 *   node scripts/migrateStudioAppsToPg.js --all --dry-run          # the pre-check
 *   node scripts/migrateStudioAppsToPg.js --app <appId> [--dry-run]
 *   node scripts/migrateStudioAppsToPg.js --all --keep-going       # don't stop on a failed app
 *   node scripts/migrateStudioAppsToPg.js --app <appId> --ignore-sha
 *   ... [--report <path>] [--verbose]
 *
 *   --dry-run     does the entire move of every app and ends each in ROLLBACK: a real rehearsal.
 *                 Implies --keep-going, so one run names every app and field that would fail.
 *   --ignore-sha  moves the SQLite file that is in object storage even when it is not the one
 *                 the app row names. Only for an app whose last save never completed, with no
 *                 server on the SQLite engine still running.
 *   --verbose     for every field Postgres refuses, also print its expression as the author wrote
 *                 it and the Postgres SQL generated from it. Never a row value.
 *   --report      where the JSON report goes; default studio-pg-migration-report.json in the
 *                 temp directory (/tmp in the image, whose /app is not writable). The last lines
 *                 say where it was written.
 *
 * SIDE EFFECTS
 *   - Always: the tables and columns of the App Studio stores are brought up to this version's
 *     schema (their initDB, as a server start does; additive only).
 *   - A real run: every app that moves is on Postgres from then on (one transaction per app).
 *     An app that fails stays on SQLite, untouched, with the reason per field on its row
 *     (studio_apps.engine_migration_error / engine_migration_problems).
 *   - A dry run changes no app and records nothing on any app row.
 *
 * OUTPUT: per app its result, and for an app that fails, per field the reason
 * (studioPgMoveProblems.mts: a fixed sentence or the database's wording of an expression,
 * never a row value). Exit code 1 when an app failed or, in a dry run, would fail.
 */

'use strict';

process.env.STUDIO_APP_ENGINE = 'pg';

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const { translateComputedExpr } = require('../core/dataEngine/computedDialect');
const { coerceForPg } = require('../core/dataEngine/studioPgMigrationValues.mts');
const { migrateOneInTx, migrateStudioApp, MIGRATED_SHA } = require('../core/dataEngine/studioPgMigration.mts');
const { runMigrationPass } = require('../core/dataEngine/studioPgMigrationPass.mts');
const { problemsOf, problemLine } = require('../core/dataEngine/studioPgMoveProblems.mts');
const { computedFieldDetail } = require('./lib/computedFieldDetail');
const { ignoreGone, fallback } = require('../utils/bestEffort');

const REPORT_NAME = 'studio-pg-migration-report.json';

/** @param {string[]} argv */
function parseArgs(argv) {
    const opts = { all: false, appId: /** @type {string | null} */ (null), dryRun: false, keepGoing: false, ignoreSha: false, verbose: false, report: path.join(os.tmpdir(), REPORT_NAME) };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--all') opts.all = true;
        else if (a === '--app') opts.appId = argv[++i];
        else if (a === '--dry-run') opts.dryRun = true;
        else if (a === '--keep-going') opts.keepGoing = true;
        else if (a === '--ignore-sha') opts.ignoreSha = true;
        else if (a === '--verbose') opts.verbose = true;
        else if (a === '--report') opts.report = argv[++i];
    }
    // A rehearsal names every app that would fail, not only the first.
    if (opts.dryRun) opts.keepGoing = true;
    return opts;
}

/**
 * @typedef {{ id: string, user_id: string, name?: string | null, engine?: string | null, db_size?: number | string | null }} App
 * @typedef {{
 *   apps: App[],
 *   migrate: (app: App, opts: { dryRun: boolean, ignoreSha: boolean }) => Promise<{ status: string, reason?: string } & Record<string, unknown>>,
 *   recordFailure: (app: App, message: string, problems: import('../core/dataEngine/studioPgMoveProblems.mts').MoveProblem[]) => Promise<void>,
 *   writeReport: (file: string, text: string) => Promise<void>,
 *   loadModel?: (app: App) => Promise<unknown>,
 *   log: (line: string) => void,
 * }} MoveDeps
 */

/**
 * Move (or rehearse) `deps.apps` one by one and write the report. Answers the exit code.
 * @param {ReturnType<typeof parseArgs>} opts
 * @param {MoveDeps} deps
 */
async function runMove(opts, deps) {
    const { log } = deps;
    log(`[migrate] ${deps.apps.length} app(s)${opts.dryRun ? ' — DRY RUN (every app rolls back, nothing is recorded)' : ''}`);
    /** @type {{ startedAt: string, finishedAt?: string, dryRun: boolean, apps: Array<Record<string, unknown>> }} */
    const report = { startedAt: new Date().toISOString(), dryRun: opts.dryRun, apps: [] };
    for (const app of deps.apps) {
        log(`[migrate] ${app.name || app.id} (${app.id})`);
        try {
            const res = await deps.migrate(app, { dryRun: opts.dryRun, ignoreSha: opts.ignoreSha });
            report.apps.push(res);
            log(`  → ${res.status}${res.reason ? ` (${res.reason})` : ''}`);
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            const problems = problemsOf(e);
            report.apps.push({ id: app.id, name: app.name || null, status: 'failed', error: message, problems });
            log(`  ✖ ${opts.dryRun ? 'WOULD FAIL' : 'FAILED'}${problems.length ? `: ${problems.length === 1 ? 'one field' : `${problems.length} fields`} Postgres refuses` : `: ${message}`}`);
            for (const p of problems) {
                log(`    ${problemLine(p)}`);
                if (opts.verbose && p.field && deps.loadModel) {
                    const model = await deps.loadModel(app).catch((err) => fallback('scripts/migrateStudioAppsToPg:loadModel', err, null));
                    for (const line of computedFieldDetail(model, p)) log(line);
                }
            }
            if (!opts.dryRun) await deps.recordFailure(app, message, problems).catch((err) => log(`  the failure could not be recorded on the app: ${err.message}`));
            if (!opts.keepGoing) break;
        }
    }
    const count = (/** @type {string[]} */ ...statuses) => report.apps.filter((a) => statuses.includes(String(a.status))).length;
    const failures = count('failed');
    report.finishedAt = new Date().toISOString();
    // nosemgrep: ajinabraham.njsscan.traversal.resolve_path_traversal.join_resolve_path_traversal -- the operator's own --report flag on their own server
    const reportPath = path.resolve(opts.report);
    await deps.writeReport(reportPath, JSON.stringify(report, null, 2));
    log(`[migrate] ${count('migrated', 'dry-run-ok')} ok, ${count('skipped')} skipped, ${failures} ${opts.dryRun ? 'would fail' : 'failed'}`);
    log(`[migrate] report written to ${reportPath}`);
    return { exitCode: failures ? 1 : 0, report, reportPath };
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (!opts.all && !opts.appId) {
        console.error('Usage: node scripts/migrateStudioAppsToPg.js (--all | --app <id>) [--dry-run] [--keep-going] [--ignore-sha] [--report <path>] [--verbose]');
        process.exit(2);
    }

    const { getAll, pool } = require('../db');
    const { realMigrationIo, recordMoveFailure } = require('../core/dataEngine/studioPgMigrationIo.mts');
    // The columns the move writes (engine_migration_error, engine_migrated_at) come with the store's schema.
    await require('../stores/studioAppStore').initDB();
    await require('../stores/studioAppDataStore').initDB();
    const apps = opts.appId
        ? await getAll(`SELECT id, user_id, name, engine, db_size FROM studio_apps WHERE id = $1`, [opts.appId])
        : await getAll(`SELECT id, user_id, name, engine, db_size FROM studio_apps WHERE engine IS DISTINCT FROM 'pg' ORDER BY created_at ASC`);
    const io = realMigrationIo((line) => console.log(line));

    const { exitCode } = await runMove(opts, {
        apps: /** @type {App[]} */ (apps),
        migrate: (app, o) => migrateStudioApp(io, app, o),
        recordFailure: (app, message, problems) => recordMoveFailure(app, message, problems),
        writeReport: (file, text) => fsp.writeFile(file, text),
        loadModel: opts.verbose ? async (app) => {
            const row = (await getAll(`SELECT model FROM studio_app_data_meta WHERE app_id = $1`, [app.id]))[0];
            return row && typeof row.model === 'string' ? JSON.parse(row.model) : row ? row.model : null;
        } : undefined,
        log: (line) => console.log(line),
    });
    await pool.end().catch((err) => ignoreGone('scripts/migrateStudioAppsToPg:poolEnd', err));
    process.exit(exitCode);
}

if (require.main === module) {
    main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { _migrateOne: migrateOneInTx, migrateStudioApp, runMigrationPass, translateComputedExpr, coerceForPg, parseArgs, runMove, MIGRATED_SHA };
