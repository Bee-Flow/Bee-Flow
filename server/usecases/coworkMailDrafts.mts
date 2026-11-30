/**
 * The drafts overview of a Cowork item that starts on a mail: what its runs left in the mailbox, and what people did
 * with each draft (core/cowork/mailDrafts.mts). Subjects, times, links and counts; never the mail or the draft text.
 *
 * Statuses are asked of Microsoft Graph with the owner's own connection, at most MAX_CHECKS drafts per request and each
 * at most once per RECHECK_MS: the overview stays quick, and a person who opens it twice does not ask twice. A draft
 * whose fate is known (sent or gone) is never asked again. A Gmail draft keeps its stored status.
 */

import { createRequire } from 'node:module';
import type { MailDraftRecord } from '../core/cowork/mailDrafts.mts';
import { parseMailDraft, outlookDraftStatus, draftTotals } from '../core/cowork/mailDrafts.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../telemetry/log.js') as { warn: (...a: unknown[]) => void };

export const MAX_CHECKS = 20;
export const RECHECK_MS = 10 * 60 * 1000;

type Run = { runId: string; startedAt: string | null; subject: string | null; threadId: string | null; draft: string };
type Get = (path: string, opts?: { headers?: Record<string, string> }) => Promise<Record<string, unknown>>;

export type Deps = {
    listRuns: (scheduleId: string) => Promise<Run[]>;
    save: (scheduleId: string, runId: string, record: MailDraftRecord) => Promise<void>;
    /** A Graph GET with the user's Microsoft connection, or null when there is none. */
    graph: (userId: string) => Promise<Get | null>;
    now: () => number;
};

function defaultDeps(): Deps {
    const store = nodeRequire('../stores/coworkStore.js') as {
        listMailDraftRuns: (id: string) => Promise<Run[]>;
        saveMailDraft: (id: string, runId: string, r: unknown) => Promise<void>;
    };
    return {
        listRuns: (id) => store.listMailDraftRuns(id),
        save: (id, runId, r) => store.saveMailDraft(id, runId, r),
        graph: async (userId) => {
            const auth = nodeRequire('../auth/automationAuth.js') as { getProviderAuth: (u: string, p: string) => Promise<Record<string, unknown> | null> };
            const cred = await auth.getProviderAuth(userId, 'microsoft');
            if (!cred?.accessToken) return null;
            const { graphFetchFromTokens } = nodeRequire('../utils/emailProviderClients.js') as {
                graphFetchFromTokens: (t: unknown, r: () => void, path: string, opts?: unknown) => Promise<Record<string, unknown>>;
            };
            const tokens = { accessToken: cred.accessToken, refreshToken: cred.refreshToken, scope: cred.scope };
            return (path, opts) => graphFetchFromTokens(tokens, () => undefined, path, opts || {});
        },
        now: () => Date.now(),
    };
}

/** One row of the overview. */
export type DraftRow = {
    runId: string; startedAt: string | null; subject: string | null;
    webLink: string | null; inThread: boolean; unverified: string[]; status: MailDraftRecord['status'];
};

function needsCheck(r: MailDraftRecord, now: number): boolean {
    if (r.provider !== 'outlook' || r.status !== 'waiting') return false;
    return !r.checkedAt || now - (Date.parse(r.checkedAt) || 0) >= RECHECK_MS;
}

/** The overview of one item (its owner was checked by the route). */
export async function mailDraftOverview(scheduleId: string, userId: string, deps: Deps = defaultDeps()) {
    const runs = await deps.listRuns(scheduleId);
    const now = deps.now();
    let get: Get | null | undefined;
    let checks = 0;
    const rows: DraftRow[] = [];
    for (const run of runs) {
        let record = parseMailDraft(run.draft);
        if (!record) continue;
        if (checks < MAX_CHECKS && needsCheck(record, now)) {
            checks++;
            if (get === undefined) get = await deps.graph(userId).catch(() => null);
            if (get) {
                try {
                    const status = await outlookDraftStatus(get, record, run.threadId, run.startedAt || new Date(0).toISOString());
                    record = { ...record, status, checkedAt: new Date(now).toISOString() };
                    await deps.save(scheduleId, run.runId, record);
                } catch (e) {
                    log.warn(`[CoworkMailDrafts] could not check a draft of run ${run.runId}: ${(e as Error).message}`);
                }
            }
        }
        rows.push({
            runId: run.runId, startedAt: run.startedAt, subject: run.subject,
            webLink: record.webLink, inThread: record.inThread, unverified: record.unverified, status: record.status,
        });
    }
    return { drafts: rows, totals: draftTotals(rows) };
}
