import { ArrowRight, X } from 'lucide-react';
import { useRunList } from '@/api/queries/automation/runs';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import { canPreviewValues } from './retryPrompt';
import RunStatusIcon from './RunStatusIcon';
import { runMeta, runSentence, runTone } from './runOutcome';

interface Props {
    automationId: string;
    onClose: () => void;
    onStart: (runId: string) => void;
}

/** Load summaries only. The server reads the chosen run's inputs and results when the test starts. */
export default function PastRunPicker({ automationId, onClose, onStart }: Props) {
    const { t, locale } = useTranslation();
    const list = useRunList(automationId, { status: 'all', period: 0, q: '', showTests: true }, true);
    const runs = list.data?.filter(canPreviewValues) ?? [];
    const loading = t('runs.tab.loading', 'Loading runs…');
    return (
        <Modal open onClose={onClose} zIndex={1000}
            title={t('automation_history.test', 'Test with past data')}
            description={t('automation_history.choose', 'Choose a run to test the current draft. It uses the original input and matching results. Changed actions are simulated. No messages are sent.')}
            headerActions={
                <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')}
                    className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
                    <X size={18} />
                </button>
            }>
            <div className="max-h-[55vh] overflow-y-auto custom-scrollbar text-sm text-[var(--text-secondary)]">
                {list.isLoading && <p role="status">{loading}</p>}
                {list.isError ? <div role="alert">
                    {t('runs.tab.load_failed', 'Could not read the runs.')}
                    <button type="button" onClick={() => { void list.refetch(); }} className="ml-2 underline">
                        {t('runs.tab.load_retry', 'Try again')}
                    </button>
                </div> : <>
                    {!list.isLoading && !runs.length && <p role="status" className="py-3">
                        {t('automation_history.empty', 'No finished runs with reusable data here. You can still use the regular dry run.')}
                    </p>}
                    {runs.map(run => (
                        <button key={run.id} type="button" onClick={() => onStart(run.id)}
                            className="w-full flex items-center gap-3 text-left rounded-lg px-3 py-3 hover:bg-[var(--bg-secondary)]">
                            <RunStatusIcon tone={runTone(run)} size={16} />
                            <span className="flex-1 min-w-0">
                                <span className="block font-medium text-[var(--text-primary)] wrap-anywhere">{runSentence(t, run)}</span>
                                <span className="mt-1 block text-xs">{runMeta(t, run, locale)}</span>
                            </span>
                            <ArrowRight size={16} aria-hidden />
                        </button>
                    ))}
                    {list.failedPage && <p role="alert">{t('automation_canvas.older_failed', 'Could not load older runs.')}</p>}
                    {list.more && <button type="button" disabled={list.paging} onClick={list.next}
                        className="p-3 text-xs font-medium hover:underline">
                        {list.paging ? loading : t('automation_canvas.load_runs', 'Load older runs')}
                    </button>}
                </>}
            </div>
        </Modal>
    );
}
