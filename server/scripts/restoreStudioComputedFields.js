#!/usr/bin/env node
// @typecheck strict
/**
 * Restore the stored computed fields of App Studio apps that the move to Postgres of
 * v2026.12.08.1 turned into plain fields, from each app's SQLite backup in object storage.
 *
 * That release turned a stored computed field Postgres refused into the plain field of its
 * result type and kept the app's SQLite file as the backup of the moment of the move. This
 * command reads the field's expression and result type from that file and saves it back as a
 * stored computed field through the ordinary data model save (Postgres computes every row
 * again). What it does, and what it leaves alone: core/dataEngine/studioPgRestoreComputed.mts.
 *
 * USAGE (in the server image the working directory is /app)
 *   node scripts/restoreStudioComputedFields.js --all                 # dry run: what would change
 *   node scripts/restoreStudioComputedFields.js --app <appId>         # dry run of one app
 *   node scripts/restoreStudioComputedFields.js --all --apply         # restore
 *   ... [--verbose]   for every field Postgres refuses, also print its expression and the
 *                     Postgres SQL generated from it (never a row value)
 *
 *   Without --apply it is a dry run (--dry-run says so explicitly): each app's save is done and
 *   rolled back, so the output says what Postgres would take and refuse. The dry run computes
 *   every row and holds the same locks as --apply: run it at a quiet moment too. Only apps on
 *   Postgres are looked at, one at a time, each in its own transaction.
 *
 * SIDE EFFECTS with --apply: per app one data model save (the version moves on by one) that
 * turns the restored fields into stored computed fields and computes them for every row; the
 * data version of those tables moves on. A field Postgres still refuses stays the plain field it
 * is and is reported; the app's other fields are restored. Nothing else changes.
 *
 * OUTPUT: per app and field what changed or would change, and why a field is not restored. It
 * never prints a row value. Exit code 1 when an app or a field could not be restored, 2 on a
 * wrong flag.
 */

'use strict';

process.env.STUDIO_APP_ENGINE = 'pg';

const { parseOpsArgs } = require('./lib/opsArgs');
const { computedFieldDetail } = require('./lib/computedFieldDetail');
const { ignoreGone, fallback } = require('../utils/bestEffort');

const USAGE = 'Usage: node scripts/restoreStudioComputedFields.js (--app <id> | --all) [--apply | --dry-run] [--verbose]';

/** @param {string[]} argv */
function parseRestoreArgs(argv) {
    const args = parseOpsArgs({ app: { type: 'string' }, all: { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false }, verbose: { type: 'boolean', default: false } }, { argv });
    if (args.apply && args['dry-run']) throw new Error('--apply or --dry-run, not both');
    if (!args.all && !args.app) throw new Error('name the apps: --app <id> or --all');
    return { appId: /** @type {string | null} */ (args.app || null), dryRun: !args.apply, verbose: args.verbose === true };
}

/**
 * @typedef {import('../core/dataEngine/studioPgRestoreComputed.mts').RestoreReport} RestoreReport
 * @typedef {import('../core/dataEngine/studioPgRestoreComputed.mts').RestoreApp} RestoreApp
 */

/** @type {Record<string, string>} */
const APP_LINES = {
    'no-backup': 'no SQLite backup in object storage: nothing to restore from',
    'not-on-pg': 'not on Postgres: its fields were never turned into plain fields',
    nothing: 'nothing to restore',
};

/**
 * The lines of one app's report.
 * @param {RestoreReport} r
 * @param {boolean} dryRun
 * @param {unknown} [model] the app's data model: given with --verbose, it adds the expression and SQL of a refused field
 */
function reportLines(r, dryRun, model) {
    const lines = [`[restore] ${r.name || r.id} (${r.id})`];
    if (APP_LINES[r.status]) lines.push(`  ${APP_LINES[r.status]}`);
    for (const f of r.fields) {
        const at = `  ${f.table}.${f.field}`;
        if (f.status === 'refused') {
            lines.push(`${at}: not restored, Postgres refuses it: ${f.reason} It stays a plain field.`);
            if (model !== undefined) lines.push(...computedFieldDetail(model, { table: f.table, field: f.field }, { expr: f.expr, computedType: f.computedType }));
        }
        else lines.push(`${at}: ${dryRun ? 'would be restored' : 'restored'} as a stored computed field (${f.computedType})`);
    }
    for (const l of r.leftAlone) lines.push(`  ${l.table}.${l.field}: left alone: ${l.reason}`);
    if (r.status === 'failed') lines.push(`  ✖ nothing restored: ${r.message}`);
    else if (!dryRun && r.version && r.fields.some((f) => f.status === 'restored')) lines.push(`  saved as data model version ${r.version}`);
    return lines;
}

/**
 * Restore (or rehearse) the apps one by one. Answers the exit code.
 * @param {ReturnType<typeof parseRestoreArgs>} opts
 * @param {{ apps: RestoreApp[], restoreOne: (app: RestoreApp, o: { dryRun: boolean }) => Promise<RestoreReport>, log: (line: string) => void, loadModel?: (app: RestoreApp) => Promise<unknown> }} deps
 */
async function runRestore(opts, deps) {
    deps.log(`[restore] ${deps.apps.length} app(s) on Postgres${opts.dryRun ? ' — DRY RUN (every save rolls back; --apply restores)' : ''}`);
    let trouble = 0;
    let restored = 0;
    for (const app of deps.apps) {
        let report;
        try {
            report = await deps.restoreOne(app, { dryRun: opts.dryRun });
        } catch (e) {
            report = /** @type {RestoreReport} */ ({ id: app.id, name: app.name || null, status: 'failed', fields: [], leftAlone: [], message: e instanceof Error ? e.message : String(e) });
        }
        const model = opts.verbose && deps.loadModel && report.fields.some((f) => f.status === 'refused')
            ? await deps.loadModel(app).catch((err) => fallback('scripts/restoreStudioComputedFields:loadModel', err, null)) : undefined;
        for (const line of reportLines(report, opts.dryRun, model)) deps.log(line);
        if (report.status === 'failed' || report.fields.some((f) => f.status === 'refused')) trouble++;
        restored += report.fields.filter((f) => f.status !== 'refused').length;
    }
    deps.log(`[restore] ${restored} field(s) ${opts.dryRun ? 'would be restored' : 'restored'}; ${trouble} app(s) with a field that is not`);
    return { exitCode: trouble ? 1 : 0 };
}

/** The real seams of the restore: the pool, object storage, and the data model save on the restore's client. */
function realIo() {
    const { getClient } = require('../db');
    const { downloadAppBlob, openSqliteFile } = require('../core/dataEngine/studioPgMigrationIo.mts');
    const { makeDataModelSaver } = require('../stores/studioAppDataStore');
    const studioAppDbStore = require('../stores/studioAppDbStore');
    /** @type {import('../core/dataEngine/studioPgRestoreComputed.mts').RestoreIo} */
    const io = {
        getClient: () => getClient(),
        downloadBackup: downloadAppBlob,
        openSqlite: openSqliteFile,
        saverOn: (client, hooks) => makeDataModelSaver({
            getClient: async () => client,
            applyMigration: studioAppDbStore.applyMigration,
            isPg: () => true,
            // A restore changes no row count; the default recount would wait for the lock this transaction holds.
            recountRows: async () => {},
            bumpDataVersion: hooks.bumpDataVersion,
        }).saveDataModel,
    };
    return io;
}

async function main() {
    let opts;
    try {
        opts = parseRestoreArgs(process.argv.slice(2));
    } catch (e) {
        console.error(`${e instanceof Error ? e.message : String(e)}. Nothing was changed.\n${USAGE}`);
        process.exit(2);
    }
    // The feature registries the data model save reaches, as a server start fills them.
    require('../boot/featureModules');
    const { getAll, pool } = require('../db');
    const { restoreAppComputedFields } = require('../core/dataEngine/studioPgRestoreComputed.mts');
    await require('../stores/studioAppStore').initDB();
    await require('../stores/studioAppDataStore').initDB();
    const apps = opts.appId
        ? await getAll(`SELECT id, user_id, name FROM studio_apps WHERE id = $1 AND engine = 'pg'`, [opts.appId])
        : await getAll(`SELECT id, user_id, name FROM studio_apps WHERE engine = 'pg' ORDER BY created_at ASC`);
    if (opts.appId && !apps.length) console.log(`[restore] ${opts.appId}: no such app on Postgres`);
    const io = realIo();
    const { exitCode } = await runRestore(opts, {
        apps: /** @type {RestoreApp[]} */ (apps),
        restoreOne: (app, o) => restoreAppComputedFields(io, app, o),
        loadModel: opts.verbose ? async (app) => {
            const row = (await getAll(`SELECT model FROM studio_app_data_meta WHERE app_id = $1`, [app.id]))[0];
            return row && typeof row.model === 'string' ? JSON.parse(row.model) : row ? row.model : null;
        } : undefined,
        log: (line) => console.log(line),
    });
    await pool.end().catch((err) => ignoreGone('scripts/restoreStudioComputedFields:poolEnd', err));
    process.exit(exitCode);
}

if (require.main === module) {
    main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { parseRestoreArgs, runRestore, reportLines };
