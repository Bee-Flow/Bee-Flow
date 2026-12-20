import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { canPreviewValues } from './retryPrompt';
import { retriedRunId, useRun, type RunRowData } from '@/api/queries/automation/runs';
import { useVersionPreviews, useVersionRetry, type Copy, type VersionComparison } from '@/api/queries/automation/versionRetry';
import { useBuilderConfirm } from '../BuilderConfirmContext';
import { SECONDARY_BTN } from '../settings/settingsUi';
import RunCompare from './RunCompare';

interface Props {
    automationId: string;
    runId: string;
    previews?: VersionComparison;
    error: unknown;
    onClose: () => void;
    onOpenRun: (id: string) => void;
}

function failureMessage(t: TranslateFn, issue: unknown) {
    const code = issue && typeof issue === 'object' && 'code' in issue ? issue.code : null;
    if (code === 'retry_same_version') return t('automation_control.compare_same', 'The failed run used the current live version.');
    if (code === 'retry_managed') return t('automation_control.compare_managed', 'This stage can only run the deployed version.');
    if (code === 'retry_snapshot_missing' || code === 'preview_trigger_changed') {
        return t('automation_control.compare_unavailable', 'The saved version or its trigger is no longer available for comparison.');
    }
    return t('automation_control.compare_failed', 'The versions could not be compared. Check the original run and your permissions.');
}

type RetryProps = Pick<Props, 'automationId' | 'runId' | 'onOpenRun'> & { previews: VersionComparison };

function RetryActions({ automationId, runId, previews, onOpenRun }: RetryProps) {
    const { t } = useTranslation();
    const ask = useBuilderConfirm();
    const retry = useVersionRetry(automationId, runId);
    const start = async (versionMode: Copy) => {
        const { version, actions } = previews[versionMode];
        const names = actions.map(a => a.label || a.tool || a.stepId).join(', ');
        const warning = t('automation_control.retry_warning', 'This can repeat messages and writes. The published version stays unchanged.');
        const accepted = await ask({
            title: t('automation_control.retry_title', 'Start version {n} with live connections?', { n: version }),
            description: names ? [warning, t('automation_control.retry_acts', 'Possible actions include {names}.', { names })].join(' ') : warning,
            confirmLabel: t('automation_control.retry_confirm', 'Start live run'),
            cancelLabel: t('automation_control.cancel', 'Cancel'),
            destructive: true,
        });
        if (accepted !== true) return;
        retry.mutate({ versionMode, review: previews.review }, {
            onSuccess: result => {
                const id = retriedRunId(result);
                if (id) onOpenRun(id);
            },
        });
    };
    const locked = !retry.isIdle;
    return (
        <div className="space-y-2 border-y border-[var(--border-default)] py-3">
            <p>{t('automation_control.compare_hint', 'A uses the original version. B uses the current live version. Both previews use recorded input and simulate writes. A live retry starts from the beginning with current permissions and settings.')}</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" className={SECONDARY_BTN} disabled={locked} onClick={() => void start('original')}>
                    {t('automation_control.retry_original', 'Run original v{n}', { n: previews.original.version })}
                </button>
                <button type="button" className={SECONDARY_BTN} disabled={locked} onClick={() => void start('current')}>
                    {t('automation_control.retry_current', 'Run live v{n}', { n: previews.current.version })}
                </button>
            </div>
            {retry.isError && <p role="alert" className="text-[var(--error)]">{t('automation_control.retry_invalid', 'The version, checks or access changed. Open the comparison again before starting.')}</p>}
        </div>
    );
}

function VersionRetry({ automationId, runId, previews, error, onClose, onOpenRun }: Props) {
    const { t } = useTranslation();
    const left = useRun(previews?.review.original ?? null, !!previews, true);
    const right = useRun(previews?.review.current ?? null, !!previews, true);
    const issue = error || left.error || right.error;
    const finished = [left.data, right.data].every(run => run && ['success', 'error'].includes(run.status || ''));
    const aborted = [left.data, right.data].some(run => run?.status === 'cancelled' || run?.dataHidden);
    if (!previews || !finished || issue || aborted) {
        return (
            <div className="flex flex-col items-start gap-3 p-5 text-sm">
                <button type="button" onClick={onClose} className={SECONDARY_BTN}>{t('automation_control.back_run', 'Back to run')}</button>
                {issue || aborted
                    ? <p role="alert">{failureMessage(t, issue)}</p>
                    : <p role="status">{t('automation_control.comparing', 'Testing both versions with the saved input. Writes are simulated.')}</p>}
            </div>
        );
    }
    return (
        <RunCompare
            runId={previews.review.original}
            otherRunId={previews.review.current}
            onClose={onClose}
            retryActions={<RetryActions automationId={automationId} runId={runId} previews={previews} onOpenRun={onOpenRun} />}
        />
    );
}

export function useVersionOffer(automationId: string, run: RunRowData, hidden: boolean, onOpenRun: Props['onOpenRun'], liveVersion?: number | null) {
    const review = useVersionPreviews(automationId);
    const eligible = !hidden && run.status === 'error' && !run.isTest && run.canStart !== false
        && !!run.version && !!liveVersion && liveVersion !== run.version && canPreviewValues(run);
    const open = eligible ? () => review.mutate(run.id) : undefined;
    const active = eligible && review.variables === run.id && !review.isIdle;
    const content = active ? (
        <VersionRetry automationId={automationId} runId={run.id} previews={review.data}
            error={review.error} onOpenRun={onOpenRun} onClose={review.reset} />
    ) : null;
    return { open, content, hidden };
}
