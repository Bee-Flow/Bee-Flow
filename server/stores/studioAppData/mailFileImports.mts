/**
 * stores/studioAppData/mailFileImports.mts: the log of a mailbox connector's file import
 * (studio_app_mail_file_imports, DDL in ./schema.js). One row per file the import handled:
 * imported (with its row count) or skipped (with the problem code and message of
 * appStudio/mailboxFileImportRun.mts). Only the newest rows of a connector are kept; how many
 * is STUDIO_MAIL_IMPORT_LOG_KEEP (default 200, 0 = unlimited). The rows go with their app and
 * with their connector (./connectorSync.js).
 */

import { createRequire } from 'node:module';

import type { Queryable } from './actionRuns.mts';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

export const LOG_KEEP_DEFAULT = 200;
const NAME_MAX = 255;
const MESSAGE_MAX = 300;

/** What the import records about one file. */
export type FileImportEntry = {
    file: string;
    outcome: 'imported' | 'skipped';
    rows: number;
    code?: string | null;
    message?: string | null;
};

/** One logged file as the API shows it. */
export type FileImportLogRow = {
    id: string;
    file: string;
    outcome: 'imported' | 'skipped';
    rows: number;
    code: string | null;
    message: string | null;
    at: string | null;
};

/** The rows kept per connector; 0 means no limit. */
export function logKeep(): number {
    return envInt('STUDIO_MAIL_IMPORT_LOG_KEEP', LOG_KEEP_DEFAULT, { min: 0 });
}

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));

export function makeMailFileImportStore(db: Queryable, { ready = async () => {}, keep = logKeep }: { ready?: () => Promise<unknown>; keep?: () => number } = {}) {
    /** Append the entries of one run and drop what is past the newest `keep` rows of the connector. */
    async function record(appId: string, connectorId: string, ownerUserId: string, entries: FileImportEntry[]): Promise<void> {
        if (!entries.length) return;
        await ready();
        for (const e of entries) {
            await db.query(
                `INSERT INTO studio_app_mail_file_imports (app_id, connector_id, owner_user_id, file_name, outcome, rows_written, problem_code, problem_message)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [appId, connectorId, ownerUserId, String(e.file).slice(0, NAME_MAX), e.outcome === 'imported' ? 'imported' : 'skipped',
                    Math.max(0, Math.floor(e.rows) || 0), e.code ?? null, e.message ? String(e.message).slice(0, MESSAGE_MAX) : null],
            );
        }
        const limit = keep();
        if (limit > 0) {
            await db.query(
                `DELETE FROM studio_app_mail_file_imports
                  WHERE app_id = $1 AND connector_id = $2
                    AND id NOT IN (SELECT id FROM studio_app_mail_file_imports WHERE app_id = $1 AND connector_id = $2 ORDER BY id DESC LIMIT $3)`,
                [appId, connectorId, limit],
            );
        }
    }

    /** The newest entries of one connector, newest first. */
    async function list(appId: string, connectorId: string, limit: number): Promise<FileImportLogRow[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT id, file_name, outcome, rows_written, problem_code, problem_message, created_at
               FROM studio_app_mail_file_imports WHERE app_id = $1 AND connector_id = $2 ORDER BY id DESC LIMIT $3`,
            [appId, connectorId, Math.max(1, Math.floor(limit) || 1)],
        );
        return rows.map((r) => ({
            id: String(r.id),
            file: String(r.file_name),
            outcome: r.outcome === 'imported' ? 'imported' : 'skipped',
            rows: Number(r.rows_written) || 0,
            code: typeof r.problem_code === 'string' ? r.problem_code : null,
            message: typeof r.problem_message === 'string' ? r.problem_message : null,
            at: iso(r.created_at),
        }));
    }

    return { record, list };
}

export type MailFileImportStore = ReturnType<typeof makeMailFileImportStore>;

let singleton: MailFileImportStore | null = null;

/** The store over the app's database, created on first use (awaits the data store's init). */
export function mailFileImportStore(): MailFileImportStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeMailFileImportStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
