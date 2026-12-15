import useNow from '@/hooks/useNow';
import { useState } from 'react';
import { Ban, CheckCircle2, Hourglass, Loader2, X, XCircle } from 'lucide-react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { cancelJob, resumeJob } from '@/api/actionHttp';
import type { AiActivity } from '@/api/actionHttp';
import type { ActionEntry, ActionState } from './actionRunner/core';
import { approvalWaitLine } from './approvalWaitLine';

type Translate = ReturnType<typeof useTranslation>['t'];

/** POST the cancel of one job; false when the server did not take it. */
async function requestCancel(appId: string, jobId: string): Promise<boolean> {
    try {
        return (await cancelJob(appId, jobId)).ok;
    } catch {
        return false;
    }
}

/** The line of a job on hold: what it waits for, or until when. */
function waitingLine(entry: ActionEntry, waiting: NonNullable<ActionEntry['waiting']>, t: Translate, locale: string): string {
    if (waiting.kind === 'checkpoint') return t('studio_apps_runtime.background.checkpoint', 'The server stopped after saving a step. You can continue here.');
    if (waiting.kind === 'checkpoint_review') return t('studio_apps_runtime.background.checkpoint_review', 'The server stopped during a step. Check its result before starting again.');
    if (waiting.kind === 'approval') return approvalWaitLine(entry.progress?.waitingFor, t) ?? t('studio_apps_durable.tray.waiting_approval', 'Waiting for an approval');
    const at = waiting.wakeAt ? new Date(waiting.wakeAt) : null;
    if (at && !Number.isNaN(at.getTime()) && !waiting.kind) {
        return t('studio_apps_durable.tray.waiting_until', 'Waiting until {time}', { time: at.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) });
    }
    return t('studio_apps_durable.tray.waiting_open', 'Waiting to be continued');
}

/** What a running AI step does: searching a table, or writing its answer. */
function activityLine(activity: AiActivity, t: Translate): string {
    if (activity.kind === 'answer') return t('studio_ai_activity.answering', 'Writing the answer…');
    return activity.words
        ? t('studio_ai_activity.searching', 'Searching {table}: {words}', { table: activity.table, words: activity.words })
        : t('studio_ai_activity.searching_table', 'Searching {table}…', { table: activity.table });
}

/** The line a running job shows: its progress text, the AI step's activity, the loop position, a budget wait, or the step count. */
function progressLine(entry: ActionEntry, t: Translate): string {
    const p = entry.progress;
    if (p?.waiting === 'budget') return t('studio_apps_runtime.background.waiting_budget', 'Waiting for the AI budget…');
    if (p?.message) return p.message;
    if (p?.activity) return activityLine(p.activity, t);
    if (p?.loop) return t('studio_apps_runtime.background.item_of', 'Item {i} of {n}', { i: p.loop.index + 1, n: p.loop.count });
    if (p && p.executed > 0) return t('studio_apps_runtime.background.step_n', 'Step {n}', { n: p.executed });
    return t('studio_apps_runtime.background.starting', 'Starting…');
}

/** The text of a job's row. */
function rowText(entry: ActionEntry, stopping: boolean, t: Translate, locale: string): string {
    if (entry.status === 'error') return entry.error || t('studio_apps_runtime.actions.failed', 'The action failed.');
    if (entry.cancelled) return t('studio_apps_durable.tray.cancelled', 'Cancelled');
    if (entry.status !== 'running') return t('studio_apps_runtime.background.finished', 'Finished');
    if (stopping) return t('studio_apps_durable.tray.cancelling', 'Stopping…');
    return entry.waiting ? waitingLine(entry, entry.waiting, t, locale) : progressLine(entry, t);
}

function RowIcon({ entry }: { entry: ActionEntry }) {
    if (entry.status === 'error') return <XCircle className="w-4 h-4 mt-0.5 shrink-0 [color:var(--error)]" aria-hidden="true" />;
    if (entry.cancelled) return <Ban className="w-4 h-4 mt-0.5 shrink-0 opacity-70" aria-hidden="true" />;
    if (entry.status !== 'running') return <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 [color:var(--app-primary)]" aria-hidden="true" />;
    if (entry.waiting) return <Hourglass className="w-4 h-4 mt-0.5 shrink-0 [color:var(--app-primary)]" aria-hidden="true" />;
    return <Loader2 className="w-4 h-4 mt-0.5 shrink-0 animate-spin [color:var(--app-primary)]" aria-hidden="true" />;
}

function BudgetWait({ until, t }: { until: number; t: Translate }) {
    const now = useNow(1000);
    const seconds = Math.max(0, Math.ceil((until - now) / 1000));
    return seconds > 0
        ? t('studio_apps_runtime.background.retry_in', 'Rate limit reached. Continuing in {seconds} s.', { seconds })
        : t('studio_apps_runtime.background.retrying', 'Continuing the interrupted step…');
}

type SendResume = (appId: string, jobId: string) => Promise<{ ok: boolean }>;

function ResumeButton({ onResume, t }: { onResume: () => ReturnType<SendResume>; t: Translate }) {
    const [busy, setBusy] = useState(false);
    const resume = async () => {
        setBusy(true);
        const accepted = await onResume().then((r) => r.ok, () => false);
        if (!accepted) {
            setBusy(false);
            toast.error(t('studio_apps_runtime.background.resume_failed', 'Could not resume this step. Refresh to see the current status.'));
        }
    };
    return (
        <button type="button" disabled={busy} onClick={() => { void resume(); }} className="shrink-0 text-xs font-medium underline">
            {busy ? t('studio_apps_runtime.background.resuming', 'Resuming…') : t('studio_apps_runtime.background.resume', 'Resume')}
        </button>
    );
}

function Row({ entry, onDismiss, onCancel, onResume, t, locale }: { entry: ActionEntry; onResume?: () => ReturnType<SendResume>; onDismiss: () => void; onCancel: (() => Promise<boolean>) | null; t: Translate; locale: string }) {
    const running = entry.status === 'running';
    const [stopping, setStopping] = useState(false);
    const active = running && !stopping;
    const cancel = async () => {
        if (!onCancel) return;
        setStopping(true);
        if (!(await onCancel())) setStopping(false);
    };
    return (
        <li className="flex items-start gap-2 px-3 py-2 text-sm" data-background-job={entry.jobId} data-status={entry.status} data-on-hold={entry.waiting ? 'true' : undefined}>
            <RowIcon entry={entry} />
            <span className="flex-1 min-w-0 break-words">{active && entry.progress?.retryAt
                ? <BudgetWait until={entry.progress.retryAt} t={t} />
                : rowText(entry, running && stopping, t, locale)}</span>
            {active && entry.waiting?.kind === 'checkpoint' && onResume && <ResumeButton onResume={onResume} t={t} />}
            {active && onCancel && (
                <button type="button" onClick={() => { void cancel(); }} className="shrink-0 text-xs underline opacity-80 hover:opacity-100">
                    {t('studio_apps_durable.tray.cancel', 'Cancel')}
                </button>
            )}
            {!running && (
                <button type="button" onClick={onDismiss} aria-label={t('studio_apps_runtime.background.dismiss', 'Dismiss')} className="shrink-0 opacity-70 hover:opacity-100">
                    <X className="w-4 h-4" aria-hidden="true" />
                </button>
            )}
        </li>
    );
}

/**
 * The background jobs of this run surface: running ones with their progress, finished ones
 * until dismissed. Reads the runner's actionState (entries that carry a jobId); renders
 * nothing when there are none. With an `appId` a job that runs or is on hold can be cancelled
 * (the server stops it before its next step); the runner's poll then shows how it ended.
 * `sendCancel` is the request (injectable for tests): it answers whether the server took it.
 */
export default function BackgroundRunTray({ actionState, appId = null, sendCancel = requestCancel, sendResume = resumeJob }: {
    actionState: ActionState; appId?: string | null; sendResume?: SendResume; sendCancel?: (appId: string, jobId: string) => Promise<boolean>;
}) {
    const { t, locale } = useTranslation();
    const cancel = async (jobId: string): Promise<boolean> => {
        if (appId && await sendCancel(appId, jobId)) return true;
        toast.error(t('studio_apps_durable.tray.cancel_failed', 'The run could not be cancelled. Try again.'));
        return false;
    };
    const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
    const entries = Object.values(actionState).filter((e): e is ActionEntry & { jobId: string } => !!e && typeof e.jobId === 'string' && !dismissed.has(e.jobId));
    const foreground = Object.entries(actionState).filter(([, e]) => e?.status === 'running' && !e.jobId && e.progress?.waiting === 'budget');
    if (!entries.length && !foreground.length) return null;
    return (
        <div
            role="status"
            aria-live="polite"
            data-background-run-tray="true"
            className="fixed bottom-4 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] border shadow-lg [border-color:var(--border-default)] [background:var(--bg-primary)] [color:var(--text-primary)] [border-radius:var(--app-radius)]"
        >
            <div className="px-3 pt-2 text-xs font-medium opacity-70">{entries.length ? t('studio_apps_runtime.background.title', 'Running in the background')
                : t('studio_apps_runtime.background.keep_open', 'Keep this page open')}</div>
            <ul>
                {foreground.map(([key, entry]) => (
                    <Row key={key} entry={entry} t={t} locale={locale} onCancel={null} onDismiss={() => undefined} />
                ))}
                {entries.map((entry) => (
                    <Row key={entry.jobId} entry={entry} t={t} locale={locale}
                        onResume={appId ? () => sendResume(appId, entry.jobId) : undefined} onCancel={appId ? () => cancel(entry.jobId) : null} onDismiss={() => setDismissed((prev) => new Set([...prev, entry.jobId]))} />
                ))}
            </ul>
        </div>
    );
}
