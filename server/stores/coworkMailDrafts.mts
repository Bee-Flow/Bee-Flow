/**
 * The drafts mail runs left, on `cowork_runs.mail_draft_json` (core/cowork/mailDrafts.mts says what a record holds).
 * Keyed on the schedule: who may read an item's drafts is the route's question (the item's owner).
 */

import { createRequire } from 'node:module';
import { openRows } from './cowork/coworkSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Db = {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
};

/** One run with a draft: what the overview shows and what a status check needs. Never the mail text. */
export type MailDraftRun = {
    runId: string;
    startedAt: string | null;
    subject: string | null;
    threadId: string | null;
    draft: string;
};

/** How many runs the overview lists. */
export const MAX_LISTED = 100;

export function makeCoworkMailDrafts({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    /** The newest runs of one item that saved a draft, newest first. */
    async function listMailDraftRuns(scheduleId: string, limit = MAX_LISTED): Promise<MailDraftRun[]> {
        await ready();
        const rows = await db.getAll(
            `SELECT id, started_at, mail_subject, run_context_json, mail_draft_json FROM cowork_runs
              WHERE schedule_id = $1 AND mail_draft_json IS NOT NULL
              ORDER BY started_at DESC LIMIT $2`,
            [scheduleId, Math.max(1, Math.min(limit, MAX_LISTED))],
        );
        return (await openRows('run', rows)).map((r) => {
            let threadId: string | null = null;
            try {
                const ctx = JSON.parse(String(r.run_context_json || 'null')) as { mail?: { threadId?: unknown } } | null;
                threadId = typeof ctx?.mail?.threadId === 'string' ? ctx.mail.threadId : null;
            } catch { threadId = null; }
            return {
                runId: String(r.id),
                startedAt: r.started_at ? new Date(String(r.started_at)).toISOString() : null,
                subject: typeof r.mail_subject === 'string' ? r.mail_subject : null,
                threadId,
                draft: String(r.mail_draft_json),
            };
        });
    }

    /** Store a checked record on its run (of this item only). */
    async function saveMailDraft(scheduleId: string, runId: string, record: unknown): Promise<void> {
        await ready();
        await db.run('UPDATE cowork_runs SET mail_draft_json = $1 WHERE id = $2 AND schedule_id = $3', [JSON.stringify(record), runId, scheduleId]);
    }

    return { listMailDraftRuns, saveMailDraft };
}
