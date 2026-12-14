/** A recorded tool call can succeed while the work it was asked for failed. Use the run's
 * structured outcome for older traces too. Never search an error string or a translated title. */
import type { CoworkRun } from '@/api/cowork.types';
import type { MailReadCounts, PlanTryStep } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { formatDuration } from '../coworkFormat';
import { runFailed } from './coworkRunModel';

type Evidence = Pick<CoworkRun, 'status' | 'outcome' | 'failure'>;
type Step = Pick<PlanTryStep, 'id' | 'status'>;

export function problemStepId(run: Evidence | null, steps: readonly Step[]): string | undefined {
    if (!run || !runFailed(run)) return undefined;
    const id = run.outcome?.stepId ?? run.failure?.stepId;
    if (id && steps.some(step => step.id === id)) return id;
    return steps.find(step => step.status === 'failed' || step.status === 'error')?.id;
}

export type TraceState = 'done' | 'failed' | 'incomplete' | 'partial' | 'skipped' | 'missed' | 'live' | 'pending' | 'waiting' | 'stopped' | 'unknown';
const STATES: Readonly<Record<string, TraceState>> = {
    success: 'done', failed: 'failed', error: 'failed', running: 'live', pending: 'pending', queued: 'pending',
    not_reached: 'missed', skipped: 'skipped', cancelled: 'stopped', stopped: 'stopped', waiting: 'waiting', awaiting_approval: 'waiting',
};

export function traceState(step: PlanTryStep, run?: Evidence, problem?: string): TraceState {
    if (step.id === problem) return run?.outcome?.kind === 'incomplete' ? 'incomplete' : 'failed';
    if (step.error) return 'failed';
    if (step.mail?.failed || step.mail?.skipped || step.mail?.reauth) return 'partial';
    if (step.mail?.checked === 0) return 'skipped';
    return STATES[step.status] ?? 'unknown';
}

export function traceLabel(state: TraceState, t: TranslateFn): string {
    switch (state) {
        case 'done': return t('cowork_task.trace.done', 'Done');
        case 'failed': return t('cowork_task.trace.failed', 'Failed');
        case 'partial': return t('cowork_task.trace.partial', 'Check needed');
        case 'incomplete': return t('cowork_task.trace.incomplete', 'Missing input');
        case 'missed': return t('cowork_task.trace.skipped', 'Not reached');
        case 'skipped': return t('cowork_task.trace.omitted', 'Skipped');
        case 'live': return t('cowork_task.orb.active', 'In progress');
        case 'pending': return t('cowork_task.trace.pending', 'Pending');
        case 'waiting': return t('cowork_task.trace.waiting', 'Waiting');
        case 'stopped': return t('cowork_home.status.stopped', 'Stopped');
        default: return t('cowork_task.trace.unknown', 'Unknown');
    }
}

export function elapsed(ms: number | null | undefined): string {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    return ms < 59500 ? `${Math.round(ms / 1000)} s` : formatDuration(ms);
}

function totals({ kind, checked, count }: MailReadCounts, t: TranslateFn): string {
    switch (kind) {
        case 'accounts': return t('cowork_task.trace.accounts', 'Accounts found: {count}', { count });
        case 'mailboxes': return t('cowork_task.trace.folders', 'Folders found: {count}', { count });
        case 'messages': return checked
            ? t('cowork_task.trace.matches', 'Folders checked: {checked} · Messages found: {count}', { checked, count })
            : t('cowork_task.trace.no_search', 'No folders checked');
        case 'read': return t('cowork_task.trace.read', 'Messages read: {count}', { count });
    }
}

export function mailSummary(mail: MailReadCounts, t: TranslateFn): string {
    const parts = [totals(mail, t)];
    if (mail.reauth) parts.push(t('cowork_task.trace.reauth', 'Accounts requiring sign-in: {count}', { count: mail.reauth }));
    if (mail.failed) parts.push(t('cowork_task.trace.errors', 'Failed checks: {count}', { count: mail.failed }));
    if (mail.skipped) parts.push(t('cowork_task.trace.not_checked', 'Not checked: {count}', { count: mail.skipped }));
    return parts.join(' · ');
}
