/**
 * At start, on a server whose App Studio engine is Postgres: move every app that still has its
 * rows in a SQLite file (core/dataEngine/studioPgMigration.mts moves one app,
 * studioPgMigrationPass.mts goes over all of them).
 *
 * One phase of boot/startupTasks.js runStartupTasks(). It starts the work and does not wait for
 * it; what waits is:
 *   - /api/ready, which answers "starting" until the pass has ended (a boot step);
 *   - a request for an app that has not moved yet, which answers 503 `engine_migrating`
 *     (stores/lib/pgAppEnginePartsTx.js reads utils/studioEngineMigrationState.mts);
 *   - the App Studio background jobs, which boot/startupJobs.js starts once the pass has ended.
 *
 * One replica moves the apps: the pass runs under a named advisory lock. A replica that finds
 * the lock held does not move anything; it waits and asks again, so that it reports ready (and
 * starts its jobs) once the apps are where it expects them, and it takes over if the other
 * replica stopped. When it does get the lock it only moves apps nobody has tried yet.
 *
 * Every app is its own transaction. An app that fails stays on SQLite with the reason on its row
 * (studio_apps.engine_migration_error, and per field engine_migration_problems; one log line per
 * field) and is tried again at the next start; the others move. Its owner sees the reasons in
 * the data model, and saving a fixed model moves the app at once (studioPgSaveAndMove.mts).
 * After the pass the server looks again for a while (followUpPasses): an app that appeared on
 * SQLite later, made by a pod of the old version during a rolling upgrade, is moved then, and so
 * is a failed app whose model changed since its failure was recorded.
 * A server on STUDIO_APP_ENGINE=sqlite moves nothing.
 */

import { createRequire } from 'node:module';

import { trackBootStep } from '../utils/runtimeState.mts';
import { beginStudioEngineMigration } from '../utils/studioEngineMigrationState.mts';
import { migrateStudioApp } from '../core/dataEngine/studioPgMigration.mts';
import type { AppRow, MigrationResult } from '../core/dataEngine/studioPgMigration.mts';
import { runMigrationPass } from '../core/dataEngine/studioPgMigrationPass.mts';
import type { PassSummary } from '../core/dataEngine/studioPgMigrationPass.mts';
import type { MoveProblem } from '../core/dataEngine/studioPgMoveProblems.mts';
import { listAppsToMove, realMigrationIo, recordMoveFailure } from '../core/dataEngine/studioPgMigrationIo.mts';

const nodeRequire = createRequire(import.meta.url);

type Log = { info(msg: string): void; warn(msg: string): void; error(msg: string): void };
type LockClient = { query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>; release(): void };
type LockPool = { connect(): Promise<LockClient> };

/** The seams a test fills in; boot calls the phase without arguments. */
export type StudioEngineDeps = {
    /** The engine this server runs ('pg' or 'sqlite'). */
    dialect?: string;
    pool?: LockPool;
    /** Resolves when the tables the pass reads and writes exist. */
    ready?: () => Promise<unknown>;
    listApps?: (opts: { onlyNew: boolean }) => Promise<AppRow[]>;
    migrateApp?: (app: AppRow) => Promise<MigrationResult>;
    recordFailure?: (app: AppRow, message: string, problems: MoveProblem[]) => Promise<void>;
    /** The engine facade: what it cached about an app is dropped after the app's commit. */
    dbStore?: { invalidate(appId: string): Promise<void> | void };
    sleep?: (ms: number) => Promise<void>;
    /** How often a replica that finds the lock held asks again, and how long it waits in between. */
    lockAttempts?: number;
    lockDelayMs?: number;
    /** The later looks after the boot pass: how many, how long apart, the wait itself, and the end of the last one. */
    followUpPasses?: number;
    followUpDelayMs?: number;
    followUpSleep?: (ms: number) => Promise<void>;
    onFollowUpsDone?: () => void;
    track?: (name: string, work: PromiseLike<unknown>) => void;
    log?: Log;
};

export const LOCK_NAME = 'beeflow:studio-app-pg-migrate';
export const BOOT_STEP = 'studio app engine migration';
/** Half an hour of asking every five seconds, then this replica stops waiting for the other one. */
const DEFAULT_LOCK_ATTEMPTS = 360;
const DEFAULT_LOCK_DELAY_MS = 5000;
/** Ten minutes of looking once a minute for an app that appeared on SQLite after the boot pass. */
const DEFAULT_FOLLOW_UP_PASSES = 10;
const DEFAULT_FOLLOW_UP_DELAY_MS = 60_000;

export type MoveOutcome = { ran: boolean; summary: PassSummary | null };

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

async function storeSchemasReady(): Promise<void> {
    await (nodeRequire('../stores/studioAppStore') as { initDB(): Promise<unknown> }).initDB();
    await (nodeRequire('../stores/studioAppDataStore') as { initDB(): Promise<unknown> }).initDB();
}

function passOf(deps: StudioEngineDeps, log: Log): (opts: { onlyNew: boolean }) => Promise<PassSummary> {
    const io = deps.migrateApp ? null : realMigrationIo();
    const dbStore = deps.dbStore || (nodeRequire('../stores/studioAppDbStore') as { invalidate(appId: string): Promise<void> });
    return (opts) => runMigrationPass({
        listApps: deps.listApps || listAppsToMove,
        migrateApp: deps.migrateApp || ((app) => migrateStudioApp(io as NonNullable<typeof io>, app)),
        recordFailure: deps.recordFailure || recordMoveFailure,
        afterCommit: (appId) => dbStore.invalidate(appId),
        warn: (line) => log.warn(line),
    }, opts);
}

function summaryLine(s: PassSummary): string {
    const parts = [`moved ${s.migrated} of ${s.total} App Studio apps from SQLite to Postgres in ${Math.round(s.ms / 100) / 10} s`];
    if (s.skipped) parts.push(`${s.skipped} were already moved`);
    if (s.valueProblems) parts.push(`${s.valueProblems} values did not fit their field type and were stored as empty`);
    if (s.failed.length) {
        parts.push(`${s.failed.length} FAILED and stay on SQLite until their owner saves a fixed data model or the next start: ${s.failed.map((f) => f.id).join(', ')}`);
    }
    return `[StudioEngine] ${parts.join('; ')}`;
}

/** One line for the whole pass: an error when an app stayed behind, nothing when there was nothing to move. */
function reportPass(log: Log, summary: PassSummary): void {
    if (summary.failed.length) log.error(summaryLine(summary));
    else if (summary.total > 0) log.info(summaryLine(summary));
}

type LockOutcome<T> = { ran: true; value: T } | { ran: false };

/** Run `fn` under the named lock of the move, once; `ran: false` when another replica holds it. */
function underLockOf(deps: StudioEngineDeps): <T>(fn: () => Promise<T>) => Promise<LockOutcome<T>> {
    const pool = deps.pool || (nodeRequire('../db') as { pool: LockPool }).pool;
    const { withNamedLock } = nodeRequire('../core/scheduling/namedLock') as {
        withNamedLock<T>(pool: LockPool, name: string, fn: () => Promise<T>): Promise<LockOutcome<T>>;
    };
    return (fn) => withNamedLock(pool, LOCK_NAME, fn);
}

/**
 * One later look: move the apps that are on SQLite and that no pass has tried, under the lock,
 * asking for it once (a replica that holds it moves them). Costs one query when there are none.
 */
export async function moveNewAppsToPostgres(deps: StudioEngineDeps = {}): Promise<MoveOutcome> {
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    const listApps = deps.listApps || listAppsToMove;
    if ((await listApps({ onlyNew: true })).length === 0) return { ran: false, summary: null };
    const pass = passOf(deps, log);
    const out = await underLockOf(deps)(() => pass({ onlyNew: true }));
    if (!out.ran) return { ran: false, summary: null };
    reportPass(log, out.value);
    return { ran: true, summary: out.value };
}

/**
 * The later looks after the boot pass. During a rolling upgrade a pod of the old version keeps
 * serving, and an app it creates after the boot pass listed its apps is on SQLite; on this server
 * it would answer engine_not_moved until the next start. These looks move it. They do not mark the
 * server as moving: an app being moved is held by its own transaction.
 */
async function followUpPasses(deps: StudioEngineDeps, log: Log): Promise<void> {
    const passes = Math.max(0, deps.followUpPasses ?? DEFAULT_FOLLOW_UP_PASSES);
    const sleep = deps.followUpSleep || defaultSleep;
    for (let i = 0; i < passes; i++) {
        await sleep(deps.followUpDelayMs ?? DEFAULT_FOLLOW_UP_DELAY_MS);
        await moveNewAppsToPostgres({ ...deps, log }).catch((e: unknown) => {
            log.warn(`[StudioEngine] a later look for App Studio apps to move to Postgres failed: ${e instanceof Error ? e.message : String(e)}`);
        });
    }
}

/**
 * The pass under the lock. Answers `ran: false` when another replica held the lock for as long
 * as this one was willing to ask.
 */
export async function moveAppsToPostgres(deps: StudioEngineDeps = {}): Promise<MoveOutcome> {
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    await (deps.ready || storeSchemasReady)();
    const listApps = deps.listApps || listAppsToMove;
    // The usual start: nothing left to move, so no lock and no waiting.
    if ((await listApps({ onlyNew: false })).length === 0) return { ran: false, summary: null };

    const underLock = underLockOf(deps);
    const pass = passOf(deps, log);
    const attempts = Math.max(1, deps.lockAttempts ?? DEFAULT_LOCK_ATTEMPTS);
    for (let attempt = 0; attempt < attempts; attempt++) {
        // After a wait, only apps nobody tried: the replica that held the lock recorded the ones it could not move.
        const out = await underLock(() => pass({ onlyNew: attempt > 0 }));
        if (out.ran) {
            reportPass(log, out.value);
            return { ran: true, summary: out.value };
        }
        if (attempt === 0) log.info('[StudioEngine] another replica is moving the App Studio apps to Postgres; waiting for it');
        if (attempt < attempts - 1) await (deps.sleep || defaultSleep)(deps.lockDelayMs ?? DEFAULT_LOCK_DELAY_MS);
    }
    log.warn('[StudioEngine] another replica still holds the lock of the move to Postgres; this replica goes on without waiting longer');
    return { ran: false, summary: null };
}

/**
 * The boot phase. On the Postgres engine it starts the pass after the current tick, as a boot
 * step; the step fails (with one error line) when an app could not be moved or the pass itself
 * did not run, and boot goes on either way.
 */
export function startStudioEngineMigration(deps: StudioEngineDeps = {}): void {
    const dialect = deps.dialect || (nodeRequire('../utils/engineFlag') as { getDialect(): string }).getDialect();
    if (dialect !== 'pg') return;
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    // In this tick, so no request and no job can see "nothing is moving" between listen and the pass.
    const done = beginStudioEngineMigration();
    const work = new Promise<void>((resolve) => { setImmediate(resolve); })
        .then(() => moveAppsToPostgres({ ...deps, log }))
        .then((out) => {
            const failed = out.summary ? out.summary.failed : [];
            if (failed.length) throw new Error(`${failed.length} App Studio apps could not be moved to Postgres: ${failed.map((f) => f.id).join(', ')}`);
        }, (e: Error) => {
            log.error(`[StudioEngine] the move of App Studio apps to Postgres did not run: ${e.message}`);
            throw e;
        })
        .finally(done);
    (deps.track || trackBootStep)(BOOT_STEP, work);
    // Whatever the boot pass did: an app can still appear on SQLite after it listed its apps.
    void work.catch(() => undefined)
        .then(() => followUpPasses(deps, log))
        .finally(() => deps.onFollowUpsDone?.());
}
