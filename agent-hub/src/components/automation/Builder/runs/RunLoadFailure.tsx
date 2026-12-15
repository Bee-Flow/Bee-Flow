import { FileQuestion, LockKeyhole, RefreshCw } from 'lucide-react';
import { RunsRequestError } from '@/api/queries/automation/runs';
import { useTranslation } from '@/hooks/useTranslation';

export default function RunLoadFailure({ issue, onRetry, onBack }: {
    issue: Error | 'different';
    onRetry: () => void;
    onBack?: () => void;
}) {
    const { t } = useTranslation();
    const status = issue instanceof RunsRequestError ? issue.status : null;
    const denied = status === 401 || status === 403;
    const Icon = denied ? LockKeyhole : FileQuestion;
    const label = denied ? t('automation_canvas.run_denied', 'You don’t have access to these run details.')
        : status === 404 || issue === 'different' ? t('automation_canvas.run_gone', 'This run is unavailable for this automation.')
        : t('automation_canvas.load_run_failed', 'The run details could not be loaded.');
    return (
        <div className="flex flex-col items-center gap-3 p-8 text-center text-sm text-[var(--text-secondary)]">
            <Icon size={22} />
            <p role="alert">{label}</p>
            <div className="flex gap-2">
                {onBack && <button type="button" onClick={onBack} className="@[960px]/runs:hidden px-3 py-1.5 rounded-lg border border-[var(--border-default)]">{t('runs.tab.back', 'Back to the runs')}</button>}
                {issue !== 'different' && <button type="button" onClick={onRetry} className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-1.5 hover:bg-[var(--bg-secondary)]">
                    <RefreshCw size={14} />{t('runs.tab.load_retry', 'Try again')}
                </button>}
            </div>
        </div>
    );
}
