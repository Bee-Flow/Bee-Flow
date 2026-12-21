import { ArrowLeft, GitCompare, History, Link as LinkIcon, PenLine, RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { RunRowData } from '@/api/queries/automation/runs';
import useRepeatRun from './useRepeatRun';
import { canPreviewValues, offersFullRetry } from './retryPrompt';
import { mayEditRun, mayStartRun, viewOnlyRunHint } from '@/api/queries/automation/runAccess';
import { toast } from '@/components/shared/Toast';
import { runMeta, runSentence, runTone } from './runOutcome';
import RunStatusIcon from './RunStatusIcon';
import RunAction from './RunAction';
import GoldenControl from './GoldenControl';
import CompareWithMenu from './CompareWithMenu';

/** The link that reopens this run in the builder's Runs tab. */
function runLink(runId: string, stepId?: string | null, href: string = window.location.href): string {
    const url = new URL(href);
    url.searchParams.set('view', 'runs');
    url.searchParams.set('run', runId);
    if (stepId) url.searchParams.set('step', stepId);
    else url.searchParams.delete('step');
    return url.toString();
}

interface RunDetailHeaderProps {
    automationId: string;
    run: RunRowData;
    onOpenRun: (runId: string) => void;
    onOpenEditor?: (stepId?: string | null) => void;
    onClose: () => void;
    /** Run the working copy with data from this run. */
    onPreviewRun?: (runId: string) => void;
    /** Open the compare view for this run and another one. */
    onCompare?: (otherRunId: string) => void;
    onVersionRetry?: () => void;
    /** The run's data is hidden from this viewer: no golden, no compare. */
    dataHidden?: boolean;
    selectedStepId?: string | null;
}

function VersionAction({ onVersionRetry }: Pick<RunDetailHeaderProps, 'onVersionRetry'>) {
    const { t } = useTranslation();
    return onVersionRetry
        ? <RunAction icon={GitCompare} label={t('automation_control.compare_versions', 'Compare original and live versions')} onClick={onVersionRetry} />
        : null;
}

function PreviewAction({ run, onPreviewRun, dataHidden }: Pick<RunDetailHeaderProps, 'run' | 'onPreviewRun' | 'dataHidden'>) {
    const { t } = useTranslation();
    if (!onPreviewRun || dataHidden || !canPreviewValues(run)) return null;
    return (
        <button type="button" onClick={() => onPreviewRun(run.id)}
            title={t('automation_history.use_hint', 'Test the current draft with this input and matching results. Nothing is sent.')}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 font-medium rounded-lg border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]">
            <History size={14} aria-hidden />{t('automation_history.use', 'Test with these values')}
        </button>
    );
}

/** The run in one sentence, how it came about, and the next moves. */
export default function RunDetailHeader({ automationId, run, onOpenRun, onOpenEditor, onClose, onCompare, onPreviewRun, onVersionRetry, dataHidden = false, selectedStepId }: RunDetailHeaderProps) {
    const { t, locale } = useTranslation();
    const { onRetry, repeatingId } = useRepeatRun(automationId, onOpenRun);
    const tone = runTone(run);
    const finished = tone !== 'running' && tone !== 'waiting';

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(runLink(run.id, selectedStepId));
            toast.success(t('runs.tab.link_copied', 'Link copied.'));
        } catch {
            toast.error(t('runs.tab.link_copy_failed', 'Could not copy the link.'));
        }
    };

    return (
        <header className="px-5 py-3.5 flex flex-wrap items-center gap-2.5 border-b border-[var(--border-default)] bg-[var(--bg-card)]">
            <button type="button" onClick={onClose} aria-label={t('runs.tab.back', 'Back to the runs')} className="@[960px]/runs:hidden p-1 -ml-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
                <ArrowLeft size={16} />
            </button>
            <RunStatusIcon tone={tone} size={18} />
            <div className="min-w-0 basis-52 grow">
                <h2 className="font-semibold text-[15px] leading-5 text-[var(--text-primary)] line-clamp-2 [overflow-wrap:anywhere]">{runSentence(t, run)}</h2>
                <div className="mt-1 text-[var(--text-secondary)] leading-4 line-clamp-2">{runMeta(t, run, locale)}</div>
            </div>
            <div className="flex items-center flex-wrap gap-1.5">
                <VersionAction onVersionRetry={onVersionRetry} />
                <PreviewAction run={run} onPreviewRun={onPreviewRun} dataHidden={dataHidden} />
                {finished && !dataHidden && onCompare && <CompareWithMenu automationId={automationId} run={run} onCompare={onCompare} />}
                {finished && !dataHidden && mayEditRun(run) && <GoldenControl automationId={automationId} run={run} />}
                <RunAction icon={LinkIcon} label={t('runs.tab.copy_link', 'Copy link')} onClick={copyLink} />
                {offersFullRetry(run, dataHidden) && <RunAction icon={RotateCcw} label={t('runs.tab.run_again', 'Run again with this input')} onClick={() => onRetry(run)} disabled={!finished || !!repeatingId || !mayStartRun(run)} hint={mayStartRun(run) ? undefined : viewOnlyRunHint(t)} />}
                {onOpenEditor && run.canOpenEditor !== false && <RunAction icon={PenLine} label={t('runs.tab.open_editor', 'Open in editor')} onClick={() => onOpenEditor(null)} />}
            </div>
        </header>
    );
}
