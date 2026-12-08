#!/usr/bin/env node
// @typecheck
/**
 * Move App Studio apps off the per-app SQLite file and into a per-app Postgres schema
 * (app_<appId> inside beeflow_core), by hand.
 *
 * The server does this by itself at every start (boot/startupStudioEngine.mts); this command is
 * for a rehearsal, for one app, and for an app the start could not move. The move itself, and
 * what makes it safe, is core/dataEngine/studioPgMigration.mts.
 *
 * USAGE
 *   node scripts/migrateStudioAppsToPg.js --all [--dry-run] [--report path]
 *   node scripts/migrateStudioAppsToPg.js --app <appId> [--dry-run]
 *   node scripts/migrateStudioAppsToPg.js --all --keep-going   # don't stop on a failed app
 *   node scripts/migrateStudioAppsToPg.js --app <appId> --ignore-sha
 *
 *   --dry-run     does the entire move and ends in ROLLBACK: a real rehearsal that leaves nothing.
 *   --ignore-sha  moves the SQLite file that is in object storage even when it is not the one
 *                 the app row names. Only for an app whose last save never completed, with no
 *                 server on the SQLite engine still running.
 *
 * Exit code 1 when an app failed. The report is a JSON file in the working directory.
 */

'use strict';

process.env.STUDIO_APP_ENGINE = 'pg';

const fsp = require('fs/promises');

const { translateComputedExpr } = require('../core/dataEngine/computedDialect');
const { coerceForPg } = require('../core/dataEngine/studioPgMigrationValues.mts');
const { migrateOneInTx, migrateStudioApp, MIGRATED_SHA } = require('../core/dataEngine/studioPgMigration.mts');
const { runMigrationPass } = require('../core/dataEngine/studioPgMigrationPass.mts');
const { problemsOf, problemLine } = require('../core/dataEngine/studioPgMoveProblems.mts');
const { ignoreGone } = require('../utils/bestEffort');

function parseArgs(argv) {
    const opts = { all: false, appId: null, dryRun: false, keepGoing: false, ignoreSha: false, report: 'studio-pg-migration-report.json' };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--all') opts.all = true;
        else if (a === '--app') opts.appId = argv[++i];
        else if (a === '--dry-run') opts.dryRun = true;
        else if (a === '--keep-going') opts.keepGoing = true;
        else if (a === '--ignore-sha') opts.ignoreSha = true;
        else if (a === '--report') opts.report = argv[++i];
    }
    return opts;
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (!opts.all && !opts.appId) {
        console.error('Usage: node scripts/migrateStudioAppsToPg.js (--all | --app <id>) [--dry-run] [--keep-going] [--ignore-sha] [--report <path>]');
        process.exit(2);
    }

    const { getAll, pool } = require('../db');
    const { realMigrationIo, recordMoveFailure } = require('../core/dataEngine/studioPgMigrationIo.mts');
    // The columns the move writes (engine_migration_error, engine_migrated_at) come with the store's schema.
    await require('../stores/studioAppStore').initDB();
    await require('../stores/studioAppDataStore').initDB();
    const apps = opts.appId
        ? await getAll(`SELECT id, user_id, name, engine, db_size FROM studio_apps WHERE id = $1`, [opts.appId])
        : await getAll(`SELECT id, user_id, name, engine, db_size FROM studio_apps ORDER BY created_at ASC`);

    console.log(`[migrate] ${apps.length} app(s)${opts.dryRun ? ' — DRY RUN (everything rolls back)' : ''}`);
    const report = { startedAt: new Date().toISOString(), dryRun: opts.dryRun, apps: [] };
    const io = realMigrationIo((line) => console.log(line));

    for (const appRow of apps) {
        console.log(`[migrate] ${appRow.name || appRow.id} (${appRow.id})`);
        try {
            const res = await migrateStudioApp(io, appRow, { dryRun: opts.dryRun, ignoreSha: opts.ignoreSha });
            report.apps.push(res);
            console.log(`  → ${res.status}${res.reason ? ` (${res.reason})` : ''}`);
        } catch (e) {
            const problems = problemsOf(e);
            report.apps.push({ id: appRow.id, name: appRow.name || null, status: 'failed', error: e.message, problems });
            console.error(`  ✖ FAILED: ${e.message}`);
            for (const p of problems) console.error(`    ${problemLine(p)}`);
            if (!opts.dryRun) await recordMoveFailure(appRow, e.message, problems).catch((err) => console.error(`  the failure could not be recorded on the app: ${err.message}`));
            if (!opts.keepGoing) break;
        }
    }

    const failures = report.apps.filter((a) => a.status === 'failed').length;
    report.finishedAt = new Date().toISOString();
    await fsp.writeFile(opts.report, JSON.stringify(report, null, 2));
    console.log(`[migrate] report → ${opts.report}`);
    console.log(`[migrate] ${report.apps.filter((a) => a.status === 'migrated' || a.status === 'dry-run-ok').length} ok, `
        + `${report.apps.filter((a) => a.status === 'skipped').length} skipped, ${failures} failed`);

    await pool.end().catch((err) => ignoreGone('scripts/migrateStudioAppsToPg:poolEnd', err));
    process.exit(failures ? 1 : 0);
}

if (require.main === module) {
    main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { _migrateOne: migrateOneInTx, migrateStudioApp, runMigrationPass, translateComputedExpr, coerceForPg, parseArgs, MIGRATED_SHA };
