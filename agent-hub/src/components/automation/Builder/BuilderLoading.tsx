import { Loader2, LockKeyhole, RefreshCw } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

export default function BuilderLoading({ problem, onBack, onRetry }: {
    problem: 'denied' | 'failed' | null;
    onBack: (() => void) | null;
    onRetry: () => void;
}) {
    const { t } = useTranslation();
    if (!problem) return (
        <div role="status" className="flex items-center justify-center h-full gap-2 text-sm text-[var(--text-secondary)]">
            <Loader2 className="animate-spin" size={16} />{t('automation_canvas.opening_editor', 'Opening editor…')}
        </div>
    );
    return (
        <div role="alert" className="h-full flex flex-col gap-3 justify-center items-center text-center text-sm p-5 text-[var(--text-secondary)]">
            <LockKeyhole size={24} aria-hidden="true" />
            <h1 className="font-semibold text-lg text-[var(--text-primary)]">{t('automation_canvas.cannot_open', 'Unable to open the editor')}</h1>
            <p>{problem === 'denied' ? t('automation_canvas.editor_denied', 'This item is unavailable or you no longer have permission to view it.')
                : t('automation_canvas.editor_offline', 'Check your connection and try again.')}</p>
            <div className="flex gap-2 items-center pt-2">
                {onBack && <button type="button" className="rounded-lg px-3 py-2 hover:bg-[var(--bg-secondary)]" onClick={onBack}>
                    {t('automation_canvas.back_library', 'Back to library')}
                </button>}
                <button type="button" className="inline-flex items-center gap-2 rounded-lg px-3 py-2 font-semibold bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]" onClick={onRetry}>
                    <RefreshCw size={14} />{t('automation_canvas.retry_open', 'Try again')}
                </button>
            </div>
        </div>
    );
}
