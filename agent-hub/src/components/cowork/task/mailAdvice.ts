/** Explain an AI verdict with the reads that preceded it. Never guess from model text or a step title. */
import type { CoworkRun } from '@/api/cowork.types';
import type { MailReadCounts, PlanRunTrace } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { mailSummary } from './traceModel';

export interface MailAdvice {
    title: string;
    detail: string;
}

function searchAdvice(search: MailReadCounts, read: MailReadCounts | undefined, t: TranslateFn): MailAdvice | undefined {
    if (!search.checked) return {
        title: t('cowork_task.trace.no_search', 'No folders checked'),
        detail: t('cowork_task.trace.pick_folders', 'Check which inboxes the folder selection passes to the search step.'),
    };
    if (!search.count) return {
        title: t('cowork_task.trace.empty_search', 'No messages found'),
        detail: t('cowork_task.trace.check_filters', 'The search returned no matches. Check the folders, time range and filters. An empty result can be normal.'),
    };
    if (!read) return;
    if (!read.checked) return {
        title: t('cowork_task.trace.unread_selection', 'Messages found, none read'),
        detail: t('cowork_task.trace.check_selection', 'Check the selection between the search and read steps, including the date filter.'),
    };
    return {
        title: t('cowork_task.trace.read_failed_ai', 'Bee read mail but the AI step failed'),
        detail: t('cowork_task.trace.check_handoff', 'Check which messages and fields reach the AI step.'),
    };
}

/** Only a single, unambiguous series of successful calls can establish that a search found nothing. */
function analyse(reads: MailReadCounts[], t: TranslateFn): MailAdvice | undefined {
    if (reads.some(m => m.reauth)) return {
        title: t('cowork_task.trace.mail_auth', 'Mail needs a new sign-in'),
        detail: t('cowork_task.trace.check_auth', 'Sign back in to the affected account in Nextcloud Mail, then run this assignment again.'),
    };
    if (reads.some(m => m.failed || m.skipped)) return {
        title: t('cowork_task.trace.mail_partial', 'Some mail checks were not completed'),
        detail: t('cowork_task.trace.check_partial', 'Review the flagged steps before relying on the result. Some messages may be missing.'),
    };
    const byKind = new Map(reads.map(m => [m.kind, m]));
    if (byKind.size !== reads.length) return;
    const accounts = byKind.get('accounts');
    const search = byKind.get('messages');
    const read = byKind.get('read');
    if (accounts?.checked && !accounts.count && !search?.checked && !read?.checked) return {
        title: t('cowork_task.trace.no_accounts', 'Nextcloud returned no mail accounts'),
        detail: t('cowork_task.trace.check_accounts', 'Check which Nextcloud account is connected and whether it has mailboxes.'),
    };
    if (!search || (!search.count && read?.checked)) return;
    return searchAdvice(search, read, t);
}

export function mailAdvice(run: Pick<CoworkRun, 'id' | 'outcome'> | null, trace: PlanRunTrace | undefined, t: TranslateFn) {
    if (run?.outcome?.kind !== 'ai_failed' || !trace?.recorded || !trace.done || trace.runId !== run.id) return;
    const issue = trace.steps.findIndex(step => step.id === run.outcome?.stepId);
    if (issue < 0) return;
    const reads = trace.steps.slice(0, issue).flatMap(step => step.mail && step.status === 'success' ? [step.mail] : []);
    const advice = analyse(reads, t);
    if (!advice) return;
    const incomplete = reads.find(r => r.reauth || r.failed || r.skipped);
    const relevant = incomplete ? [incomplete] : reads.filter(r => r.checked && (r.kind === 'accounts' || r.kind === 'messages'));
    return { ...advice, evidence: relevant.map(read => mailSummary(read, t)).join(' · ') };
}
