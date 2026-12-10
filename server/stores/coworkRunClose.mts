/**
 * Closing one Cowork history row, and saying on its item how it ended (next to stores/coworkStore.js, whose markCompleted
 * / markError call this), in one transaction.
 *
 * A run that names its row and finds it closed (its server was silent too long and the run was closed as interrupted,
 * ./coworkRunLive.mts) changes nothing any more: the item may be running again. An item says 'running' as long as
 * another run of it is open.
 *
 * The row closed is the one the run names (`runId`: an agent run and a follow-up know their own row), else the newest
 * open row of the schedule. Naming it matters as soon as two runs of one item overlap (a follow-up while a mail run
 * is busy): the newest open row is then another run's.
 *
 * Without a name and with nothing open (a store that kept no row) the item still says how it went: losing a history
 * row must never fail the work.
 *
 * Two runs of one item may end at the same moment, or one end while another opens: the item's status is written under
 * the item's lock and from what the runs are at that moment, so it never stays 'running' with no run open, nor stops
 * saying so while one is.
 *
 * What the run says (its answer, review, activity and context) and how the item says it ended are sealed under the
 * owner's key (./cowork/coworkSeal.mts) before the transaction, bound to the row they land on: so the row a run without
 * a name closes is picked first, and only that row is closed.
 */

import { createRequire } from 'node:module';
import { ownerOf, sealColumn } from './cowork/coworkSeal.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Query = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }> };
type Db = { withTransaction: <T>(fn: (client: Query) => Promise<T>) => Promise<T>; getOne: (sql: string, params?: unknown[]) => Promise<Row | null> };

const { deriveProducedOutput } = nodeRequire('./coworkRows.js') as { deriveProducedOutput: (result: unknown) => boolean };

/** What a run adds to its row when it closes (all optional). */
export type RunClose = {
    runId?: string | null;
    review?: { reason: string; question?: string | null; summary?: string | null } | null;
    activity?: unknown;
    conversationId?: string | null;
    runContext?: unknown;
    mailSubject?: string | null;
    /** The draft a mail run saved (core/cowork/mailDrafts.mts MailDraftRecord). */
    mailDraft?: Record<string, unknown> | null;
    /** A plan run that waits for its owner's decision: closed as 'waiting', and closed for good when the decision is made. */
    waiting?: boolean;
    /**
     * How the run really ended (core/cowork/runOutcome.mts OutcomeFacts): kept on the row as facts; an 'incomplete'
     * one closes the run as 'incomplete' (stores/coworkStore.js markCompleted).
     */
    outcome?: { kind: string; [key: string]: unknown } | null;
};

export type CloseOpts = RunClose & { status: string; result?: unknown; error?: unknown; producedOutput?: boolean };
/** What the item says of the run. */
export interface ItemEnd { lastStatus: string; lastResult: unknown }
type Sealed = string | null | undefined;
interface SealedClose { result: Sealed; activity: Sealed; runContext: Sealed; reason: Sealed; question: Sealed; summary: Sealed; lastResult: Sealed }

const jsonOrNull = (v: unknown): string | null => (v && typeof v === 'object' ? JSON.stringify(v) : null);

const LOCK_ITEM = 'SELECT id FROM cowork_schedules WHERE id = $1 FOR UPDATE';

const ITEM_END = `UPDATE cowork_schedules
     SET last_status = CASE WHEN EXISTS (SELECT 1 FROM cowork_runs r WHERE r.schedule_id = $3 AND r.finished_at IS NULL) THEN 'running' ELSE $1 END,
         last_result = $2,
         last_run_at = NOW(),
         run_count = run_count + 1
     WHERE id = $3`;

export function makeRunClose({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    async function openRunRow(q: Query, scheduleId: string, runId: string | null): Promise<Row | null> {
        if (!runId) return null;
        const found = await q.query('SELECT id FROM cowork_runs WHERE id = $1 AND schedule_id = $2 AND finished_at IS NULL FOR UPDATE', [runId, scheduleId]);
        return found.rows[0] ?? null;
    }

    /** The row this close names, else the newest open one of the item: read before the seal, locked in the transaction. */
    async function rowToClose(scheduleId: string, runId: string | null | undefined): Promise<string | null> {
        if (runId) return runId;
        const newest = await db.getOne('SELECT id FROM cowork_runs WHERE schedule_id = $1 AND finished_at IS NULL ORDER BY started_at DESC LIMIT 1', [scheduleId]);
        return newest ? String(newest.id) : null;
    }

    /** The values the close writes, sealed for the run's row and the item. */
    async function sealedValues(scheduleId: string, owner: string, runId: string | null, item: ItemEnd, o: CloseOpts): Promise<SealedClose> {
        const run = (column: string, value: unknown) => (runId ? sealColumn('run', runId, owner, column, value ?? null) : Promise.resolve(null));
        return {
            result: await run('result', o.result), activity: await run('activity_json', jsonOrNull(o.activity)),
            runContext: await run('run_context_json', jsonOrNull(o.runContext)),
            reason: await run('review_reason', o.review?.reason || null), question: await run('review_question', o.review?.question || null),
            summary: await run('review_summary', o.review?.summary || null),
            lastResult: await sealColumn('item', scheduleId, owner, 'last_result', item.lastResult ?? null),
        };
    }

    async function closeRow(q: Query, runId: string, o: CloseOpts, v: SealedClose): Promise<void> {
        // CW-13: the "was there anything to report" judgement falls HERE, once, and is
        // stored. An explicit value from the caller wins; otherwise deriveProducedOutput
        // infers it from what has been stored.
        const produced = typeof o.producedOutput === 'boolean' ? o.producedOutput : deriveProducedOutput(o.result);
        await q.query(
            `UPDATE cowork_runs
             SET status = $1,
                 result = $2,
                 error = $3,
                 produced_output = $4,
                 finished_at = NOW(),
                 duration_ms = GREATEST(0, EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::int,
                 conversation_id = COALESCE($6, conversation_id),
                 activity_json = COALESCE($7, activity_json),
                 run_context_json = COALESCE($8, run_context_json),
                 mail_subject = COALESCE($9, mail_subject),
                 review_reason = $10,
                 review_question = $11,
                 review_summary = $12,
                 outcome_json = COALESCE($13, outcome_json),
                 mail_draft_json = COALESCE($14, mail_draft_json)
             WHERE id = $5`,
            [o.status, v.result, o.error ?? null, produced, runId,
                o.conversationId || null, v.activity, v.runContext, o.mailSubject || null,
                v.reason, v.question, v.summary, jsonOrNull(o.outcome),
                jsonOrNull(o.mailDraft)],
        );
    }

    /** Close the run and say on its item how it ended. Answers false when the run was closed before: nothing is written. */
    async function closeRun(scheduleId: string, item: ItemEnd, o: CloseOpts): Promise<boolean> {
        await ready();
        const owner = await ownerOf('item', scheduleId, db.getOne);
        if (!owner) return false;
        const runId = await rowToClose(scheduleId, o.runId);
        const sealed = await sealedValues(scheduleId, owner, runId, item, o);
        return db.withTransaction(async (client) => {
            const open = await openRunRow(client, scheduleId, runId);
            if (!open && o.runId) return false;
            if (open) await closeRow(client, String(open.id), o, sealed);
            // The item's lock in a statement of its own, so ITEM_END reads the runs as they are once it holds it: a run
            // of the item that closed or opened meanwhile is seen. Inside ITEM_END the wait would leave its read of
            // cowork_runs as it was before the wait. Runs first, item second, like every other writer.
            await client.query(LOCK_ITEM, [scheduleId]);
            await client.query(ITEM_END, [item.lastStatus, sealed.lastResult, scheduleId]);
            return true;
        });
    }

    return { closeRun };
}
