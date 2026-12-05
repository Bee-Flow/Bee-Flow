/**
 * A mail task's drafts (GET /api/cowork/:id/mail-drafts) and a try with an example mail (POST
 * /api/cowork/:id/mail-drafts/try, 202 with the run's id): the agent writes the draft it would save as a run of the
 * task, and nothing goes to the mailbox (server routes/coworkReviewRoutes.js).
 */

import { api } from '@/core/api/client';
import { field, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import { DRAFT_STATUSES, type MailDraftOverview, type MailDraftRow } from '../model/mailDrafts';

const path = (id: string) => `/api/cowork/${encodeURIComponent(id)}/mail-drafts`;

const readRows: (raw: unknown) => MailDraftRow[] = shapeListOf({
    runId: field.str(''),
    startedAt: field.strOrNull,
    subject: field.strOrNull,
    webLink: field.strOrNull,
    inThread: field.bool(false),
    unverified: field.strArray,
    status: field.oneOf(DRAFT_STATUSES, 'waiting'),
});

const readTotals = shapeOf({
    drafts: field.num(0),
    waiting: field.num(0),
    sentUnchanged: field.num(0),
    sentEdited: field.num(0),
    gone: field.num(0),
    withFiguresToCheck: field.num(0),
});

export function readOverview(raw: unknown): MailDraftOverview {
    return { drafts: readRows(pick(raw, 'drafts')).filter((r) => r.runId), totals: readTotals(pick(raw, 'totals')) };
}

export async function getMailDrafts(id: string, signal?: AbortSignal): Promise<MailDraftOverview> {
    return readOverview(await api.get<unknown>(path(id), { signal }));
}

export async function tryMailDraft(id: string, mail: { subject: string; body: string }): Promise<{ runId: string }> {
    const answer = await api.post<unknown>(`${path(id)}/try`, { subject: mail.subject.trim(), body: mail.body.trim() });
    return { runId: field.str('')(pick(answer, 'runId')) };
}
