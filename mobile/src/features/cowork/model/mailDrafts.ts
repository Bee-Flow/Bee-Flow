/**
 * The drafts a task that starts on a mail left in the mailbox, and what became of them (server
 * usecases/coworkMailDrafts.mts). Only the subject is shown: the text stays in the mailbox. Figures the draft names
 * that the mail does not hold are listed to check, because a person sends the draft under their own name. Ports of the
 * web's statusWords and totalsLine (agent-hub components/cowork/task/CoworkTaskDrafts.tsx), pinned by
 * mailDrafts.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';

import type { CoworkSchedule } from './types';

export const DRAFT_STATUSES = ['waiting', 'sent_unchanged', 'sent_edited', 'gone'] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export interface MailDraftRow {
    runId: string;
    startedAt: string | null;
    subject: string | null;
    webLink: string | null;
    inThread: boolean;
    unverified: string[];
    status: DraftStatus;
}

export interface MailDraftTotals {
    drafts: number;
    waiting: number;
    sentUnchanged: number;
    sentEdited: number;
    gone: number;
    withFiguresToCheck: number;
}

export interface MailDraftOverview {
    drafts: MailDraftRow[];
    totals: MailDraftTotals;
}

/** A task that starts on a mail: only those leave drafts (the web's isMailTriggerItem). */
export function isMailTask(schedule: Pick<CoworkSchedule, 'triggerKind' | 'trigger'>): boolean {
    return schedule.triggerKind === 'app_event' && !!schedule.trigger;
}

export function statusWords(status: DraftStatus, t: TranslateFn): string {
    if (status === 'sent_unchanged') return t('cowork_task.drafts.sent_unchanged', 'Sent as written');
    if (status === 'sent_edited') return t('cowork_task.drafts.sent_edited', 'Sent after changes');
    if (status === 'gone') return t('cowork_task.drafts.gone', 'No longer in Drafts');
    return t('cowork_task.drafts.waiting', 'In Drafts');
}

/** "12 drafts · 7 sent as written · 3 sent after changes · 1 no longer in Drafts · 1 in Drafts", leaving out the zeros. */
export function totalsLine(totals: MailDraftTotals, t: TranslateFn): string {
    const parts = [t('cowork_task.drafts.count', '{count} drafts', { count: totals.drafts })];
    if (totals.sentUnchanged) parts.push(t('cowork_task.drafts.count_unchanged', '{count} sent as written', { count: totals.sentUnchanged }));
    if (totals.sentEdited) parts.push(t('cowork_task.drafts.count_edited', '{count} sent after changes', { count: totals.sentEdited }));
    if (totals.gone) parts.push(t('cowork_task.drafts.count_gone', '{count} no longer in Drafts', { count: totals.gone }));
    if (totals.waiting) parts.push(t('cowork_task.drafts.count_waiting', '{count} in Drafts', { count: totals.waiting }));
    return parts.join(' · ');
}

/** Only an https link to the draft is opened; anything else stays a plain row. */
export function draftLink(row: Pick<MailDraftRow, 'status' | 'webLink'>): string | null {
    return row.status === 'waiting' && row.webLink && row.webLink.startsWith('https://') ? row.webLink : null;
}
